import type { Sql, TransactionSql } from "postgres";
import { activeStudent } from "./accounts.ts";
import type {
  App,
  AppDeps,
  MonthSpend,
  SignUpMode,
  TutorSwitch,
  UsageLimits,
} from "./app.ts";
import { openCheckpointOf } from "./checkpoint-gate.ts";
import { liveDistressWording } from "./distress.ts";
import { addDays, parisDay, parisMidnight } from "./paris.ts";
import type { EmailMessage } from "./ports.ts";
import { isRecord } from "./programme.ts";
import { staffFor } from "./roles.ts";
import { normaliseEmail } from "./tokens.ts";

// Usage caps and the monthly spend ceiling: what keeps the association's
// bill bounded. The caps and the ceiling are settings an admin tunes; the
// month's spend is read from what the model gateway metered.

type UsageOperations = Pick<
  App,
  | "usageSettings"
  | "setUsageSettings"
  | "tutorAllowance"
  | "waitlist"
  | "admitWaitlisted"
  | "signUpMode"
  | "setSignUpMode"
  | "searchIndexing"
>;

/** The `setting` row that holds the sign-up mode. */
export const SIGN_UP_SETTING = "sign-up";

/** The mode as it stands: by invitation until an admin opens sign-up. */
export async function signUpModeOf(sql: Sql | TransactionSql): Promise<SignUpMode> {
  const [row] = await sql<{ value: { mode?: unknown } }[]>`
    select value from setting where key = ${SIGN_UP_SETTING}
  `;
  return row?.value.mode === "open" ? "open" : "invite";
}

/** The `setting` row that holds the caps and the ceiling. */
export const USAGE_SETTINGS = "usage-limits";

/**
 * The defaults of the spec. The ceiling has none: it is "set by you before
 * the alpha", and until an admin sets it the tutor is off.
 */
export const DEFAULT_LIMITS: UsageLimits = {
  tutorMessagesPerDay: 30,
  essayFeedbackPerWeek: 3,
  grandOralPerWeek: 2,
  monthlyCeilingEuros: null,
};

const MAX_TUTOR_CAP = 200;
const MAX_WEEKLY_CAP = 50;
const MAX_CEILING_EUROS = 100_000;

/** The share of the ceiling from which new sign-ups wait, in percent. */
const WAITLIST_AT_PERCENT = 80;

const isCount = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** Whole cents, from one cent to the maximum; or null for "not set". */
const isCeiling = (value: unknown): value is number | null =>
  value === null ||
  (typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0.01 &&
    value <= MAX_CEILING_EUROS &&
    Math.abs(value * 100 - Math.round(value * 100)) < 1e-6);

/** The caps and the ceiling as they stand: the stored ones over the defaults. */
export async function usageLimits(sql: Sql | TransactionSql): Promise<UsageLimits> {
  const [row] = await sql<{ value: Partial<UsageLimits> }[]>`
    select value from setting where key = ${USAGE_SETTINGS}
  `;
  const stored = row?.value ?? {};
  // Read field by field: a value that would not pass today's validation
  // falls back to its default.
  return {
    tutorMessagesPerDay: isCount(stored.tutorMessagesPerDay, 1, MAX_TUTOR_CAP)
      ? stored.tutorMessagesPerDay
      : DEFAULT_LIMITS.tutorMessagesPerDay,
    essayFeedbackPerWeek: isCount(stored.essayFeedbackPerWeek, 0, MAX_WEEKLY_CAP)
      ? stored.essayFeedbackPerWeek
      : DEFAULT_LIMITS.essayFeedbackPerWeek,
    grandOralPerWeek: isCount(stored.grandOralPerWeek, 0, MAX_WEEKLY_CAP)
      ? stored.grandOralPerWeek
      : DEFAULT_LIMITS.grandOralPerWeek,
    monthlyCeilingEuros:
      stored.monthlyCeilingEuros !== undefined && isCeiling(stored.monthlyCeilingEuros)
        ? stored.monthlyCeilingEuros
        : null,
  };
}

export type Budget = {
  /** The month in Paris, `YYYY-MM`. */
  month: string;
  spentMicroEur: number;
  ceilingMicroEur: number | null;
  tutor: TutorSwitch;
  /** True from 80% of the ceiling: accounts created now join the waitlist. */
  waitlisting: boolean;
};

