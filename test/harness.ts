import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { inject } from "vitest";
import { createApp, type App } from "../src/server/app.ts";
import { TEMPLATE_DATABASE } from "./template.ts";
import type { EmailMessage, MathsOutcome } from "../src/server/ports.ts";

/**
 * Stands in for the maths checker service. Unscripted, it calls two
 * expressions equivalent when they are the same text, spaces aside.
 */
export type FakeMathsChecker = {
  /** Fixes the outcome of checking this pair. */
  script(student: string, expected: string, outcome: MathsOutcome): void;
  /** Every check the app has asked for, oldest first. */
  calls: { student: string; expected: string }[];
  /**
   * Holds every check from now on, once it is listed in `calls`, until the
   * returned function is called: two requests can then be made to meet.
   */
  hold(): () => void;
};

export type TestApp = {
  app: App;
  /** Every message the app has sent, oldest first. */
  emails: EmailMessage[];
  /** Moves the fake clock forward. */
  advance(ms: number): void;
  mathsChecker: FakeMathsChecker;
  close(): Promise<void>;
};

export const minutes = (n: number) => n * 60_000;
export const days = (n: number) => n * 24 * 60 * 60_000;

type Database = { sql: postgres.Sql; tables: string };

// One database per test file, copied from the migrated template and emptied
// before each test. Creating a database per test cost most of the run time.
let database: Promise<Database> | undefined;

async function openDatabase(): Promise<Database> {
  const adminUrl = inject("postgresUrl");
  const name = `t_${randomBytes(8).toString("hex")}`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name} template ${TEMPLATE_DATABASE}`);
  await admin.end();

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const sql = postgres(url.toString(), { max: 4, onnotice: () => {} });
  const rows = await sql<{ tablename: string }[]>`
    select tablename from pg_tables
    where schemaname = 'public' and tablename <> 'schema_migration'
  `;
  const tables = rows.map((row) => `"${row.tablename}"`).join(", ");
  return { sql, tables };
}

/**
 * Builds the application on an empty, migrated database in the real Postgres
 * server, with the email sender and the clock faked.
 */
export async function createTestApp(
  options: { firstAdminEmail?: string } = {},
): Promise<TestApp> {
  database ??= openDatabase();
  const { sql, tables } = await database;
  await sql.unsafe(`truncate table ${tables} restart identity cascade`);

  const emails: EmailMessage[] = [];
  let now = new Date("2027-01-18T08:00:00Z").getTime();

  const scripted = new Map<string, MathsOutcome>();
  let held: Promise<void> | null = null;
  const mathsChecker: FakeMathsChecker = {
    script(student, expected, outcome) {
      scripted.set(`${student}|${expected}`, outcome);
    },
    calls: [],
    hold() {
      let release = () => {};
      held = new Promise((resolve) => {
        release = resolve;
      });
      return () => {
        held = null;
        release();
      };
    },
  };
  const spaceless = (text: string) => text.replace(/\s+/g, "");

  const app = createApp({
    sql,
    email: {
      async send(message) {
        emails.push(message);
      },
    },
    clock: { now: () => new Date(now) },
    mathsChecker: {
      async check(student, expected) {
        mathsChecker.calls.push({ student, expected });
        if (held) await held;
        return (
          scripted.get(`${student}|${expected}`) ??
          (spaceless(student) === spaceless(expected) ? "equivalent" : "different")
        );
      },
    },
    baseUrl: "https://app.test",
    firstAdminEmail: options.firstAdminEmail,
  });

  return {
    app,
    emails,
    advance(ms) {
      now += ms;
    },
    mathsChecker,
    // The file's database stays open for its next test; global setup
    // drops every test database when the run ends.
    async close() {},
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
