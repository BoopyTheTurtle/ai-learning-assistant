// What the tutor's route checks of a request before it reads a byte of it.
// Transport only: who may ask what is decided by the server interface.

/** Far above any message the server accepts. */
export const MAX_BODY_BYTES = 20_000;

export type Refusal = { status: 403 | 413 | 415; reason: string };

/**
 * Why the request is refused as it stands, or null.
 * - It must say it carries JSON: a form posted from another site cannot.
 * - An `Origin` header, when present, must be the site's own.
 * - A declared length over the limit is refused before the body is read.
 */
export function refusalOf(request: Request, siteOrigin: string): Refusal | null {
  const type = request.headers.get("content-type") ?? "";
  if (type.split(";")[0]!.trim().toLowerCase() !== "application/json") {
    return { status: 415, reason: "json-required" };
  }
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== siteOrigin) {
    return { status: 403, reason: "cross-origin" };
  }
  const declared = request.headers.get("content-length");
  if (declared !== null && !(Number(declared) <= MAX_BODY_BYTES)) {
    return { status: 413, reason: "too-large" };
  }
  return null;
}

/** The HTTP status of a message the server interface refused. */
export function statusOfRefusal(reason: string): 400 | 401 | 429 {
  if (reason === "not-signed-in") return 401;
  // The client may try again once its earlier request is over.
  if (reason === "busy") return 429;
  return 400;
}

/** The origin of the site, from its configured address; null when it has none. */
export function originOf(baseUrl: string | undefined): string | null {
  try {
    return baseUrl ? new URL(baseUrl).origin : null;
  } catch {
    return null;
  }
}

/**
 * Reads the body as JSON, giving up as soon as it passes the limit: a
 * request that lied about its length, or declared none, is cut off there and
 * never held whole. Null when it is too large or is not JSON.
 */
export async function readJson(request: Request, limit = MAX_BODY_BYTES): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    return null;
  }
}
