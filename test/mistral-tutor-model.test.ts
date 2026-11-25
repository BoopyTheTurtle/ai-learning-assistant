import { describe, expect, test } from "vitest";
import {
  MISTRAL_MODELS,
  waitBeforeRetry,
  mistralBody,
  mistralTutorModel,
} from "../src/server/adapters/mistral-tutor-model.ts";
import { costMicroEur } from "../src/server/model-gateway.ts";
import type { ModelEvent, ModelRequest } from "../src/server/ports.ts";

// The adapter is tested against a stubbed fetch: no test reaches the network.

const request = (changes: Partial<ModelRequest> = {}): ModelRequest => ({
  tier: "fast",
  purpose: "explanation",
  system: "Texte fixe du tuteur.",
  context: "NOTIONS CANDIDATES :\n- [AN.1] Suites",
  messages: [{ role: "user", content: "Bonjour" }],
  maxOutputTokens: 800,
  ...changes,
});

const models = { fast: "mistral-small-2603", strong: "mistral-large-4" };

/** A server-sent event stream made of the given data lines. */
function sse(...data: (string | object)[]): Response {
  const text = data
    .map((item) => `data: ${typeof item === "string" ? item : JSON.stringify(item)}\n\n`)
    .join("");
  const bytes = new TextEncoder().encode(text);
  // Split mid-line to check the reader joins pieces.
  const cut = Math.floor(bytes.length / 2);
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, cut));
        controller.enqueue(bytes.slice(cut));
        controller.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
}

const piece = (content: string, finish: string | null = null) => ({
  model: "small-model-2603",
  choices: [{ index: 0, delta: { content }, finish_reason: finish }],
});

function stub(...responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchStub = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  return { calls, fetch: fetchStub };
}

async function events(model: ReturnType<typeof mistralTutorModel>, req = request()) {
  const out: ModelEvent[] = [];
  for await (const event of model.reply(req)) out.push(event);
  return out;
}

