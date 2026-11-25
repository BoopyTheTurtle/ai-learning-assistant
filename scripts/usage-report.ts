// Token and cost report for the tutor's model calls: what was spent, on
// what, how much the prompt cache saved, whether each call was priced with
// today's price table, and what a cohort would cost at the current rate.
//
//   npm run usage:report                      the local development database
//   npm run usage:report -- --since 2026-11-01
//   npm run usage:report -- --students 30      the cohort the projection assumes
//
// Reads DATABASE_URL, or the local development database. Read only.
import postgres from "postgres";
import { mistralPriceOf } from "../src/server/adapters/mistral-tutor-model.ts";
import { costMicroEur, PRICES } from "../src/server/model-gateway.ts";
import type { ModelPrice, ModelTier } from "../src/server/ports.ts";
import { usageLimits } from "../src/server/usage.ts";

const option = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
};
const since = option("--since");
if (since !== undefined && Number.isNaN(Date.parse(since))) {
  console.error(`--since takes a date such as 2026-11-01, not "${since}".`);
  process.exit(2);
}
const students = Number(option("--students") ?? 30);
if (!Number.isInteger(students) || students < 1) {
  console.error("--students takes a whole number of students.");
  process.exit(2);
}

const databaseUrl =
  process.env.DATABASE_URL ||
  `postgres://postgres:postgres@127.0.0.1:${process.env.DEV_PG_PORT ?? 54329}/app`;
const sql = postgres(databaseUrl, { onnotice: () => {}, max: 2 });

type Row = {
  purpose: string;
  tier: ModelTier;
  model: string;
  outcome: string;
  input_tokens: number;
  cached_input_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  cost_micro_eur: string;
  duration_ms: number;
  account_id: string | null;
};

/** Today's price for the model that answered: Mistral's by id, else the gateway's by tier. */
function priceToday(row: Row): { price: ModelPrice; listed: boolean } {
  if (row.model.startsWith("mistral-") || row.model.startsWith("magistral-")) {
    return mistralPriceOf(row.model);
  }
  return { price: PRICES[row.tier], listed: true };
}

const euros = (micro: number) =>
  micro >= 10_000 ? `${(micro / 1e6).toFixed(2)} €` : `${(micro / 1e6).toFixed(4)} €`;
