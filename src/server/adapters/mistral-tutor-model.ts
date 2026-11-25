import type {
  ModelEvent,
  ModelPrice,
  ModelRequest,
  ModelTier,
  ModelUsage,
  TutorModel,
} from "../ports.ts";

/**
 * The models each tier names unless the deployment says otherwise: Mistral
 * Large for everything, by the alpha owner's choice of 25 November 2026.
 * Large 3, pinned: "mistral-large-latest" is Large 4, a reasoning model
 * whose thinking cannot be turned off. It spends 200 or more billed tokens
 * and about 3 s thinking before the one word of each server check, and two
 * checks run before every reply.
 */
export const MISTRAL_MODELS: Record<ModelTier, string> = {
  fast: "mistral-large-2512",
  strong: "mistral-large-2512",
};

const LARGE_4: ModelPrice = { input: 0.7, output: 2.1, cachedInput: 0.07, cacheWrite: 0 };
/**
 * Large 3's own price is on no page read: the pricing page's "Mistral Large
 * costs $0.5 /M tokens in and $1.5 /M tokens out" names no version. It is
 * metered at Large 4's price, which is higher, and cached input at full price.
 */
const LARGE_3: ModelPrice = { input: 0.7, output: 2.1, cachedInput: 0.7, cacheWrite: 0 };
const MEDIUM_3_5: ModelPrice = { input: 1.5, output: 7.5, cachedInput: 1.5, cacheWrite: 0 };
const SMALL_4: ModelPrice = { input: 0.15, output: 0.6, cachedInput: 0.15, cacheWrite: 0 };

/**
 * List prices in US dollars per million tokens, taken one for one as euros,
 * which overstates the cost while a euro is worth more than a dollar. Read
 * on 25 November 2026 from https://docs.mistral.ai/models/mistral-large-4,
 * https://mistral.ai/news/mistral-small-4/ and
 * https://mistral.ai/news/vibe-remote-agents-mistral-medium-3-5/; all three
 * are "public preview" prices and may change. Where no cached price is
 * published, cached input is priced as full input. Keyed by every id the
 * API accepts for the model (`GET /v1/models`, aliases included).
 */
export const MISTRAL_MODEL_PRICES: Record<string, ModelPrice> = {
  "mistral-large-2512": LARGE_3,
  "mistral-large-latest": LARGE_4,
  "mistral-large-4": LARGE_4,
  "mistral-large-4-0": LARGE_4,
  "mistral-medium-latest": MEDIUM_3_5,
  "mistral-medium-3-5": MEDIUM_3_5,
  "mistral-medium-3.5": MEDIUM_3_5,
  "mistral-small-latest": SMALL_4,
  "mistral-small-2603": SMALL_4,
};

/** The dearest price listed: a model with no price is never under-counted. */
const DEAREST = MEDIUM_3_5;

/** The price of a model id, or the dearest one when it is not listed. */
export function mistralPriceOf(model: string): { price: ModelPrice; listed: boolean } {
  const price = MISTRAL_MODEL_PRICES[model];
  return price ? { price, listed: true } : { price: DEAREST, listed: false };
}

const ENDPOINT = "https://api.mistral.ai/v1/chat/completions";
/**
 * A reply is a few hundred tokens: past this, something else is wrong. One
 * deadline for the whole call, its retries and their waits included.
 */
const TIMEOUT_MS = 30_000;
/** Three tries at most, and only before any text has arrived. */
const MAX_TRIES = 3;
const RETRIED_STATUSES = new Set([429, 500, 502, 503, 504]);
/** The wait before trying again after a rate limit that names none. */
const RATE_LIMIT_WAIT_MS = 1_000;
/** The longest wait a rate limit can ask for; past it the call gives up. */
const MAX_WAIT_MS = 5_000;

/**
 * How long a refused call asks to wait before the next try: a rate limit's
 * `Retry-After` (seconds, or a date), or a default; a server error waits a
 * little longer each time. Null when the wait is too long to be worth it.
 */
export function waitBeforeRetry(
  status: number,
  retryAfter: string | null,
  attempt: number,
  now: number,
): number | null {
  if (status !== 429) return 500 * attempt;
  if (retryAfter === null) return RATE_LIMIT_WAIT_MS;
  const seconds = Number(retryAfter);
  const wait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - now;
  if (!Number.isFinite(wait)) return RATE_LIMIT_WAIT_MS;
  return wait > MAX_WAIT_MS ? null : Math.max(wait, 0);
}

type Options = {
  /** Without a key the model is taken as absent. */
  apiKey: string | undefined;
  models: Record<ModelTier, string>;
  /** Replaced by stubs in the adapter's tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Receives one line each time the model gives no reply. */
  log?: (line: string) => void;
};

/**
 * The request as the provider receives it. The fixed system text comes
 * first and what the server looked up after it, in one system message, so
 * the start of every prompt is the same and the provider can cache it.
 */
export function mistralBody(
  request: ModelRequest,
  models: Record<ModelTier, string>,
): Record<string, unknown> {
  const system =
    request.context === "" ? request.system : `${request.system}\n\n${request.context}`;
  return {
    model: models[request.tier],
    messages: [{ role: "system", content: system }, ...request.messages],
    max_tokens: request.maxOutputTokens,
    stream: true,
  };
}

type Chunk = {
  model?: string;
  choices?: { delta?: { content?: unknown }; finish_reason?: string | null }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number } | null;
  };
};

/**
 * The text of a piece of the reply. A reasoning model sends a list of parts,
 * its thinking among them: only the text parts reach the student, and the
 * thinking is billed but never shown.
 */