/**
 * Where the month stands against the ceiling. The month is the calendar
 * month in Paris at `now`; a new month starts from nothing. Compared in
 * whole millionths of a euro, so that 80% and 100% are exact.
 */
export async function budgetAt(sql: Sql | TransactionSql, now: Date): Promise<Budget> {
  const month = parisDay(now).slice(0, 7);
  const { monthlyCeilingEuros } = await usageLimits(sql);
  const [row] = await sql<{ spent: string }[]>`
    select coalesce(sum(cost_micro_eur), 0)::text as spent from model_call
    where created_at >= ${parisMidnight(`${month}-01`)}
  `;
  const spentMicroEur = Number(row!.spent);
  if (monthlyCeilingEuros === null) {
    return { month, spentMicroEur, ceilingMicroEur: null, tutor: "off", waitlisting: false };
  }
  const ceilingMicroEur = Math.round(monthlyCeilingEuros * 100) * 10_000;
  return {
    month,
    spentMicroEur,
    ceilingMicroEur,
    tutor: spentMicroEur >= ceilingMicroEur ? "paused" : "on",
    waitlisting: spentMicroEur * 100 >= ceilingMicroEur * WAITLIST_AT_PERCENT,
  };
}

/** The month's spend against the ceiling, as an admin reads it. */
export async function monthSpend(sql: Sql | TransactionSql, now: Date): Promise<MonthSpend> {
  const budget = await budgetAt(sql, now);
  return {
    month: budget.month,
    spentMicroEur: budget.spentMicroEur,
    ceilingMicroEur: budget.ceilingMicroEur,
    share:
      budget.ceilingMicroEur === null ? null : budget.spentMicroEur / budget.ceilingMicroEur,
    tutor: budget.tutor,
    waitlisting: budget.waitlisting,
  };
}

/**
 * Requests that may reach the model per student and day, for each message
 * of the day's cap: a message given back still made its calls.
 */
export const REQUESTS_PER_MESSAGE = 3;

/** How long one request holds the student's turn, at most. */
export const BUSY_MS = 60_000;

/** Messages left today: the fewer of the messages and the requests left. */
const left = (cap: number, row: { messages: number; requests: number }) =>
  Math.max(Math.min(cap - row.messages, cap * REQUESTS_PER_MESSAGE - row.requests), 0);

/**
 * Counts one tutor message and one request against the student's day, and
 * holds the student's turn for a minute at most, unless the day is full or
 * another request of theirs is being answered: the reason then. One
 * conditional statement, so that of two messages sent at once only one goes
 * through. The request is never given back.
 */
export async function reserveTutorMessage(
  sql: Sql,
  accountId: string,
  now: Date,
): Promise<
  | {
      remaining: number;
      /**
       * For a message that got no reply: it is not counted after all.
       * Returns how many messages remain then.
       */
      release: () => Promise<number>;
      /** Gives the turn back; called once the request is over, however it ended. */
      finish: () => Promise<void>;
    }
  | "daily-cap"
  | "busy"
> {
  const day = parisDay(now);
  const { tutorMessagesPerDay: cap } = await usageLimits(sql);
  const busyUntil = new Date(now.getTime() + BUSY_MS);
  const [row] = await sql<{ messages: number; requests: number }[]>`
    insert into tutor_usage (account_id, day, messages, requests, busy_until)
    values (${accountId}, ${day}, 1, 1, ${busyUntil})
    on conflict (account_id, day) do update
    set messages = tutor_usage.messages + 1,
      requests = tutor_usage.requests + 1,
      busy_until = excluded.busy_until
    where tutor_usage.messages < ${cap}
      and tutor_usage.requests < ${cap * REQUESTS_PER_MESSAGE}
      and (tutor_usage.busy_until is null or tutor_usage.busy_until <= ${now})
    returning messages, requests
  `;
  if (!row) {
    const [held] = await sql<{ busy: boolean }[]>`
      select coalesce(busy_until > ${now}, false) as busy from tutor_usage
      where account_id = ${accountId} and day = ${day}
    `;
    return held?.busy ? "busy" : "daily-cap";
  }
  return {
    remaining: left(cap, row),
    release: async () => {
      const [after] = await sql<{ messages: number; requests: number }[]>`
        update tutor_usage set messages = messages - 1
        where account_id = ${accountId} and day = ${day} and messages > 0
        returning messages, requests
      `;
      return after ? left(cap, after) : 0;
    },
    // Only this request's hold: one that lapsed may have been taken since.
    finish: async () => {
      await sql`
        update tutor_usage set busy_until = null
        where account_id = ${accountId} and day = ${day} and busy_until = ${busyUntil}
      `;
    },
  };
}

