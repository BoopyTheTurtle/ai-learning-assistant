import type {
  ModelEvent,
  ModelPrice,
  ModelRequest,
  ModelTier,
  ModelUsage,
  TutorModel,
} from "../ports.ts";

/** The models each tier names unless the deployment says otherwise. */
export const MISTRAL_MODELS: Record<ModelTier, string> = {
  fast: "mistral-small-latest",
  strong: "mistral-large-latest",
};

/**
 * TO CONFIRM against https://mistral.ai/pricing before the alpha. Mistral
 * Large is $0.5 in and $1.5 out per million tokens (pricing page, read
 * 25 November 2026); the Small figures are not on that page and are taken
 * from earlier list prices. Dollars are taken one for one as euros. Cached
 * input is priced as full input: the discount ("up to 90%") is not stated
 * exactly, and overstating keeps the spend ceiling safe.
 */
export const MISTRAL_PRICES: Record<ModelTier, ModelPrice> = {
  fast: { input: 0.1, output: 0.3, cachedInput: 0.1, cacheWrite: 0 },
  strong: { input: 0.5, output: 1.5, cachedInput: 0.5, cacheWrite: 0 },
};

const ENDPOINT = "https://api.mistral.ai/v1/chat/completions";
/** A reply is a few hundred tokens: past this, something else is wrong. */
const TIMEOUT_MS = 30_000;
/** One retry: two tries at most, and only before any text has arrived. */
const MAX_TRIES = 2;
const RETRIED_STATUSES = new Set([429, 500, 502, 503, 504]);

type Options = {
  /** Without a key the model is taken as absent. */
  apiKey: string | undefined;
  models: Record<ModelTier, string>;
  /** Replaced by a stub in the adapter's tests. */
  fetch?: typeof fetch;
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

class Failure extends Error {
  constructor(
    readonly kind: string,
    readonly retry: boolean,
  ) {
    super(kind);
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

  return {
    prices: MISTRAL_PRICES,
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

      for (let attempt = 1; ; attempt++) {
        const signal = call?.signal
          ? AbortSignal.any([call.signal, AbortSignal.timeout(TIMEOUT_MS)])
          : AbortSignal.timeout(TIMEOUT_MS);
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
              !call?.signal?.aborted,
            );
          }
          if (!response.ok || !response.body) {
            await response.body?.cancel().catch(() => {});
            throw new Failure(`status ${response.status}`, RETRIED_STATUSES.has(response.status));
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
              const text = choice?.delta?.content;
              if (typeof text === "string" && text !== "") {
                started = true;
                yield { type: "text", text };
              }
              if (choice?.finish_reason) finish = choice.finish_reason;
            }
          } catch {
            throw new Failure(
              call?.signal?.aborted ? "cancelled" : signal.aborted ? "timeout" : "stream cut off",
              false,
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
            error instanceof Failure ? error : new Failure("unexpected error", false);
          if (failure.retry && !started && attempt < MAX_TRIES) continue;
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
