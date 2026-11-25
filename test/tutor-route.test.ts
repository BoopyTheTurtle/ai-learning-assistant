import { describe, expect, test } from "vitest";
import {
  MAX_BODY_BYTES,
  originOf,
  readJson,
  refusalOf,
  statusOfRefusal,
} from "../src/app/api/tutor/guard.ts";

describe("the status of a message the server refused", () => {
  test("no session is 401, a request while another is answered is 429, anything else 400", () => {
    expect(statusOfRefusal("not-signed-in")).toBe(401);
    expect(statusOfRefusal("busy")).toBe(429);
    expect(statusOfRefusal("daily-cap")).toBe(400);
    expect(statusOfRefusal("invalid-message")).toBe(400);
  });
});

// The route itself needs a running site; what it checks of a request before
// reading it is plain functions, tested here. The browser test covers the
// route end to end, a cross-origin POST included.

const SITE = "https://app.test";

const post = (headers: Record<string, string>, body: BodyInit = "{}") =>
  new Request(`${SITE}/api/tutor`, { method: "POST", headers, body });

describe("what the tutor route refuses before reading the body", () => {
  test("a JSON request from the site itself, or with no Origin header, goes through", () => {
    expect(refusalOf(post({ "content-type": "application/json", origin: SITE }), SITE)).toBeNull();
    expect(refusalOf(post({ "content-type": "application/json; charset=utf-8" }), SITE)).toBeNull();
  });

  test.each([
    ["no content type", {}],
    ["a form", { "content-type": "application/x-www-form-urlencoded" }],
    ["plain text", { "content-type": "text/plain" }],
    ["something that only starts like JSON", { "content-type": "application/jsonp" }],
  ])("%s is refused: the body must be declared as JSON", (_name, headers) => {
    expect(refusalOf(post(headers), SITE)).toEqual({ status: 415, reason: "json-required" });
  });

  test.each([
    "https://ailleurs.example",
    "http://app.test",
    "https://app.test:8443",
    "https://app.test.ailleurs.example",
    "null",
  ])("a request whose Origin is %s is refused", (origin) => {
    expect(refusalOf(post({ "content-type": "application/json", origin }), SITE)).toEqual({
      status: 403,
      reason: "cross-origin",
    });
  });

  test("a declared length over the limit is refused, and one at the limit is not", () => {
    const sized = (length: string) =>
      refusalOf(post({ "content-type": "application/json", "content-length": length }), SITE);

    expect(sized(String(MAX_BODY_BYTES))).toBeNull();
    expect(sized(String(MAX_BODY_BYTES + 1))).toEqual({ status: 413, reason: "too-large" });
    expect(sized("beaucoup")).toEqual({ status: 413, reason: "too-large" });
  });

  test("the site origin comes from its configured address", () => {
    expect(originOf("https://app.test/")).toBe(SITE);
    expect(originOf("http://localhost:3100")).toBe("http://localhost:3100");
    expect(originOf(undefined)).toBeNull();
    expect(originOf("pas une adresse")).toBeNull();
  });
});

describe("reading the body", () => {
  test("a small JSON body is read", async () => {
    const request = post({ "content-type": "application/json" }, JSON.stringify({ message: "é" }));

    expect(await readJson(request)).toEqual({ message: "é" });
  });

  test("a body that is not JSON, or is empty, reads as nothing", async () => {
    expect(await readJson(post({}, "pas du JSON"))).toBeNull();
    expect(await readJson(post({}, ""))).toBeNull();
  });

  test("reading stops once the limit is passed, however long the body goes on", async () => {
    let produced = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        produced += 1;
        controller.enqueue(new Uint8Array(1000).fill(97));
      },
    });
    const request = new Request(`${SITE}/api/tutor`, {
      method: "POST",
      body: endless,
      // Node asks for this on a streamed body.
      duplex: "half",
    } as RequestInit);

    expect(await readJson(request, 5000)).toBeNull();
    // A few chunks past the limit at most: the stream was cancelled, not drained.
    expect(produced).toBeLessThan(20);
  });
});
