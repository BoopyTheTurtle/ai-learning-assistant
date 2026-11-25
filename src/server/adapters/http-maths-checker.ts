import type { MathsChecker, MathsOutcome } from "../ports.ts";

/**
 * The service abandons a check after 2 seconds and waits up to 5 for a free
 * worker; past that, something else is wrong.
 */
const TIMEOUT_MS = 8000;

type Options = {
  /** Replaced by a stub in the adapter's tests. */
  fetch?: typeof fetch;
  /** Receives one line each time the service gives no verdict. */
  log?: (line: string) => void;
  timeoutMs?: number;
  /** Sent as a bearer token: the service refuses any other caller. */
  secret?: string;
};

/**
 * Calls the maths checker service (`maths-checker/`) over HTTP. Anything
 * short of a verdict is "unavailable": a network failure, a slow or busy
 * service, an unexpected reply. Without a URL the service is taken as absent.
 *
 * Each "unavailable" is logged, so that an outage shows. The line names the
 * cause, never the expressions: what a student typed stays out of the logs.
 */
export function httpMathsChecker(
  baseUrl: string | undefined,
  options: Options = {},
): MathsChecker {
  const url = baseUrl ? `${baseUrl.replace(/\/$/, "")}/check` : null;
  const send = options.fetch ?? fetch;
  const log = options.log ?? ((line: string) => console.warn(line));
  const unavailable = (cause: string): MathsOutcome => {
    log(`Maths checker: unavailable (${cause}).`);
    return "unavailable";
  };

  return {
    async check(student, expected): Promise<MathsOutcome> {
      if (!url) return unavailable("MATHS_CHECKER_URL is not set");
      let response: Response;
      try {
        response = await send(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(options.secret ? { authorization: `Bearer ${options.secret}` } : {}),
          },
          body: JSON.stringify({ student, expected }),
          signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
        });
      } catch (error) {
        // The error's message may quote the request: only its kind is kept.
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        return unavailable(timedOut ? "timeout, no reply" : "network error");
      }
      if (response.status === 401) {
        return unavailable("status 401, the service refused MATHS_CHECKER_SECRET");
      }
      if (response.status !== 200) return unavailable(`status ${response.status}`);
      let reply: { outcome?: unknown; field?: unknown };
      try {
        reply = (await response.json()) as typeof reply;
      } catch {
        return unavailable("status 200, unreadable reply");
      }
      switch (reply?.outcome) {
        case "equivalent":
        case "different":
        case "timeout":
          return reply.outcome;
        case "unparseable":
          // When the expected expression is the unreadable one, the item is
          // at fault: the student cannot fix that by typing again.
          return reply.field === "student"
            ? "unparseable"
            : unavailable("status 200, the item's expected expression is unparseable");
        default:
          return unavailable("status 200, unknown outcome");
      }
    },
  };
}
