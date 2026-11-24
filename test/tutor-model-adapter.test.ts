import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, test } from "vitest";
import {
  anthropicTutorModel,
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

type Body = Parameters<AnthropicClient["messages"]["stream"]>[0];

/** A client that records what it is sent and plays back a stream. */
function stub(play: {
  texts?: string[];
  final?: Record<string, unknown>;
  error?: unknown;
}) {
  const bodies: Body[] = [];
  const client: AnthropicClient = {
    messages: {
      stream(body) {
        bodies.push(body);
        return {
          async *[Symbol.asyncIterator]() {
            for (const text of play.texts ?? []) {
              yield {
                type: "content_block_delta",
                index: 0,
                delta: { type: "text_delta", text },
              } as Anthropic.RawMessageStreamEvent;
            }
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
  return { client, bodies };
}

async function eventsOf(stream: AsyncIterable<ModelEvent>): Promise<ModelEvent[]> {
  const events: ModelEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe("the request the adapter builds", () => {
  test("the fixed system text is one block marked for caching, and what was looked up follows it unmarked", async () => {
    const { client, bodies } = stub({ texts: ["Bonjour."] });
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
});

describe("what the adapter reports", () => {
  test("the text as it arrives, then the model and the tokens, with those read from the cache apart", async () => {
    const { client } = stub({ texts: ["Une suite ", "converge."] });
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

  test.each([
    [
      "a refused key",
      new Anthropic.AuthenticationError(401, undefined, "invalid x-api-key", new Headers()),
      "authentication refused",
    ],
    [
      "a rate limit",
      new Anthropic.RateLimitError(429, undefined, "slow down", new Headers()),
      "rate limited",
    ],
    [
      "a server error",
      new Anthropic.InternalServerError(500, undefined, "boom", new Headers()),
      "status 500",
    ],
    ["a network failure", new Anthropic.APIConnectionError({ message: "no route" }), "network error"],
    ["a timeout", new Anthropic.APIConnectionTimeoutError(), "timeout"],
    ["anything else", new Error("secret detail sk-ant-123"), "unexpected error"],
  ])("%s is reported as unavailable, and the log names the cause only", async (_name, error, cause) => {
    const lines: string[] = [];
    const { client } = stub({ texts: ["Une"], error });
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

    const text = events
      .filter((event) => event.type === "text")
      .map((event) => event.text)
      .join("");
    expect(text.startsWith("NOTION: AN.1\n")).toBe(true);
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
