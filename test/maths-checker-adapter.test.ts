import { describe, expect, test } from "vitest";
import { httpMathsChecker } from "../src/server/adapters/http-maths-checker.ts";

type Call = { url: string; body: unknown; method: string | undefined; authorization: string | null };

/** The adapter over a stub `fetch`: no service, no network. */
function adapter(reply: (signal: AbortSignal) => Promise<Response> | Response) {
  const calls: Call[] = [];
  const logged: string[] = [];
  const checker = httpMathsChecker("http://checker.test:8100/", {
    fetch: async (input, init) => {
      calls.push({
        url: String(input),
        body: JSON.parse(String(init?.body)),
        method: init?.method,
        authorization: new Headers(init?.headers).get("authorization"),
      });
      return reply(init!.signal!);
    },
    log: (line) => logged.push(line),
    timeoutMs: 50,
    secret: "a-secret-only-the-app-holds",
  });
  return { checker, calls, logged };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("the maths checker over HTTP", () => {
  test("it posts the two expressions to /check", async () => {
    const { checker, calls } = adapter(() => json({ outcome: "equivalent" }));

    await checker.check("6*2^(n-1)", "3*2^n");

    expect(calls).toEqual([
      {
        url: "http://checker.test:8100/check",
        method: "POST",
        body: { student: "6*2^(n-1)", expected: "3*2^n" },
        authorization: "Bearer a-secret-only-the-app-holds",
      },
    ]);
  });

  test.each(["equivalent", "different", "timeout"] as const)(
    "a 200 saying %s is that outcome, and nothing is logged",
    async (outcome) => {
      const { checker, logged } = adapter(() => json({ outcome }));

      expect(await checker.check("x", "x")).toBe(outcome);
      expect(logged).toEqual([]);
    },
  );

  test("an unparseable student expression is unparseable", async () => {
    const { checker, logged } = adapter(() =>
      json({ outcome: "unparseable", field: "student" }),
    );

    expect(await checker.check("2 =", "2")).toBe("unparseable");
    expect(logged).toEqual([]);
  });

  test("an unparseable expected expression is the item's fault: unavailable, and logged", async () => {
    const { checker, logged } = adapter(() =>
      json({ outcome: "unparseable", field: "expected" }),
    );

    expect(await checker.check("SECRET-STUDENT", "SECRET-EXPECTED")).toBe("unavailable");
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("expected");
  });

  test.each([503, 500, 422, 404])("a %s is unavailable, and logged with its status", async (status) => {
    const { checker, logged } = adapter(() => json({ detail: "busy" }, status));

    expect(await checker.check("x", "x")).toBe("unavailable");
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(String(status));
  });

  test("a 401 is unavailable, and logged as a secret the service refused", async () => {
    const { checker, logged } = adapter(() => json({ detail: "unauthorized" }, 401));

    expect(await checker.check("x", "x")).toBe("unavailable");
    expect(logged).toEqual([
      "Maths checker: unavailable (status 401, the service refused MATHS_CHECKER_SECRET).",
    ]);
  });

  test("a 200 that is no verdict is unavailable, and logged", async () => {
    const odd = adapter(() => json({ outcome: "maybe" }));
    const notJson = adapter(() => new Response("<html>", { status: 200 }));

    expect(await odd.checker.check("x", "x")).toBe("unavailable");
    expect(await notJson.checker.check("x", "x")).toBe("unavailable");
    expect(odd.logged).toHaveLength(1);
    expect(notJson.logged).toHaveLength(1);
  });

  test("a network error is unavailable, and logged", async () => {
    const { checker, logged } = adapter(() => {
      throw new TypeError("fetch failed");
    });

    expect(await checker.check("x", "x")).toBe("unavailable");
    expect(logged).toHaveLength(1);
  });

  test("a service that does not answer in time is unavailable, and logged as a timeout", async () => {
    const { checker, logged } = adapter(
      (signal) =>
        new Promise<Response>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );

    expect(await checker.check("x", "x")).toBe("unavailable");
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("timeout");
  });

  test("without a URL the service is absent: unavailable, logged, and nothing is fetched", async () => {
    const logged: string[] = [];
    let fetched = 0;
    const checker = httpMathsChecker(undefined, {
      fetch: async () => {
        fetched += 1;
        return json({ outcome: "equivalent" });
      },
      log: (line) => logged.push(line),
    });

    expect(await checker.check("x", "x")).toBe("unavailable");
    expect(fetched).toBe(0);
    expect(logged).toHaveLength(1);
  });

  test("no log line carries what the student or the item wrote", async () => {
    const replies = [
      () => json({ outcome: "unparseable", field: "expected" }),
      () => json({ detail: "busy" }, 503),
      () => json({ outcome: "SECRET-STUDENT" }),
      () => {
        throw new TypeError("fetch failed for SECRET-STUDENT");
      },
    ];
    for (const reply of replies) {
      const { checker, logged } = adapter(reply);
      await checker.check("SECRET-STUDENT", "SECRET-EXPECTED");
      expect(logged.join("\n")).not.toContain("SECRET");
    }
  });
});
