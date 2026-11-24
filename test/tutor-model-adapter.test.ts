import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, test } from "vitest";
import {
  anthropicTutorModel,
  DEFAULT_MODELS,
  type AnthropicClient,
} from "../src/server/adapters/anthropic-tutor-model.ts";
import { scriptedTutorModel } from "../src/server/adapters/scripted-tutor-model.ts";
import type { ModelEvent, ModelRequest } from "../src/server/ports.ts";

// The adapter is tested against a stubbed client: no test reaches the network.

const request = (changes: Partial<ModelRequest> = {}): ModelRequest => ({
  tier: "fast",
  purpose: "explanation",
  system: "Texte fixe du tuteur.",
  context: "NOTIONS CANDIDATES :\n- [AN.1] Suites",
  messages: [{ role: "user", content: "Bonjour" }],
  maxOutputTokens: 800,
  ...changes,
});

const models = { fast: "fast-model", strong: "strong-model" };

type Stream = AnthropicClient["messages"]["stream"];
type Body = Parameters<Stream>[0];
type CallOptions = Parameters<Stream>[1];

const event = (value: unknown) => value as Anthropic.RawMessageStreamEvent;
const started = (usage: Record<string, number>) =>
  event({ type: "message_start", message: { model: "fast-model-2026", usage } });
const text = (value: string) =>
  event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: value } });
const delta = (usage: Record<string, number | null>) =>
  event({ type: "message_delta", delta: { stop_reason: null }, usage });

/** A client that records what it is sent and plays back a stream. */
function stub(play: {
  events?: Anthropic.RawMessageStreamEvent[];
  final?: Record<string, unknown>;
  error?: unknown;
}) {
  const bodies: Body[] = [];
  const options: CallOptions[] = [];
  const client: AnthropicClient = {
    messages: {
      stream(body, callOptions) {
        bodies.push(body);
        options.push(callOptions);
        return {
          async *[Symbol.asyncIterator]() {
            for (const item of play.events ?? []) yield item;
            if (play.error) throw play.error;
          },
          async finalMessage() {
            return {
              model: "fast-model-2026",
              stop_reason: "end_turn",
              usage: {
                input_tokens: 120,
                output_tokens: 30,
                cache_read_input_tokens: 900,
                cache_creation_input_tokens: 0,
              },
              ...play.final,
            } as Anthropic.Message;
          },
        };
      },
    },
  };
  return { client, bodies, options };
}

async function eventsOf(stream: AsyncIterable<ModelEvent>): Promise<ModelEvent[]> {
  const events: ModelEvent[] = [];
  for await (const item of stream) events.push(item);
  return events;
}

