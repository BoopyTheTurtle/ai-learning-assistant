import { getApp } from "../../../server/runtime.ts";

// For the uptime check and the deploy script: 200 while the database and
// the maths checker both answer, 503 otherwise. The body says `ok` or `down`
// for each part and nothing else, and no cache may keep it.

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

export async function GET(): Promise<Response> {
  let health;
  try {
    health = await getApp().health();
  } catch (error) {
    // The app itself could not start, a variable missing perhaps: still a
    // 503, which is what the monitors watch for.
    console.error(`Health check: the app did not start (${(error as Error).name}).`);
    return Response.json({}, { status: 503, headers: noStore });
  }
  return Response.json(health.parts, {
    status: health.healthy ? 200 : 503,
    headers: noStore,
  });
}