/** The Monday of the week the instant falls in, in Paris, `YYYY-MM-DD`. */
export function parisWeek(now: Date): string {
  const day = parisDay(now);
  // 0 for Sunday: Monday is six days back from it, and none from itself.
  const weekday = new Date(Date.parse(day)).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

/**
 * Counts one detailed feedback against the student's week, unless the week
 * is full: null then, and the caller answers on the cheaper model. One
 * conditional statement, as for the day's messages.
 */
export async function reserveFeedback(
  sql: Sql,
  accountId: string,
  now: Date,
): Promise<{ release: () => Promise<void> } | null> {
  const week = parisWeek(now);
  const { essayFeedbackPerWeek: cap } = await usageLimits(sql);
  if (cap < 1) return null;
  const [row] = await sql<{ feedbacks: number }[]>`
    insert into feedback_usage (account_id, week, feedbacks)
    values (${accountId}, ${week}, 1)
    on conflict (account_id, week) do update
    set feedbacks = feedback_usage.feedbacks + 1
    where feedback_usage.feedbacks < ${cap}
    returning feedbacks
  `;
  if (!row) return null;
  return {
    // For a feedback that never reached the student: it is not counted.
    release: async () => {
      await sql`
        update feedback_usage set feedbacks = feedbacks - 1
        where account_id = ${accountId} and week = ${week} and feedbacks > 0
      `;
    },
  };
}

/** How many messages the student may still send today. */
export async function remainingToday(sql: Sql, accountId: string, now: Date) {
  const { tutorMessagesPerDay: perDay } = await usageLimits(sql);
  const [row] = await sql<{ messages: number; requests: number }[]>`
    select messages, requests from tutor_usage
    where account_id = ${accountId} and day = ${parisDay(now)}
  `;
  return { perDay, remaining: left(perDay, row ?? { messages: 0, requests: 0 }) };
}

const admissionMessage = (to: string, baseUrl: string): EmailMessage => ({
  to,
  subject: "Ta place est ouverte",
  text: `Bonjour,\n\nUne place s'est libérée : ton compte est ouvert. Connecte-toi pour créer ton profil et commencer à réviser :\n${baseUrl}\n\nMerci d'avoir attendu.\n`,
});

export function usageOperations({ sql, clock, email, baseUrl }: AppDeps): UsageOperations {
  return {
    async usageSettings(sessionToken) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      return {
        ok: true,
        limits: await usageLimits(sql),
        spend: await monthSpend(sql, clock.now()),
      };
    },

    async setUsageSettings(sessionToken, change) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      if (!isRecord(change)) return { ok: false, reason: "nothing-to-change" };
      // Only the fields named change; each is checked before anything is
      // written, so a change with one bad field changes nothing.
      const next: Partial<UsageLimits> = {};
      if (change.tutorMessagesPerDay !== undefined) {
        if (!isCount(change.tutorMessagesPerDay, 1, MAX_TUTOR_CAP)) {
          return { ok: false, reason: "invalid-tutor-cap" };
        }
        next.tutorMessagesPerDay = change.tutorMessagesPerDay;
      }
      if (change.essayFeedbackPerWeek !== undefined) {
        if (!isCount(change.essayFeedbackPerWeek, 0, MAX_WEEKLY_CAP)) {
          return { ok: false, reason: "invalid-essay-cap" };
        }
        next.essayFeedbackPerWeek = change.essayFeedbackPerWeek;
      }
      if (change.grandOralPerWeek !== undefined) {
        if (!isCount(change.grandOralPerWeek, 0, MAX_WEEKLY_CAP)) {
          return { ok: false, reason: "invalid-grand-oral-cap" };
        }
        next.grandOralPerWeek = change.grandOralPerWeek;
      }
      if (change.monthlyCeilingEuros !== undefined) {
        if (!isCeiling(change.monthlyCeilingEuros)) {
          return { ok: false, reason: "invalid-ceiling" };
        }
        next.monthlyCeilingEuros = change.monthlyCeilingEuros;
      }
      if (Object.keys(next).length === 0) return { ok: false, reason: "nothing-to-change" };
      // Merged in one statement: two admins changing different fields at
      // once both keep their change.
      await sql`
        insert into setting (key, value, updated_by, updated_by_email, updated_at)
        values (${USAGE_SETTINGS}, ${sql.json(next)}, ${admin.id}, ${admin.email},
          ${clock.now()})
        on conflict (key) do update
        set value = setting.value || excluded.value,
          updated_by = excluded.updated_by,
          updated_by_email = excluded.updated_by_email,
          updated_at = excluded.updated_at
      `;
      return { ok: true };
    },

    async tutorAllowance(sessionToken) {
      const student = await activeStudent(sql, clock, sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const now = clock.now();
      const [checkpoint, wording, { tutor }, allowance] = await Promise.all([
        openCheckpointOf(sql, clock, student.id),
        liveDistressWording(sql),
        budgetAt(sql, now),
        remainingToday(sql, student.id, now),
      ]);
      // In the order `askTutor` refuses: an open checkpoint comes first,
      // then no approved wording.
      return {
        ok: true,
        ...allowance,
        tutor: checkpoint ? "checkpoint" : wording ? tutor : "not-ready",
      };
    },

    async waitlist(sessionToken) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      // Staff never wait: a waitlisted account given a role has left the list.
      const rows = await sql<{ email: string; waitlisted_at: Date }[]>`
        select email, waitlisted_at from account
        where waitlisted_at is not null and admitted_at is null and role = 'student'
        order by waitlisted_at, email
      `;
      return {
        ok: true,
        accounts: rows.map((row) => ({ email: row.email, since: row.waitlisted_at })),
      };
    },

    async admitWaitlisted(sessionToken, who) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      // Untrusted: read as a plain record, whatever its declared type.
      const request: unknown = who;
      const all = isRecord(request) && request.all === true;
      const address =
        isRecord(request) && typeof request.email === "string"
          ? normaliseEmail(request.email)
          : null;
      if (!all && !address) return { ok: false, reason: "not-found" };
      // In one transaction, and conditional: of two admissions sent at
      // once, each account is admitted, and written to, once.
      const admitted = await sql.begin(
        (tx) => tx<{ email: string }[]>`
          update account
          set admitted_at = ${clock.now()}, admitted_by_email = ${admin.email}
          where waitlisted_at is not null and admitted_at is null and role = 'student'
            ${all ? tx`` : tx`and email = ${address}`}
          returning email
        `,
      );
      if (!all && admitted.length === 0) return { ok: false, reason: "not-found" };
      // The emails go once the admissions have committed. One that cannot
      // be sent stops neither the admission nor the other emails: the admin
      // is told which students to reach another way.
      const notEmailed: string[] = [];
      for (const row of admitted) {
        try {
          await email.send(admissionMessage(row.email, baseUrl));
        } catch {
          notEmailed.push(row.email);
        }
      }
      return { ok: true, admitted: admitted.length, notEmailed: notEmailed.sort() };
    },

    async signUpMode(sessionToken) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      return { ok: true, mode: await signUpModeOf(sql) };
    },

    async setSignUpMode(sessionToken, mode) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      if (mode !== "invite" && mode !== "open") {
        return { ok: false, reason: "invalid-sign-up-mode" };
      }
      await sql`
        insert into setting (key, value, updated_by, updated_by_email, updated_at)
        values (${SIGN_UP_SETTING}, ${sql.json({ mode })}, ${admin.id}, ${admin.email},
          ${clock.now()})
        on conflict (key) do update
        set value = excluded.value,
          updated_by = excluded.updated_by,
          updated_by_email = excluded.updated_by_email,
          updated_at = excluded.updated_at
      `;
      return { ok: true };
    },

    async searchIndexing() {
      return { indexable: (await signUpModeOf(sql)) === "open" };
    },
  };
}
