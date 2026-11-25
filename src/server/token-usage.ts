import type { AccountTokens, App, AppDeps, TokenTotals } from "./app.ts";
import { staffFor } from "./roles.ts";

// The token counter: what the AI model used and cost, in total and account
// by account, over a period that ends now. It is for the association to
// watch its spend and to spot an account that floods the tutor.
//
// - A call counts in the period it was made, whatever its outcome: a failed
//   call may have cost something.
// - A call belongs to the account it was made for. The distress checks are
//   made for no account, by design, and the calls of a deleted account lose
//   theirs: both count in the total and in `unattributed`.
// - `messages` are the replies an account asked for (explanations and essay
//   feedback); the checks that come with each are calls, not messages.

type TokenUsageOperations = Pick<App, "tokenUsage">;

const MAX_DAYS = 366;
const MAX_ACCOUNTS = 100;
const DAY_MS = 24 * 60 * 60_000;

type Sums = {
  calls: number;
  failed: number;
  input: string;
  cached: string;
  output: string;
  cost: string;
};

/** Sums arrive as text: a bigint does not fit a JavaScript number in general. */
const totalsOf = (row: Sums | undefined): TokenTotals => ({
  calls: row?.calls ?? 0,
  failed: row?.failed ?? 0,
  inputTokens: Number(row?.input ?? 0),
  cachedInputTokens: Number(row?.cached ?? 0),
  outputTokens: Number(row?.output ?? 0),
  costMicroEur: Number(row?.cost ?? 0),
});

export function tokenUsageOperations({ sql, clock }: AppDeps): TokenUsageOperations {
  return {
    async tokenUsage(sessionToken, period) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const days = period?.days;
      if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
        return { ok: false, reason: "invalid-period" };
      }
      const to = clock.now();
      const from = new Date(to.getTime() - days * DAY_MS);
      const sums = sql`
        count(*)::int as calls,
        (count(*) filter (where call.outcome <> 'ok'))::int as failed,
        coalesce(sum(call.input_tokens), 0)::text as input,
        coalesce(sum(call.cached_input_tokens), 0)::text as cached,
        coalesce(sum(call.output_tokens), 0)::text as output,
        coalesce(sum(call.cost_micro_eur), 0)::text as cost
      `;
      const inPeriod = sql`call.created_at > ${from} and call.created_at <= ${to}`;

      const [[total], [unattributed], [counted], accounts] = await Promise.all([
        sql<Sums[]>`select ${sums} from model_call call where ${inPeriod}`,
        sql<Sums[]>`
          select ${sums} from model_call call where ${inPeriod} and call.account_id is null
        `,
        sql<{ count: number }[]>`
          select count(distinct call.account_id)::int as count
          from model_call call where ${inPeriod} and call.account_id is not null
        `,
        sql<
          (Sums & {
            account_id: string;
            email: string;
            display_name: string | null;
            role: AccountTokens["role"];
            messages: number;
            last_call_at: Date;
          })[]
        >`
          select account.id as account_id, account.email, account.display_name, account.role,
            ${sums},
            (count(*) filter (where call.purpose in ('explanation', 'essay-feedback')))::int
              as messages,
            max(call.created_at) as last_call_at
          from model_call call
          join account on account.id = call.account_id
          where ${inPeriod}
          group by account.id
          order by sum(call.cost_micro_eur) desc, count(*) desc, account.email
          limit ${MAX_ACCOUNTS}
        `,
      ]);

      return {
        ok: true,
        usage: {
          days,
          from,
          to,
          total: totalsOf(total),
          unattributed: totalsOf(unattributed),
          accountCount: counted?.count ?? 0,
          accounts: accounts.map(
            (row): AccountTokens => ({
              accountId: row.account_id,
              email: row.email,
              displayName: row.display_name,
              role: row.role,
              messages: row.messages,
              lastCallAt: row.last_call_at,
              ...totalsOf(row),
            }),
          ),
        },
      };
    },
  };
}