describe("the Mistral adapter", () => {
  test("sends one system message, the exchange, the tier's model, and a cap", () => {
    expect(mistralBody(request({ tier: "strong" }), models)).toEqual({
      model: "mistral-large-4",
      messages: [
        {
          role: "system",
          content: "Texte fixe du tuteur.\n\nNOTIONS CANDIDATES :\n- [AN.1] Suites",
        },
        { role: "user", content: "Bonjour" },
      ],
      max_tokens: 800,
      stream: true,
    });
    expect(mistralBody(request({ context: "" }), models).messages).toEqual([
      { role: "system", content: "Texte fixe du tuteur." },
      { role: "user", content: "Bonjour" },
    ]);
  });

  test("streams the text, then ends with the model and the tokens counted", async () => {
    const { calls, fetch } = stub(
      sse(
        piece("Une suite "),
        piece("est une fonction."),
        {
          ...piece("", "stop"),
          usage: {
            prompt_tokens: 1200,
            completion_tokens: 40,
            total_tokens: 1240,
            prompt_tokens_details: { cached_tokens: 1000 },
          },
        },
        "[DONE]",
      ),
    );
    const model = mistralTutorModel({ apiKey: "test-key", models, fetch, log: () => {} });
    expect(await events(model)).toEqual([
      { type: "text", text: "Une suite " },
      { type: "text", text: "est une fonction." },
      {
        type: "end",
        model: "small-model-2603",
        usage: { inputTokens: 200, outputTokens: 40, cachedInputTokens: 1000, cacheWriteTokens: 0 },
      },
    ]);
    expect(calls[0]!.url).toBe("https://api.mistral.ai/v1/chat/completions");
    expect(calls[0]!.init.headers).toMatchObject({ Authorization: "Bearer test-key" });
  });

  test("both tiers are Mistral Large 3 by default, metered at Large 4's price", () => {
    const model = mistralTutorModel({ apiKey: "k", models: MISTRAL_MODELS, log: () => {} });
    // 1200 input, cached or not, at 0.7 and 40 output at 2.1 €/M:
    // 840 + 84 = 924 millionths of a euro.
    const usage = { inputTokens: 200, outputTokens: 40, cachedInputTokens: 1000, cacheWriteTokens: 0 };
    expect(MISTRAL_MODELS).toEqual({ fast: "mistral-large-2512", strong: "mistral-large-2512" });
    expect(costMicroEur("fast", usage, model.prices)).toBe(924);
    expect(costMicroEur("strong", usage, model.prices)).toBe(924);
  });

  test("Large 4 is priced with its cached rate", () => {
    const model = mistralTutorModel({
      apiKey: "k",
      models: { fast: "mistral-large-latest", strong: "mistral-large-4" },
      log: () => {},
    });
    // 200 input at 0.7, 1000 cached at 0.07, 40 output at 2.1 €/M:
    // 140 + 70 + 84 = 294.
    const usage = { inputTokens: 200, outputTokens: 40, cachedInputTokens: 1000, cacheWriteTokens: 0 };
    expect(costMicroEur("fast", usage, model.prices)).toBe(294);
  });

  test("a reasoning model's thinking is billed but never streamed to the student", async () => {
    const { fetch } = stub(
      sse(
        {
          model: "mistral-large-4",
          choices: [
            { index: 0, delta: { content: [{ type: "thinking", thinking: [{ type: "text", text: "Je réfléchis." }] }] }, finish_reason: null },
          ],
        },
        {
          model: "mistral-large-4",
          choices: [{ index: 0, delta: { content: [{ type: "text", text: "RAS" }] }, finish_reason: "stop" }],
          usage: { prompt_tokens: 300, completion_tokens: 210 },
        },
        "[DONE]",
      ),
    );
    const model = mistralTutorModel({ apiKey: "k", models, fetch, log: () => {} });
    expect(await events(model)).toEqual([
      { type: "text", text: "RAS" },
      {
        type: "end",
        model: "mistral-large-4",
        usage: { inputTokens: 300, outputTokens: 210, cachedInputTokens: 0, cacheWriteTokens: 0 },
      },
    ]);
  });

  test("a model with another id is priced as that model", () => {
    const model = mistralTutorModel({
      apiKey: "k",
      models: { fast: "mistral-small-2603", strong: "mistral-large-4" },
      log: () => {},
    });
    // Small 4: 1200 tokens of input with no cached price, at 0.15, and 40
    // output at 0.6: 180 + 24 = 204.
    const usage = { inputTokens: 200, outputTokens: 40, cachedInputTokens: 1000, cacheWriteTokens: 0 };
    expect(costMicroEur("fast", usage, model.prices)).toBe(204);
  });

  test("a model with no listed price is metered at the dearest price, and says so", () => {
    const lines: string[] = [];
    const model = mistralTutorModel({
      apiKey: "k",
      models: { fast: "mistral-new-thing", strong: "mistral-large-latest" },
      log: (line) => lines.push(line),
    });
    // Medium 3.5's 1.5 and 7.5 €/M: 1200 × 1.5 + 40 × 7.5 = 1800 + 300.
    const usage = { inputTokens: 200, outputTokens: 40, cachedInputTokens: 1000, cacheWriteTokens: 0 };
    expect(costMicroEur("fast", usage, model.prices)).toBe(2100);
    expect(lines).toEqual([
      "Tutor model: no price listed for mistral-new-thing; it is metered at the dearest listed price.",
    ]);
  });

  test("a reply cut at the token cap is still a reply", async () => {
    const { fetch } = stub(sse(piece("Début", "length"), "[DONE]"));
    const model = mistralTutorModel({ apiKey: "k", models, fetch, log: () => {} });
    expect((await events(model)).at(-1)).toMatchObject({ type: "end" });
  });

  test("a stream that stops without a finish is a failure, with the text so far", async () => {
    const lines: string[] = [];
    const { fetch } = stub(sse(piece("Début")));
    const model = mistralTutorModel({ apiKey: "k", models, fetch, log: (l) => lines.push(l) });
    expect(await events(model)).toEqual([
      { type: "text", text: "Début" },
      {
        type: "failed",
        reason: "unavailable",
        model: "small-model-2603",
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 },
      },
    ]);
    expect(lines).toEqual(["Tutor model: unavailable (finish missing)."]);
  });

  test("a refused key fails at once, logged by its status alone", async () => {
    const lines: string[] = [];
    const { calls, fetch } = stub(new Response('{"message":"Unauthorized"}', { status: 401 }));
    const model = mistralTutorModel({ apiKey: "secret-key", models, fetch, log: (l) => lines.push(l) });
    expect(await events(model)).toEqual([{ type: "failed", reason: "unavailable" }]);
    expect(calls).toHaveLength(1);
    expect(lines).toEqual(["Tutor model: unavailable (status 401)."]);
  });

  test("a rate limit is tried again after the wait it asks for", async () => {
    const waits: number[] = [];
    const { calls, fetch } = stub(
      new Response("{}", { status: 429, headers: { "Retry-After": "2" } }),
      new Response("{}", { status: 429 }),
      sse(piece("Oui", "stop"), "[DONE]"),
    );
    const sleep = async (ms: number) => void waits.push(ms);
    const model = mistralTutorModel({ apiKey: "k", models, fetch, sleep, log: () => {} });
    expect((await events(model)).at(-1)).toMatchObject({ type: "end" });
    expect(calls).toHaveLength(3);
    // Two seconds as asked, then the default second.
    expect(waits).toEqual([2000, 1000]);
  });

  test("a rate limit that asks for a long wait is not waited for", async () => {
    const lines: string[] = [];
    const { calls, fetch } = stub(new Response("{}", { status: 429, headers: { "Retry-After": "60" } }));
    const model = mistralTutorModel({
      apiKey: "k",
      models,
      fetch,
      sleep: async () => {},
      log: (l) => lines.push(l),
    });
    expect(await events(model)).toEqual([{ type: "failed", reason: "unavailable" }]);
    expect(calls).toHaveLength(1);
    expect(lines).toEqual(["Tutor model: unavailable (status 429)."]);
  });

  test("three failures in a row give up after the third try", async () => {
    const lines: string[] = [];
    const { calls, fetch } = stub(new Error("down"), new Error("down"), new Error("down"));
    const model = mistralTutorModel({
      apiKey: "k",
      models,
      fetch,
      sleep: async () => {},
      log: (l) => lines.push(l),
    });
    expect(await events(model)).toEqual([{ type: "failed", reason: "unavailable" }]);
    expect(calls).toHaveLength(3);
    expect(lines).toEqual(["Tutor model: unavailable (network error)."]);
  });

  test.each([
    [429, "3", 1, 3000],
    [429, null, 1, 1000],
    [429, "6", 1, null],
    [429, "Wed, 25 Nov 2026 10:00:02 GMT", 1, 2000],
    [503, null, 1, 500],
    [503, null, 2, 1000],
  ])("status %i with Retry-After %j on try %i waits %j ms", (status, header, attempt, expected) => {
    const now = Date.parse("Wed, 25 Nov 2026 10:00:00 GMT");
    expect(waitBeforeRetry(status, header, attempt, now)).toBe(expected);
  });

  test("a caller that went away is not tried again", async () => {
    const controller = new AbortController();
    controller.abort();
    const { calls, fetch } = stub(new Error("aborted"), new Error("aborted"));
    const lines: string[] = [];
    const model = mistralTutorModel({ apiKey: "k", models, fetch, log: (l) => lines.push(l) });
    const out: ModelEvent[] = [];
    for await (const event of model.reply(request(), { signal: controller.signal })) out.push(event);
    expect(out).toEqual([{ type: "failed", reason: "unavailable" }]);
    expect(calls).toHaveLength(1);
    expect(lines).toEqual(["Tutor model: unavailable (cancelled)."]);
  });

  test("without a key, nothing is sent", async () => {
    const lines: string[] = [];
    const { calls, fetch } = stub();
    const model = mistralTutorModel({ apiKey: undefined, models, fetch, log: (l) => lines.push(l) });
    expect(await events(model)).toEqual([{ type: "failed", reason: "unavailable" }]);
    expect(calls).toHaveLength(0);
    expect(lines).toEqual(["Tutor model: unavailable (MISTRAL_API_KEY is not set)."]);
  });
});
