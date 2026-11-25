import { getApp } from "../../../server/runtime.ts";
import { readSessionToken } from "../../session.ts";
import { originOf, readJson, refusalOf, statusOfRefusal } from "./guard.ts";

// Streams a tutor reply to the browser. It decides nothing about tutoring:
// it checks who is asking and how the request is made, hands the body to the
// server interface, and writes what comes back as lines of JSON:
// `{"type":"text","text":…}` for each piece, then one
// `{"type":"done","outcome":…}`.

export async function POST(request: Request): Promise<Response> {
  // Who is asking comes first: nothing of the request is read for a caller
  // with no session.
  const session = await readSessionToken();
  if (!(await getApp().currentAccount(session))) {
    return Response.json({ ok: false, reason: "not-signed-in" }, { status: 401 });
  }
  // Then how: JSON, from this site, and of a sane size, checked before the
  // body is read.
  const site = originOf(process.env.BASE_URL) ?? new URL(request.url).origin;
  const refused = refusalOf(request, site);
  if (refused) {
    return Response.json({ ok: false, reason: refused.reason }, { status: refused.status });
  }
  const input = await readJson(request);

  // A closed browser connection cancels the calls to the model.
  const asked = await getApp().askTutor(session, input, { signal: request.signal });
  if (!asked.ok) {
    return Response.json(asked, { status: statusOfRefusal(asked.reason) });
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
