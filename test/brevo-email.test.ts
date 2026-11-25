import { describe, expect, test } from "vitest";
import { brevoEmail, htmlOf } from "../src/server/adapters/brevo-email.ts";

type Call = { url: string; method: string | undefined; headers: Headers; body: unknown };

/** The adapter over a stub `fetch`: no Brevo, no network. */
function adapter(reply: (signal: AbortSignal) => Promise<Response> | Response) {
  const calls: Call[] = [];
  const logged: string[] = [];
  const sender = brevoEmail({
    apiKey: "xkeysib-secret",
    from: "no-reply@ecoleonline.fr",
    replyTo: "contact@ecoleonline.fr",
    fetch: async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method,
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)),
      });
      return reply(init!.signal!);
    },
    log: (line) => logged.push(line),
    timeoutMs: 50,
  });
  return { sender, calls, logged };
}

const message = {
  to: "eleve@example.test",
  subject: "Ton lien de connexion",
  text: "Ouvre ce lien : https://ecoleonline.fr/sign-in?token=abc",
};

describe("email through Brevo", () => {
  test("it posts the message to Brevo's transactional API, from École Online", async () => {
    const { sender, calls } = adapter(() => Response.json({ messageId: "<1@brevo>" }, { status: 201 }));

    await sender.send(message);

    expect(calls).toHaveLength(1);
    const [call] = calls as [Call];
    expect(call.url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(call.method).toBe("POST");
    expect(call.headers.get("api-key")).toBe("xkeysib-secret");
    expect(call.body).toEqual({
      sender: { name: "École Online", email: "no-reply@ecoleonline.fr" },
      to: [{ email: "eleve@example.test" }],
      replyTo: { email: "contact@ecoleonline.fr" },
      subject: "Ton lien de connexion",
      textContent: "Ouvre ce lien : https://ecoleonline.fr/sign-in?token=abc",
      htmlContent:
        '<p>Ouvre ce lien : <a href="https://ecoleonline.fr/sign-in?token=abc">https://ecoleonline.fr/sign-in?token=abc</a></p>',
    });
  });

  test("the HTML body escapes the text and keeps its line breaks", () => {
    expect(htmlOf("Bonjour,\n\n<Léa> & \"toi\"\nhttps://ecoleonline.fr/a?x=1&y=2")).toBe(
      "<p>Bonjour,<br><br>&lt;Léa&gt; &amp; &quot;toi&quot;<br>" +
        '<a href="https://ecoleonline.fr/a?x=1&amp;y=2">https://ecoleonline.fr/a?x=1&amp;y=2</a></p>',
    );
  });

  test("a refusal fails the send and logs the status, never the recipient, text, or key", async () => {
    const { sender, logged } = adapter(() =>
      Response.json({ code: "unauthorized", message: "Key not found" }, { status: 401 }),
    );

    const sent = sender.send(message);

    await expect(sent).rejects.toThrow("status 401");
    await sent.catch((error: Error) => {
      expect(error.message).not.toContain("eleve@example.test");
      expect(error.message).not.toContain("token=abc");
    });
    expect(logged).toEqual(["Email: not sent (status 401)."]);
  });

  test("a network failure fails the send and logs only its kind and code", async () => {
    const { sender, logged } = adapter(() => {
      throw new TypeError("fetch failed for eleve@example.test", {
        cause: { code: "ECONNREFUSED", address: "eleve@example.test" },
      });
    });

    await expect(sender.send(message)).rejects.toThrow("network error ECONNREFUSED");
    expect(logged).toEqual(["Email: not sent (network error ECONNREFUSED)."]);
  });

  test("a reply that never comes fails the send as a timeout", async () => {
    const { sender, logged } = adapter(
      (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );

    await expect(sender.send(message)).rejects.toThrow("timeout");
    expect(logged).toEqual(["Email: not sent (timeout, no reply)."]);
  });
});