const thousand = (tokens: number) => (tokens >= 10_000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens));
const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((100 * part) / whole)} %` : "—");

try {
  const rows = await sql<Row[]>`
    select purpose, tier, model, outcome, input_tokens, cached_input_tokens,
      cache_write_tokens, output_tokens, cost_micro_eur, duration_ms, account_id
    from model_call
    where ${since ? sql`created_at >= ${new Date(since)}` : sql`true`}
    order by created_at, seq
  `;
  if (rows.length === 0) {
    console.log(`No model calls${since ? ` since ${since}` : ""}.`);
    process.exit(0);
  }

  // By purpose and model.
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = `${row.purpose}\u0000${row.model || "(no reply)"}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const sum = (list: Row[], pick: (row: Row) => number) => list.reduce((total, row) => total + pick(row), 0);
  console.log(`\nModel calls${since ? ` since ${since}` : ""}: ${rows.length}\n`);
  console.table(
    [...groups.entries()].map(([key, list]) => {
      const [purpose, model] = key.split("\u0000");
      const fresh = sum(list, (row) => row.input_tokens);
      const cached = sum(list, (row) => row.cached_input_tokens);
      return {
        purpose,
        model,
        calls: list.length,
        failed: list.filter((row) => row.outcome !== "ok").length,
        "input (fresh)": thousand(fresh),
        "input (cached)": thousand(cached),
        "cache hit": percent(cached, fresh + cached),
        output: thousand(sum(list, (row) => row.output_tokens)),
        "avg ms": Math.round(sum(list, (row) => row.duration_ms) / list.length),
        cost: euros(sum(list, (row) => Number(row.cost_micro_eur))),
      };
    }),
  );

  // By account: who uses the model most, and the calls tied to no one.
  const byAccount = await sql<
    { email: string | null; calls: number; messages: number; tokens: string; cost: string }[]
  >`
    select account.email, count(*)::int as calls,
      (count(*) filter (where call.purpose in ('explanation', 'essay-feedback')))::int as messages,
      sum(call.input_tokens + call.cached_input_tokens + call.output_tokens)::text as tokens,
      sum(call.cost_micro_eur)::text as cost
    from model_call call
    left join account on account.id = call.account_id
    where ${since ? sql`call.created_at >= ${new Date(since)}` : sql`true`}
    group by account.email
    order by sum(call.cost_micro_eur) desc
    limit 15
  `;
  console.log("By account, the dearest first (15 at most):");
  console.table(
    byAccount.map((row) => ({
      account: row.email ?? "(no account: distress checks, deleted accounts)",
      messages: row.messages,
      calls: row.calls,
      tokens: thousand(Number(row.tokens)),
      cost: euros(Number(row.cost)),
    })),
  );

  // The price check: each call priced again with today's table.
  const total = sum(rows, (row) => Number(row.cost_micro_eur));
  let today = 0;
  const drift = new Map<string, { calls: number; stored: number; today: number }>();
  const unlisted = new Set<string>();
  for (const row of rows) {
    const { price, listed } = priceToday(row);
    if (!listed) unlisted.add(row.model);
    const usage = {
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      cachedInputTokens: row.cached_input_tokens,
      cacheWriteTokens: row.cache_write_tokens,
    };
    const now = costMicroEur(row.tier, usage, { fast: price, strong: price });
    today += now;
    if (now !== Number(row.cost_micro_eur)) {
      const entry = drift.get(row.model) ?? { calls: 0, stored: 0, today: 0 };
      entry.calls += 1;
      entry.stored += Number(row.cost_micro_eur);
      entry.today += now;
      drift.set(row.model, entry);
    }
  }
  console.log("Price check: every call priced again with today's table.");
  if (drift.size === 0) {
    console.log(`  All ${rows.length} calls match: ${euros(total)}.`);
  } else {
    console.log(`  Recorded ${euros(total)}; at today's prices ${euros(today)}.`);
    for (const [model, entry] of drift) {
      console.log(
        `  ${model || "(no reply)"}: ${entry.calls} calls recorded at ${euros(entry.stored)}, ${euros(entry.today)} today.`,
      );
    }
  }
  for (const model of unlisted) {
    console.log(`  ${model}: no listed price; counted at the dearest Mistral price.`);
  }

  // Per student message: a reply the student asked for, with the checks
  // that came with it.
  const messages = rows.filter(
    (row) => row.purpose === "explanation" || row.purpose === "essay-feedback",
  ).length;
  const perMessage = messages > 0 ? today / messages : 0;
  const limits = await usageLimits(sql);
  console.log(`\nPer student message (reply plus its distress and attempt checks): ${euros(perMessage)}`);
  console.log(`  over ${messages} replies; checks are ${percent(rows.length - messages, rows.length)} of calls.`);

  console.log(`\nProjection for ${students} students over 30 days, at today's prices:`);
  const ceiling = limits.monthlyCeilingEuros;
  for (const perDay of [5, 10, limits.tutorMessagesPerDay]) {
    const month = perMessage * perDay * students * 30;
    const share = ceiling ? ` (${percent(month / 1e6, ceiling)} of the ${ceiling} € ceiling)` : "";
    console.log(`  ${String(perDay).padStart(3)} messages a day each: ${euros(month)}${share}`);
  }
  console.log(
    `  The daily cap is ${limits.tutorMessagesPerDay} messages; ${ceiling ? `the ceiling ${ceiling} € a month.` : "no monthly ceiling is set, so the tutor is off."}`,
  );
} finally {
  await sql.end();
}
