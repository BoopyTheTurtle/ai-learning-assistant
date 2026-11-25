import type { EmailSender } from "../ports.ts";

const ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const SENDER_NAME = "École Online";
const TIMEOUT_MS = 10_000;

type Options = {
  apiKey: string;
  /** The sender's address, on the site's own domain. */
  from: string;
  /** Where replies go: the contact address students and parents write to. */
  replyTo: string;
  /** Replaced by a stub in the adapter's tests. */
  fetch?: typeof fetch;
  /** Receives one line each time a message is not sent. */
  log?: (line: string) => void;
  timeoutMs?: number;
};

const escapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * The plain text as HTML: escaped, its https links made clickable, its line
 * breaks kept. The messages are written as plain text; this only carries them.
 */
export function htmlOf(text: string): string {
  const escaped = text.replace(/[&<>"']/g, (c) => escapes[c]!);
  const linked = escaped.replace(
    /https:\/\/[^\s<]+/g,
    (url) => `<a href="${url}">${url}</a>`,
  );
  return `<p>${linked.replace(/\r?\n/g, "<br>")}</p>`;
}

/**
 * Production transport: Brevo's transactional email API. A message Brevo
 * does not accept fails the send, so callers react as they do to any failed
 * send. The log line and the error name the cause only: never the recipient,
 * the text (it may carry a sign-in link), or the key.
 */
export function brevoEmail(options: Options): EmailSender {
  const post = options.fetch ?? fetch;
  const log = options.log ?? ((line: string) => console.warn(line));
  const fail = (cause: string): never => {
    log(`Email: not sent (${cause}).`);
    throw new Error(`Email not sent: ${cause}`);
  };

  return {
    async send(message) {
      let response: Response;
      try {
        response = await post(ENDPOINT, {
          method: "POST",
          headers: {
            "api-key": options.apiKey,
            accept: "application/json",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            sender: { name: SENDER_NAME, email: options.from },
            to: [{ email: message.to }],
            replyTo: { email: options.replyTo },
            subject: message.subject,
            textContent: message.text,
            // Brevo requires an HTML body when no template is used.
            htmlContent: htmlOf(message.text),
          }),
          signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
        });
      } catch (error) {
        // The error's message may quote the request: only its kind and its
        // system code (ECONNREFUSED, ENOTFOUND) are kept.
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        if (timedOut) return fail("timeout, no reply");
        const code = (error as { cause?: { code?: unknown } })?.cause?.code;
        return fail(typeof code === "string" ? `network error ${code}` : "network error");
      }
      if (!response.ok) return fail(`status ${response.status}`);
    },
  };
}
