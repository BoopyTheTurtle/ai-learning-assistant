import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { EmailSender } from "../ports.ts";

/**
 * Development and browser-test transport: appends each message as one JSON
 * line to a local file and prints it. Never used in production.
 */
export function fileOutbox(dir: string): EmailSender {
  const file = path.join(dir, "emails.jsonl");
  return {
    async send(message) {
      await mkdir(dir, { recursive: true });
      await appendFile(file, JSON.stringify(message) + "\n", "utf8");
      console.log(`[email to ${message.to}] ${message.subject}\n${message.text}`);
    },
  };
}
