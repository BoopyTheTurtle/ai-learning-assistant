import { getApp } from "../../../server/runtime.ts";
import { readSessionToken } from "../../session.ts";

// Streams a tutor reply to the browser. It carries no logic: it hands the
// request body to the server interface, which decides everything, and writes
// what comes back as lines of JSON: `{"type":"text","text":…}` for each
// piece, then one `{"type":"done","outcome":…}`.

/** Far above any message the server accepts; refused before it is parsed. */
const MAX_BODY = 20_000;

export async function POST(request: Request): Promise<Response> {
  let input: unknown = null;
  try {
    const body = await request.text();
    if (body.length <= MAX_BODY) input = JSON.parse(body);
  } catch {
    input = null;
  }
  const asked = await getApp().askTutor(await readSessionToken(), input);
  if (!asked.ok) {
    return Response.json(asked, { status: asked.reason === "not-signed-in" ? 401 : 400 });
  }
  const encoder = new TextEncoder();
  const line = (value: unknown) => encoder.encode(`${JSON.stringify(value)}\n`);
  const lines = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const text of asked.stream) controller.enqueue(line({ type: "text", text }));
        controller.enqueue(line({ type: "done", outcome: await asked.done }));
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(lines, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      // Proxies must pass each piece on as it comes.
      "x-accel-buffering": "no",
    },
  });
}