export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: unknown) =>
      typeof part === "object" &&
      part !== null &&
      (part as { type?: unknown }).type === "text" &&
      typeof (part as { text?: unknown }).text === "string"
        ? (part as { text: string }).text
        : "",
    )
    .join("");
}

function usageOf(usage: NonNullable<Chunk["usage"]>): ModelUsage {
  const prompt = usage.prompt_tokens ?? 0;
  const cached = Math.min(usage.prompt_tokens_details?.cached_tokens ?? 0, prompt);
  return {
    inputTokens: prompt - cached,
    outputTokens: usage.completion_tokens ?? 0,
    cachedInputTokens: cached,
    cacheWriteTokens: 0,
  };
}

/** Splits a server-sent event stream into the data of each event. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const bytes of body) {
    buffer += decoder.decode(bytes, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line.startsWith("data:")) yield line.slice(5).trim();
    }
  }
  const last = buffer.trim();
  if (last.startsWith("data:")) yield last.slice(5).trim();
}

// Plain fields, no parameter properties: Node runs this file by stripping
// its types, and refuses those.
class Failure extends Error {
  readonly kind: string;
  /** The wait before the next try; null when the call must not be tried again. */
  readonly waitMs: number | null;
  constructor(kind: string, waitMs: number | null) {
    super(kind);
    this.kind = kind;
    this.waitMs = waitMs;
  }
}

/**
 * Calls Mistral's chat completions API over HTTP, streaming. Anything short
 * of a whole reply is a failure event: a missing or refused key, a rate
 * limit, a network failure, a timeout, a caller that went away, a stream cut
 * off. A failure still reports the tokens counted by then.
 *
 * Each failure is logged by its kind only. The key, the prompt, and what a
 * student wrote stay out of the logs, and the key never leaves this module.
 */
export function mistralTutorModel(options: Options): TutorModel {
  const log = options.log ?? ((line: string) => console.warn(line));
  const send = options.fetch ?? fetch;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const priced = (tier: ModelTier): ModelPrice => {
    const { price, listed } = mistralPriceOf(options.models[tier]);
    if (!listed) {
      log(`Tutor model: no price listed for ${options.models[tier]}; it is metered at the dearest listed price.`);
    }
    return price;
  };

  return {
    prices: { fast: priced("fast"), strong: priced("strong") },
    async *reply(request, call): AsyncGenerator<ModelEvent> {
      if (!options.apiKey) {
        log("Tutor model: unavailable (MISTRAL_API_KEY is not set).");
        yield { type: "failed", reason: "unavailable" };
        return;
      }
      const body = JSON.stringify(mistralBody(request, options.models));
      let model: string | undefined;
      let usage: ModelUsage | undefined;
      let started = false;

      const startedAt = Date.now();
      const signal = call?.signal
        ? AbortSignal.any([call.signal, AbortSignal.timeout(TIMEOUT_MS)])
        : AbortSignal.timeout(TIMEOUT_MS);
      for (let attempt = 1; ; attempt++) {
        try {
          let response: Response;
          try {
            response = await send(ENDPOINT, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${options.apiKey}`,
                "Content-Type": "application/json",
                Accept: "text/event-stream",
              },
              body,
              signal,
            });
          } catch {
            throw new Failure(
              signal.aborted ? (call?.signal?.aborted ? "cancelled" : "timeout") : "network error",
              signal.aborted ? null : 500 * attempt,
            );
          }
          if (!response.ok || !response.body) {
            await response.body?.cancel().catch(() => {});
            throw new Failure(
              `status ${response.status}`,
              RETRIED_STATUSES.has(response.status)
                ? waitBeforeRetry(
                    response.status,
                    response.headers.get("retry-after"),
                    attempt,
                    Date.now(),
                  )
                : null,
            );
          }

          let finish: string | null = null;
          try {
            for await (const data of sseData(response.body)) {
              if (data === "[DONE]") break;
              let chunk: Chunk;
              try {
                chunk = JSON.parse(data) as Chunk;
              } catch {
                continue;
              }
              if (typeof chunk.model === "string") model = chunk.model;
              if (chunk.usage) usage = usageOf(chunk.usage);
              const choice = chunk.choices?.[0];
              const text = textOf(choice?.delta?.content);
              if (text !== "") {
                started = true;
                yield { type: "text", text };
              }
              if (choice?.finish_reason) finish = choice.finish_reason;
            }
          } catch {
            throw new Failure(
              call?.signal?.aborted ? "cancelled" : signal.aborted ? "timeout" : "stream cut off",
              null,
            );
          }

          const counted = usage ?? usageOf({});
          const used = model ?? options.models[request.tier];
          if (finish === "stop" || finish === "length") {
            yield { type: "end", model: used, usage: counted };
          } else {
            log(`Tutor model: unavailable (finish ${finish ?? "missing"}).`);
            yield { type: "failed", reason: "unavailable", model: used, usage: counted };
          }
          return;
        } catch (error) {
          const failure =
            error instanceof Failure ? error : new Failure("unexpected error", null);
          const wait = failure.waitMs;
          if (
            wait !== null &&
            !started &&
            attempt < MAX_TRIES &&
            !signal.aborted &&
            Date.now() - startedAt + wait < TIMEOUT_MS
          ) {
            await sleep(wait);
            if (!signal.aborted) continue;
          }
          log(`Tutor model: unavailable (${failure.kind}).`);
          yield {
            type: "failed",
            reason: "unavailable",
            ...(model === undefined ? {} : { model }),
            ...(usage === undefined ? {} : { usage }),
          };
          return;
        }
      }
    },
  };
}