describe("the request the adapter builds", () => {
  test("the fixed system text is one block marked for caching, and what was looked up follows it unmarked", async () => {
    const { client, bodies } = stub({ events: [text("Bonjour.")] });
    const model = anthropicTutorModel({ apiKey: "test-key", models, client });

    await eventsOf(model.reply(request()));

    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.system).toEqual([
      { type: "text", text: "Texte fixe du tuteur.", cache_control: { type: "ephemeral" } },
      { type: "text", text: "NOTIONS CANDIDATES :\n- [AN.1] Suites" },
    ]);
    expect(bodies[0]!.messages).toEqual([{ role: "user", content: "Bonjour" }]);
    expect(bodies[0]!.max_tokens).toBe(800);
  });

  test("each tier names its own model", async () => {
    const { client, bodies } = stub({});
    const model = anthropicTutorModel({ apiKey: "test-key", models, client });

    await eventsOf(model.reply(request({ tier: "fast" })));
    await eventsOf(model.reply(request({ tier: "strong" })));

    expect(bodies.map((body) => body.model)).toEqual(["fast-model", "strong-model"]);
  });

  test("an empty context adds no empty block", async () => {
    const { client, bodies } = stub({});
    const model = anthropicTutorModel({ apiKey: "test-key", models, client });

    await eventsOf(model.reply(request({ context: "" })));

    expect(bodies[0]!.system).toHaveLength(1);
  });

  test("the settings of a known model are chosen by its id: each of the two defaults gets its own", async () => {
    const { client, bodies } = stub({});
    const model = anthropicTutorModel({ apiKey: "test-key", models: DEFAULT_MODELS, client });

    await eventsOf(model.reply(request({ tier: "fast" })));
    await eventsOf(model.reply(request({ tier: "strong" })));

    expect(bodies[0]).toMatchObject({
      model: "claude-haiku-5-5",
      thinking: { type: "disabled" },
      output_config: { effort: "low" },
    });
    expect(bodies[1]).toMatchObject({
      model: "claude-sonnet-5-5",
      thinking: { type: "between_tools" },
      output_config: { effort: "medium" },
    });
  });

  test("a model the adapter does not know is sent nothing model-specific, on either tier", async () => {
    const { client, bodies } = stub({});
    const model = anthropicTutorModel({
      apiKey: "test-key",
      // The fast model moved to the strong tier, and a model unknown here.
      models: { fast: "some-other-model", strong: "claude-haiku-5-5" },
      client,
    });

    await eventsOf(model.reply(request({ tier: "fast" })));
    await eventsOf(model.reply(request({ tier: "strong" })));

    expect(bodies[0]).not.toHaveProperty("thinking");
    expect(bodies[0]).not.toHaveProperty("output_config");
    // The settings follow the model, not the tier it was put on.
    expect(bodies[1]).toMatchObject({
      model: "claude-haiku-5-5",
      thinking: { type: "disabled" },
    });
  });

  test("a call times out after 30 seconds, is tried twice at most, and carries the caller's abort signal", async () => {
    const { client, options } = stub({});
    const model = anthropicTutorModel({ apiKey: "test-key", models, client });
    const controller = new AbortController();

    await eventsOf(model.reply(request(), { signal: controller.signal }));
    await eventsOf(model.reply(request()));

    expect(options[0]).toEqual({ signal: controller.signal, timeout: 30_000, maxRetries: 1 });
    expect(options[1]).toEqual({ timeout: 30_000, maxRetries: 1 });
  });
});

