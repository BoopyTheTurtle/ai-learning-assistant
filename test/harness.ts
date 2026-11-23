import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { inject } from "vitest";
import { createApp, type App } from "../src/server/app.ts";
import { migrate } from "../src/server/migrate.ts";
import type { EmailMessage } from "../src/server/ports.ts";

export type TestApp = {
  app: App;
  /** Every message the app has sent, oldest first. */
  emails: EmailMessage[];
  /** Moves the fake clock forward. */
  advance(ms: number): void;
  close(): Promise<void>;
};

export const minutes = (n: number) => n * 60_000;
export const days = (n: number) => n * 24 * 60 * 60_000;

/**
 * Builds the application on a fresh, migrated database in the real Postgres
 * server, with the email sender and the clock faked.
 */
export async function createTestApp(
  options: { firstAdminEmail?: string } = {},
): Promise<TestApp> {
  const adminUrl = inject("postgresUrl");
  const name = `t_${randomBytes(8).toString("hex")}`;

  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  await admin.end();

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const sql = postgres(url.toString(), { onnotice: () => {} });
  await migrate(sql);

  const emails: EmailMessage[] = [];
  let now = new Date("2027-01-18T08:00:00Z").getTime();

  const app = createApp({
    sql,
    email: {
      async send(message) {
        emails.push(message);
      },
    },
    clock: { now: () => new Date(now) },
    baseUrl: "https://app.test",
    firstAdminEmail: options.firstAdminEmail,
  });

  return {
    app,
    emails,
    advance(ms) {
      now += ms;
    },
    async close() {
      await sql.end();
      const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
      await admin.unsafe(`drop database ${name}`);
      await admin.end();
    },
  };
}

/** The sign-in token carried by the link in an email, as a student would click it. */
export function tokenIn(message: EmailMessage): string {
  const link = message.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error("The email contains no link");
  const token = new URL(link).searchParams.get("token");
  if (!token) throw new Error("The link carries no token");
  return token;
}

/** Requests a link for the address, follows it, and returns the session token. */
export async function signIn(t: TestApp, email: string): Promise<string> {
  await t.app.requestSignInLink(email);
  const result = await t.app.signInWithLink(tokenIn(t.emails.at(-1)!));
  if (!result.ok) throw new Error(`Sign-in failed: ${result.reason}`);
  return result.sessionToken;
}
