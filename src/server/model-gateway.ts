import type { Sql } from "postgres";
import type {
  Clock,
  ModelPrice,
  ModelPurpose,
  ModelRequest,
  ModelTier,
  ModelUsage,
  TutorModel,
} from "./ports.ts";

// The one wrapper in front of the AI provider. Nothing else calls the
// `TutorModel` port. It picks the tier, meters the cost of every call, and
// logs every output.

/**
 * PRICES MUST BE CONFIRMED WITH THE PROVIDER before the alpha, and again
 * whenever a model id changes: the spend ceiling is only as right as this
 * table. In euros per million tokens, which is also millionths of a euro per
 * token. They are the provider's list prices in US dollars taken one for
 * one, which overstates the cost a little while a euro is worth more than a
 * dollar.
 */
export const PRICES: Record<ModelTier, ModelPrice> = {
  fast: { input: 0.1, output: 0.5, cachedInput: 0.01, cacheWrite: 0.125 },
  strong: { input: 2, output: 10, cachedInput: 0.1, cacheWrite: 2.5 },
};

/** The cost of one call in millionths of a euro, rounded up. */
export function costMicroEur(
  tier: ModelTier,
  usage: ModelUsage,
  prices: Record<ModelTier, ModelPrice> = PRICES,
): number {
  const price = prices[tier];
  // Prices have at most three decimals: summing in thousandths keeps the
  // arithmetic exact before the rounding up.
  const thousandths =
    usage.inputTokens * Math.round(price.input * 1000) +
    usage.outputTokens * Math.round(price.output * 1000) +
    usage.cachedInputTokens * Math.round(price.cachedInput * 1000) +
    usage.cacheWriteTokens * Math.round(price.cacheWrite * 1000);
  return Math.ceil(thousandths / 1000);
}

/**
 * The tier each kind of call goes to: chat, hints, and the server's own
 * checks to the cheaper model; detailed feedback on the student's own
 * writing and on exam-format tasks to the stronger one. The caller names
 * the purpose from the situation; nothing a student types names a tier.
 */
export const TIER_FOR: Record<ModelPurpose, ModelTier> = {
  explanation: "fast",
  "attempt-check": "fast",
  "distress-check": "fast",
  "exercise-match": "fast",
  "essay-feedback": "strong",
};

export type GatewayRequest = Omit<ModelRequest, "tier"> & {
  /**
   * The student the call is made for. Null for the distress check: its cost
   * is metered, and neither its account nor its output is kept.
   */
  accountId: string | null;
  /** Overrides the tier the purpose would get. */
  tier?: ModelTier;
  /** Cancels the call when the one who asked has gone away. */
  signal?: AbortSignal;
};

export type GatewayOutcome =
  | { ok: true; callId: string; text: string }
  | { ok: false; callId: string; reason: "unavailable" | "refused" };

const NO_USAGE: ModelUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
};

/** The whole of a call's output and its outcome, without the pieces. */
export async function whole(
  call: AsyncGenerator<string, GatewayOutcome>,
): Promise<GatewayOutcome> {
  for (;;) {
    const next = await call.next();
    if (next.done) return next.value;
  }
}

/** True for the error Postgres raises when a referenced row is gone. */
export const isForeignKeyViolation = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23503";

export function modelGateway(deps: { sql: Sql; clock: Clock; tutorModel: TutorModel }) {
  const { sql, clock, tutorModel } = deps;

  /**
   * Calls the model and yields its output piece by piece. Whatever happens,
   * the call is recorded with its cost and its output before the generator
   * returns: a failed call may have cost something too.
   */
  async function* call(request: GatewayRequest): AsyncGenerator<string, GatewayOutcome> {
    const { accountId, tier: wanted, signal, ...rest } = request;
    const tier = wanted ?? TIER_FOR[request.purpose];
    const startedAt = clock.now();
    let text = "";
    let model = "";
    let usage = NO_USAGE;
    let outcome: "ok" | "unavailable" | "refused" = "unavailable";
    try {
      for await (const event of tutorModel.reply(
        { ...rest, tier },
        signal ? { signal } : undefined,
      )) {
        if (event.type === "text") {
          text += event.text;
          yield event.text;
          continue;
        }
        model = event.model ?? "";
        usage = event.usage ?? NO_USAGE;
        outcome = event.type === "end" ? "ok" : event.reason;
        break;
      }
    } catch {
      // The port promises not to throw; an adapter that does is unavailable.
      outcome = "unavailable";
    }
    const now = clock.now();
    const record = (owner: string | null) => sql.begin(async (tx) => {
      const [row] = await tx<{ id: string }[]>`
        insert into model_call (account_id, purpose, tier, model, input_tokens,
          output_tokens, cached_input_tokens, cache_write_tokens, cost_micro_eur,
          duration_ms, outcome, created_at)
        values (${owner}, ${request.purpose}, ${tier}, ${model},
          ${usage.inputTokens}, ${usage.outputTokens}, ${usage.cachedInputTokens},
          ${usage.cacheWriteTokens}, ${costMicroEur(tier, usage, tutorModel.prices)},
          ${Math.min(Math.max(now.getTime() - startedAt.getTime(), 0), 2_147_483_647)},
          ${outcome}, ${now})
        returning id
      `;
      if (owner !== null) {
        await tx`
          insert into model_output (model_call_id, account_id, created_at, output)
          values (${row!.id}, ${owner}, ${now}, ${text.replaceAll("\u0000", "")})
        `;
      }
      return row!.id;
    });
    // The account may have been deleted while the model was answering: the
    // call is then recorded tied to no one and without its output, as its
    // rows would be left by the deletion. The cost is never lost.
    const callId = await record(accountId).catch((error: unknown) => {
      if (accountId === null || !isForeignKeyViolation(error)) throw error;
      return record(null);
    });
    return outcome === "ok"
      ? { ok: true, callId, text }
      : { ok: false, callId, reason: outcome };
  }

  return { call };
}

export type ModelGateway = ReturnType<typeof modelGateway>;