describe("what the adapter reports", () => {
  test("the text as it arrives, then the model and the tokens, with those read from the cache apart", async () => {
    const { client } = stub({ events: [text("Une suite "), text("converge.")] });
    const model = anthropicTutorModel({ apiKey: "test-key", models, client });

    expect(await eventsOf(model.reply(request()))).toEqual([
      { type: "text", text: "Une suite " },
      { type: "text", text: "converge." },
      {
        type: "end",
        model: "fast-model-2026",
        usage: {
          inputTokens: 120,
          outputTokens: 30,
          cachedInputTokens: 900,
          cacheWriteTokens: 0,
        },
      },
    ]);
  });

  test("a refusal by the provider is a failure of its own kind, with what it cost", async () => {
    const { client } = stub({ final: { stop_reason: "refusal" } });
    const model = anthropicTutorModel({ apiKey: "test-key", models, client });

    expect(await eventsOf(model.reply(request()))).toEqual([
      {
        type: "failed",
        reason: "refused",
        model: "fast-model-2026",
        usage: expect.objectContaining({ inputTokens: 120 }),
      },
    ]);
  });

  test("a stream that fails midway still reports the tokens the API had counted", async () => {
    const lines: string[] = [];
    const { client } = stub({
      events: [
        started({
          input_tokens: 200,
          output_tokens: 1,
          cache_read_input_tokens: 600,
          cache_creation_input_tokens: 50,
        }),
        text("Une suite conv"),
        delta({
          input_tokens: null,
          output_tokens: 12,
          cache_read_input_tokens: null,
          cache_creation_input_tokens: null,
        }),
      ],
      error: new Anthropic.APIConnectionError({ message: "socket hang up" }),
    });
    const model = anthropicTutorModel({
      apiKey: "test-key",
      models,
      client,
      log: (line) => lines.push(line),
    });

    expect(await eventsOf(model.reply(request()))).toEqual([
      { type: "text", text: "Une suite conv" },
      {
        type: "failed",
        reason: "unavailable",
        model: "fast-model-2026",
        usage: {
          inputTokens: 200,
          outputTokens: 12,
          cachedInputTokens: 600,
          cacheWriteTokens: 50,
        },
      },
    ]);
    expect(lines).toEqual(["Tutor model: unavailable (network error)."]);
  });

  test.each([
    [
      "a refused key",
      new Anthropic.AuthenticationError(
        401,
        undefined,
        "invalid x-api-key sk-ant-123",
        new Headers(),
        "authentication_error",
      ),
      "status 401, type authentication_error",
    ],
    [
      "a rate limit",
      new Anthropic.RateLimitError(429, undefined, "slow down", new Headers(), "rate_limit_error"),
      "status 429, type rate_limit_error",
    ],
    [
      "a request the model refuses, such as a setting it does not take",
      new Anthropic.BadRequestError(
        400,
        undefined,
        "thinking: between_tools is not supported, prompt was: Bonjour",
        new Headers(),
        "invalid_request_error",
      ),
      "status 400, type invalid_request_error",
    ],
    [
      "a server error without a type",
      new Anthropic.InternalServerError(500, undefined, "boom", new Headers()),
      "status 500, type unknown",
    ],
    ["a network failure", new Anthropic.APIConnectionError({ message: "no route" }), "network error"],
    ["a timeout", new Anthropic.APIConnectionTimeoutError(), "timeout"],
    ["a caller that went away", new Anthropic.APIUserAbortError(), "cancelled"],
    ["anything else", new Error("secret detail sk-ant-123"), "unexpected error"],
  ])("%s is reported as unavailable, and the log names the type and the status only", async (_name, error, cause) => {
    const lines: string[] = [];
    const { client } = stub({ events: [text("Une")], error });
    const model = anthropicTutorModel({
      apiKey: "test-key",
      models,
      client,
      log: (line) => lines.push(line),
    });

    expect(await eventsOf(model.reply(request()))).toEqual([
      { type: "text", text: "Une" },
      { type: "failed", reason: "unavailable" },
    ]);
    expect(lines).toEqual([`Tutor model: unavailable (${cause}).`]);
    expect(lines.join()).not.toContain("test-key");
    expect(lines.join()).not.toContain("sk-ant");
    expect(lines.join()).not.toContain("Bonjour");
  });

  test("without a key the model is unavailable and no client is asked anything", async () => {
    const lines: string[] = [];
    const { client, bodies } = stub({});
    const model = anthropicTutorModel({
      apiKey: undefined,
      models,
      client,
      log: (line) => lines.push(line),
    });

    expect(await eventsOf(model.reply(request()))).toEqual([
      { type: "failed", reason: "unavailable" },
    ]);
    expect(bodies).toEqual([]);
    expect(lines).toEqual(["Tutor model: unavailable (ANTHROPIC_API_KEY is not set)."]);
  });
});

describe("the scripted model of development", () => {
  test("a tutoring call opens with the first candidate notion of the context", async () => {
    const events = await eventsOf(scriptedTutorModel().reply(request()));

    const written = events
      .filter((item) => item.type === "text")
      .map((item) => item.text)
      .join("");
    expect(written.startsWith("NOTION: AN.1\n")).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "end", model: "scripted" });
  });

  test("without a candidate it says hors programme", async () => {
    const events = await eventsOf(
      scriptedTutorModel().reply(request({ context: "NOTIONS CANDIDATES :\naucune" })),
    );

    expect(events[0]).toMatchObject({ type: "text" });
    expect((events[0] as { text: string }).text.startsWith("HORS-PROGRAMME")).toBe(true);
  });
});
