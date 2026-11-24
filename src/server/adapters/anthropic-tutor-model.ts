import Anthropic from "@anthropic-ai/sdk";
import type {
  ModelEvent,
  ModelRequest,
  ModelTier,
  ModelUsage,
  TutorModel,
} from "../ports.ts";

/** The models each tier names unless the deployment says otherwise. */
export const DEFAULT_MODELS: Record<ModelTier, string> = {
  fast: "claude-haiku-5-5",
  strong: "claude-sonnet-5-5",
};

/** A reply is a few hundred tokens: past this, something else is wrong. */
const TIMEOUT_MS = 30_000;
/** One retry: two tries at most. */
const MAX_RETRIES = 1;

type Tuning = Pick<Anthropic.MessageStreamParams, "thinking" | "output_config">;

/**
 * What each known model takes to keep thinking out of a short reply, so that
 * `max_tokens` caps what the student reads. The settings differ by model and
 * a model refuses those of another, so they are keyed by the model id, never
 * by the tier: a model that is not listed is sent nothing of the kind and
 * runs with its own defaults.
 */
export const MODEL_TUNING: Record<string, Tuning> = {
  "claude-haiku-5-5": { thinking: { type: "disabled" }, output_config: { effort: "low" } },
  "claude-sonnet-5-5": {
    thinking: { type: "between_tools" },
    output_config: { effort: "medium" },
  },
};

type RequestOptions = { signal?: AbortSignal; timeout: number; maxRetries: number };

/** What the adapter needs of the SDK's client; replaced by a stub in its tests. */
export type AnthropicClient = {
  messages: {
    stream(
      body: Anthropic.MessageStreamParams,
      options?: RequestOptions,
    ): AsyncIterable<Anthropic.RawMessageStreamEvent> & {
      finalMessage(): Promise<Anthropic.Message>;
    };
  };
};

type Options = {
  /** Without a key the model is taken as absent. */
  apiKey: string | undefined;
  models: Record<ModelTier, string>;
  client?: AnthropicClient;
  /** Receives one line each time the model gives no reply. */
  log?: (line: string) => void;
};

/**
 * The request as the provider receives it. The fixed system text is the
 * first block and carries the cache marker: everything up to it is cached,
 * and what the server looked up for this request comes after it.
 */
export function messageParams(
  request: ModelRequest,
  models: Record<ModelTier, string>,
): Anthropic.MessageStreamParams {
  const model = models[request.tier];
  return {
    model,
    max_tokens: request.maxOutputTokens,
    system: [
      { type: "text", text: request.system, cache_control: { type: "ephemeral" } },
      ...(request.context === ""
        ? []
        : [{ type: "text" as const, text: request.context }]),
    ],
    messages: request.messages,
    ...(MODEL_TUNING[model] ?? {}),
  };
}

/**
 * The kind of failure, in words fit for a log: the API's own error type and
 * status. Never the message of the error, which may quote the request, and
 * never the key.
 */
function causeOf(error: unknown): string {
  if (error instanceof Anthropic.APIUserAbortError) return "cancelled";
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (error instanceof Anthropic.APIConnectionError) return "network error";
  if (error instanceof Anthropic.APIError) {
    return `status ${error.status}, type ${error.type ?? "unknown"}`;
  }
  return "unexpected error";
}

/**
 * Calls Claude through the official SDK, streaming. Anything short of a
 * whole reply is a failure event: a missing key, a refused key, a rate
 * limit, a network failure, a refusal by the provider, a caller that went
 * away. A failure still reports the tokens the API had counted by then: a
 * reply cut off midway has a cost.
 *
 * Each failure is logged by its kind only. The key, the prompt, and what a
 * student wrote stay out of the logs, and the key never leaves this module.
 */
export function anthropicTutorModel(options: Options): TutorModel {
  const log = options.log ?? ((line: string) => console.warn(line));
  let client = options.client;

  return {
    async *reply(request, call): AsyncGenerator<ModelEvent> {
      if (!options.apiKey) {
        log("Tutor model: unavailable (ANTHROPIC_API_KEY is not set).");
        yield { type: "failed", reason: "unavailable" };
        return;
      }
      // What the API has reported so far, kept for a call that fails midway.
      let model: string | undefined;
      let usage: ModelUsage | undefined;
      try {
        client ??= new Anthropic({ apiKey: options.apiKey });
        const stream = client.messages.stream(messageParams(request, options.models), {
          ...(call?.signal ? { signal: call.signal } : {}),
          timeout: TIMEOUT_MS,
          maxRetries: MAX_RETRIES,
        });
        for await (const event of stream) {
          if (event.type === "message_start") {
            model = event.message.model;
            usage = {
              inputTokens: event.message.usage.input_tokens,
              outputTokens: event.message.usage.output_tokens,
              cachedInputTokens: event.message.usage.cache_read_input_tokens ?? 0,
              cacheWriteTokens: event.message.usage.cache_creation_input_tokens ?? 0,
            };
          } else if (event.type === "message_delta" && usage) {
            // The running total of the output, and the input counts when
            // the API states them again.
            usage = {
              inputTokens: event.usage.input_tokens ?? usage.inputTokens,
              outputTokens: event.usage.output_tokens,
              cachedInputTokens: event.usage.cache_read_input_tokens ?? usage.cachedInputTokens,
              cacheWriteTokens:
                event.usage.cache_creation_input_tokens ?? usage.cacheWriteTokens,
            };
          } else if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta"
          ) {
            yield { type: "text", text: event.delta.text };
          }
        }
        const final = await stream.finalMessage();
        const counted: ModelUsage = {
          inputTokens: final.usage.input_tokens,
          outputTokens: final.usage.output_tokens,
          cachedInputTokens: final.usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: final.usage.cache_creation_input_tokens ?? 0,
        };
        yield final.stop_reason === "refusal"
          ? { type: "failed", reason: "refused", model: final.model, usage: counted }
          : { type: "end", model: final.model, usage: counted };
      } catch (error) {
        log(`Tutor model: unavailable (${causeOf(error)}).`);
        yield {
          type: "failed",
          reason: "unavailable",
          ...(model === undefined ? {} : { model }),
          ...(usage === undefined ? {} : { usage }),
        };
      }
    },
  };
}
