import { getApp } from "../../../server/runtime.ts";
import { readSessionToken } from "../../session.ts";

// The student's own data as a file to download. It decides nothing: the
// server interface checks who is asking and gathers what is theirs.

export async function GET(): Promise<Response> {
  const result = await getApp().exportMyData(await readSessionToken());
  if (!result.ok) {
    return Response.json({ ok: false, reason: result.reason }, { status: 401 });
  }
  return new Response(JSON.stringify(result.data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="mes-donnees.json"',
      "cache-control": "no-store",
    },
  });
}
