import { describe, expect, test } from "vitest";
import {
  MISTRAL_PRICES,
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

const models = { fast: "small-model", strong: "large-model" };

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
      model: "large-model",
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

  test("prices cached input as full input, so the ceiling is never understated", () => {
    // 200 input + 1000 cached at 0.1 €/M and 40 output at 0.3 €/M:
    // 1200 × 0.1 + 40 × 0.3 = 120 + 12 = 132 millionths of a euro.
    expect(
      costMicroEur(
        "fast",
        { inputTokens: 200, outputTokens: 40, cachedInputTokens: 1000, cacheWriteTokens: 0 },
        MISTRAL_PRICES,
      ),
    ).toBe(132);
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

  test("a rate limit is tried once more", async () => {
    const { calls, fetch } = stub(
      new Response("{}", { status: 429 }),
      sse(piece("Oui", "stop"), "[DONE]"),
    );
    const model = mistralTutorModel({ apiKey: "k", models, fetch, log: () => {} });
    expect((await events(model)).at(-1)).toMatchObject({ type: "end" });
    expect(calls).toHaveLength(2);
  });

  test("two failures in a row give up after the second try", async () => {
    const lines: string[] = [];
    const { calls, fetch } = stub(new Error("down"), new Error("down"));
    const model = mistralTutorModel({ apiKey: "k", models, fetch, log: (l) => lines.push(l) });
    expect(await events(model)).toEqual([{ type: "failed", reason: "unavailable" }]);
    expect(calls).toHaveLength(2);
    expect(lines).toEqual(["Tutor model: unavailable (network error)."]);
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
