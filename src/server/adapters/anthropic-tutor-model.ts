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
const TIMEOUT_MS = 60_000;

/** What the adapter needs of the SDK's client; replaced by a stub in its tests. */
export type AnthropicClient = {
  messages: {
    stream(body: Anthropic.MessageStreamParams): AsyncIterable<Anthropic.RawMessageStreamEvent> & {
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
 *
 * Thinking is switched off so that `max_tokens` caps the visible reply: the
 * tutor's replies are short, and the server relies on the cap. The setting
 * differs by model family: the fast model takes `disabled`, the strong one
 * `between_tools`, which amounts to the same without tools.
 */
export function messageParams(
  request: ModelRequest,
  models: Record<ModelTier, string>,
): Anthropic.MessageStreamParams {
  return {
    model: models[request.tier],
    max_tokens: request.maxOutputTokens,
    system: [
      { type: "text", text: request.system, cache_control: { type: "ephemeral" } },
      ...(request.context === ""
        ? []
        : [{ type: "text" as const, text: request.context }]),
    ],
    messages: request.messages,
    thinking: request.tier === "fast" ? { type: "disabled" } : { type: "between_tools" },
    output_config: { effort: request.tier === "fast" ? "low" : "medium" },
  };
}

const usageOf = (usage: Anthropic.Usage): ModelUsage => ({
  inputTokens: usage.input_tokens,
  outputTokens: usage.output_tokens,
  cachedInputTokens: usage.cache_read_input_tokens ?? 0,
  cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
});

/** The kind of failure, in words fit for a log: never a message or a key. */
function causeOf(error: unknown): string {
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return "authentication refused";
  }
  if (error instanceof Anthropic.RateLimitError) return "rate limited";
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (error instanceof Anthropic.APIConnectionError) return "network error";
  if (error instanceof Anthropic.APIError) return `status ${error.status}`;
  return "unexpected error";
}

/**
 * Calls Claude through the official SDK, streaming. Anything short of a
 * whole reply is a failure event: a missing key, a refused key, a rate
 * limit, a network failure, a refusal by the provider.
 *
 * Each failure is logged by its kind only. The key, the prompt, and what a
 * student wrote stay out of the logs, and the key never leaves this module.
 */
export function anthropicTutorModel(options: Options): TutorModel {
  const log = options.log ?? ((line: string) => console.warn(line));
  let client = options.client;
  const unavailable = (cause: string): ModelEvent => {
    log(`Tutor model: unavailable (${cause}).`);
    return { type: "failed", reason: "unavailable" };
  };

  return {
    async *reply(request): AsyncGenerator<ModelEvent> {
      if (!options.apiKey) {
        yield unavailable("ANTHROPIC_API_KEY is not set");
        return;
      }
      try {
        client ??= new Anthropic({
          apiKey: options.apiKey,
          timeout: TIMEOUT_MS,
          maxRetries: 2,
        });
        const stream = client.messages.stream(messageParams(request, options.models));
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            yield { type: "text", text: event.delta.text };
          }
        }
        const final = await stream.finalMessage();
        const usage = usageOf(final.usage);
        yield final.stop_reason === "refusal"
          ? { type: "failed", reason: "refused", model: final.model, usage }
          : { type: "end", model: final.model, usage };
      } catch (error) {
        yield unavailable(causeOf(error));
      }
    },
  };
}
