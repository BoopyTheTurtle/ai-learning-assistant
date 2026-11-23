import type { TransactionSql } from "postgres";
import { accountForSession } from "./accounts.ts";
import type { Account, App, AppDeps, Role } from "./app.ts";
import { normaliseEmail } from "./tokens.ts";

type RoleOperations = Pick<App, "setRole" | "listStaff" | "roleHistory">;

// In rising order: each role may do everything the ones before it may.
const ROLES: readonly Role[] = ["student", "reviewer", "admin"];
const isRole = (value: string): value is Role =>
  (ROLES as readonly string[]).includes(value);

/** Sets the role and records who changed it and when. */
export async function recordRole(
  tx: TransactionSql,
  change: { accountId: string; role: Role; changedBy: string | null; at: Date },
): Promise<void> {
  await tx`
    update account set role = ${change.role} where id = ${change.accountId}
  `;
  await tx`
    insert into role_change (account_id, role, source, changed_by, changed_at)
    values (
      ${change.accountId},
      ${change.role},
      ${change.changedBy ? "admin" : "configuration"},
      ${change.changedBy},
      ${change.at}
    )
  `;
}

/**
 * The signed-in account when it holds at least the given role, or the reason
 * the caller is refused. Every reviewer and admin operation starts here.
 */
export async function staffFor(
  { sql, clock }: Pick<AppDeps, "sql" | "clock">,
  sessionToken: string | undefined,
  minimum: "reviewer" | "admin",
): Promise<Account | "not-signed-in" | "forbidden"> {
  const account = await accountForSession(sql, clock, sessionToken);
  if (!account) return "not-signed-in";
  return ROLES.indexOf(account.role) >= ROLES.indexOf(minimum)
    ? account
    : "forbidden";
}

export function roleOperations({ sql, clock }: AppDeps): RoleOperations {
  const adminFor = (sessionToken: string | undefined) =>
    staffFor({ sql, clock }, sessionToken, "admin");

  return {
    async setRole(sessionToken, email, role) {
      const admin = await adminFor(sessionToken);
      if (typeof admin === "string") return { ok: false, reason: admin };
      if (!isRole(role)) return { ok: false, reason: "invalid-role" };
      const address = normaliseEmail(email);

      return sql.begin(async (tx) => {
        // Locking the admin rows makes the last-admin check safe under a race.
        const admins = await tx<{ id: string }[]>`
          select id from account where role = 'admin' for update
        `;
        // Rechecked under the lock: the caller may have just been demoted.
        if (!admins.some((row) => row.id === admin.id)) {
          return { ok: false, reason: "forbidden" } as const;
        }
        const [target] = await tx<{ id: string; role: Role }[]>`
          select id, role from account where email = ${address} for update
        `;
        if (!target) return { ok: false, reason: "unknown-account" } as const;
        if (target.role === "admin" && role !== "admin" && admins.length === 1) {
          return { ok: false, reason: "last-admin" } as const;
        }
        if (target.role === role) return { ok: true } as const;
        await recordRole(tx, {
          accountId: target.id,
          role,
          changedBy: admin.id,
          at: clock.now(),
        });
        return { ok: true } as const;
      });
    },

    async listStaff(sessionToken) {
      const admin = await adminFor(sessionToken);
      if (typeof admin === "string") return { ok: false, reason: admin };
      const staff = await sql<{ email: string; role: Role }[]>`
        select email, role from account
        where role <> 'student'
        order by role, email
      `;
      return { ok: true, staff: [...staff] };
    },

    async roleHistory(sessionToken) {
      const admin = await adminFor(sessionToken);
      if (typeof admin === "string") return { ok: false, reason: admin };
      const changes = await sql<
        {
          email: string;
          role: Role;
          source: "admin" | "configuration";
          changedBy: string | null;
          at: Date;
        }[]
      >`
        select target.email, change.role, change.source,
          actor.email as "changedBy", change.changed_at as at
        from role_change change
        join account target on target.id = change.account_id
        left join account actor on actor.id = change.changed_by
        order by change.changed_at desc, change.id desc
      `;
      return { ok: true, changes: [...changes] };
    },
  };
}
