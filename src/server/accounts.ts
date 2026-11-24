import type { Sql } from "postgres";
import type {
  Account,
  AccountStatus,
  Profile,
  Role,
  StudentRefusal,
} from "./app.ts";
import type { Option, Speciality } from "./catalogue.ts";
import { settleCheckpoint } from "./checkpoint-gate.ts";
import type { Clock } from "./ports.ts";
import { hashOf } from "./tokens.ts";

/** French law lets a minor consent alone to data processing from this age. */
const AGE_OF_CONSENT = 15;

/**
 * Whether the student is certainly old enough to consent alone. Only the
 * birth month is known, so the month of the birthday itself still counts as
 * under age.
 */
export function consentsAlone(
  birthYear: number,
  birthMonth: number,
  now: Date,
): boolean {
  const monthsNow = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const monthsAtBirthday = (birthYear + AGE_OF_CONSENT) * 12 + (birthMonth - 1);
  return monthsNow > monthsAtBirthday;
}

type AccountRow = {
  id: string;
  email: string;
  role: Role;
  display_name: string | null;
  birth_year: number | null;
  birth_month: number | null;
  session_year: number | null;
  specialities: Speciality[] | null;
  options: Option[] | null;
  parent_email: string | null;
  parent_confirmed_at: Date | null;
  waitlisted_at: Date | null;
  admitted_at: Date | null;
  last_active_at: Date;
};

/** How stale the record of an account's last activity may get. */
const ACTIVITY_GRAIN_MS = 60 * 60_000;

function statusOf(row: AccountRow, now: Date): AccountStatus {
  if (row.role !== "student") return "active";
  // Before anything else: a waitlisted account cannot even sign up.
  if (row.waitlisted_at !== null && row.admitted_at === null) return "waitlisted";
  if (row.display_name === null) return "needs-profile";
  const awaitsParent =
    row.parent_email !== null &&
    row.parent_confirmed_at === null &&
    // A student who has turned 15 since sign-up consents alone.
    !consentsAlone(row.birth_year!, row.birth_month!, now);
  return awaitsParent ? "awaiting-parent" : "active";
}

/** An active student with a profile. */
export type Student = Account & { profile: Profile };

/** The active student behind the session, or why there is none. */
export async function activeStudent(
  sql: Sql,
  clock: Clock,
  sessionToken: string | undefined,
): Promise<Student | StudentRefusal["reason"]> {
  const account = await accountForSession(sql, clock, sessionToken);
  if (!account) return "not-signed-in";
  if (account.status !== "active" || !account.profile) return "not-active";
  return account as Student;
}

/** The account behind a live session, or null. */
export async function accountForSession(
  sql: Sql,
  clock: Clock,
  sessionToken: string | undefined,
): Promise<Account | null> {
  if (!sessionToken) return null;
  const now = clock.now();
  const [row] = await sql<AccountRow[]>`
    select account.id, account.email, account.role, account.display_name,
      account.birth_year, account.birth_month,
      account.session_year, account.specialities, account.options,
      account.parent_email, account.parent_confirmed_at,
      account.waitlisted_at, account.admitted_at, account.last_active_at
    from session
    join account on account.id = session.account_id
    where session.token_hash = ${hashOf(sessionToken)}
      and session.expires_at > ${now}
  `;
  if (!row) return null;
  // Using a session is activity, which the inactivity job reads. Written at
  // most once an hour: every operation passes through here.
  if (now.getTime() - row.last_active_at.getTime() >= ACTIVITY_GRAIN_MS) {
    await sql`
      update account set last_active_at = ${now}, inactivity_warned_at = null
      where id = ${row.id} and last_active_at < ${now}
    `;
  }
  // A checkpoint past its time limit is closed before anything is read.
  if (row.role === "student") await settleCheckpoint(sql, row.id, now);
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    status: statusOf(row, now),
    profile:
      row.display_name === null
        ? null
        : {
            displayName: row.display_name,
            sessionYear: row.session_year!,
            specialities: row.specialities ?? [],
            options: row.options ?? [],
          },
  };
}
