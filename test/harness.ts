import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { inject } from "vitest";
import { createApp, type App, type SignUpMode } from "../src/server/app.ts";
import { createJobs, type Jobs } from "../src/server/jobs.ts";
import { SIGN_UP_SETTING } from "../src/server/usage.ts";
import { TEMPLATE_DATABASE } from "./template.ts";
import type {
  EmailMessage,
  MathsOutcome,
  ModelEvent,
  ModelPurpose,
  ModelRequest,
  ModelUsage,
} from "../src/server/ports.ts";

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

/** What the fake model answers to one call. */
export type ScriptedReply = {
  /** The whole output, sent in one piece. */
  text?: string;
  /** Or the output in the pieces it is streamed in. */
  chunks?: string[];
  /** Missing counts are 0: an unscripted call costs nothing. */
  usage?: Partial<ModelUsage>;
  model?: string;
  /** The call fails, after its pieces if it has any. */
  fail?: "unavailable" | "refused";
};

/**
 * Stands in for the AI model. Unscripted, a tutoring call answers a short
 * reply marked hors programme, the check of an attempt says there is one
 * and no request,
 * and the distress check says there is nothing to report.
 */
export type FakeTutorModel = {
  /** Queues the answer to the next call made for this purpose. */
  script(purpose: ModelPurpose, reply: ScriptedReply | string): void;
  /** Fixes the answer to every call for this purpose that is not queued. */
  always(purpose: ModelPurpose, reply: ScriptedReply | string): void;
  /** Every call the app has made, oldest first, with what the model was shown. */
  calls: ModelRequest[];
  /** The abort signal each call was given, in the same order. */
  signals: (AbortSignal | undefined)[];
  /**
   * Holds every call for this purpose from now on, once it is listed in
   * `calls`, until the returned function is called: something else can
   * then be made to happen while the model is answering.
   */
  hold(purpose: ModelPurpose): () => void;
};

const MODEL_DEFAULTS: Record<ModelPurpose, string> = {
  explanation: "HORS-PROGRAMME\nRéponse d’essai.",
  "essay-feedback": "HORS-PROGRAMME\nRéponse d’essai.",
  "attempt-check": "ESSAI",
  "distress-check": "RAS",
  "exercise-match": "AUCUN",
};

export type TestApp = {
  app: App;
  /** The scheduled jobs, on the same database, clock, and email sender. */
  jobs: Jobs;
  /** Every message the app has sent, oldest first. */
  emails: EmailMessage[];
  /** Moves the fake clock forward. */
  advance(ms: number): void;
  /** From now on, sending an email to this address fails. */
  failEmailTo(address: string): void;
  /** Undoes `failEmailTo`. */
  deliverEmailTo(address: string): void;
  mathsChecker: FakeMathsChecker;
  tutorModel: FakeTutorModel;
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
  options: {
    firstAdminEmail?: string;
    /**
     * `invite` keeps the real default, sign-up by invitation. Unset, sign-up
     * is open, as an admin would set it, so that a test's students sign up.
     */
    signUp?: SignUpMode;
  } = {},
): Promise<TestApp> {
  database ??= openDatabase();
  const { sql, tables } = await database;
  await sql.unsafe(`truncate table ${tables} restart identity cascade`);
  if (options.signUp !== "invite") {
    await sql`
      insert into setting (key, value, updated_at)
      values (${SIGN_UP_SETTING}, ${sql.json({ mode: "open" })}, now())
    `;
  }

  const emails: EmailMessage[] = [];
  const undeliverable = new Set<string>();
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

  const queued = new Map<ModelPurpose, ScriptedReply[]>();
  const fixed = new Map<ModelPurpose, ScriptedReply>();
  const heldCalls = new Map<ModelPurpose, Promise<void>>();
  const scriptOf = (reply: ScriptedReply | string): ScriptedReply =>
    typeof reply === "string" ? { text: reply } : reply;
  const tutorModel: FakeTutorModel = {
    script(purpose, reply) {
      queued.set(purpose, [...(queued.get(purpose) ?? []), scriptOf(reply)]);
    },
    always(purpose, reply) {
      fixed.set(purpose, scriptOf(reply));
    },
    calls: [],
    signals: [],
    hold(purpose) {
      let release = () => {};
      heldCalls.set(
        purpose,
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      return () => {
        heldCalls.delete(purpose);
        release();
      };
    },
  };
  async function* modelReply(
    request: ModelRequest,
    call?: { signal?: AbortSignal },
  ): AsyncGenerator<ModelEvent> {
    tutorModel.calls.push(structuredClone(request));
    tutorModel.signals.push(call?.signal);
    await heldCalls.get(request.purpose);
    const scripted = queued.get(request.purpose)?.shift() ??
      fixed.get(request.purpose) ?? { text: MODEL_DEFAULTS[request.purpose] };
    const model = scripted.model ?? `fake-${request.tier}`;
    const usage: ModelUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      ...scripted.usage,
    };
    for (const text of scripted.chunks ?? (scripted.text ? [scripted.text] : [])) {
      // A real stream arrives over several turns of the event loop.
      await Promise.resolve();
      yield { type: "text", text };
    }
    yield scripted.fail
      ? { type: "failed", reason: scripted.fail, model, usage }
      : { type: "end", model, usage };
  }

  const email = {
    async send(message: EmailMessage) {
      if (undeliverable.has(message.to)) throw new Error("Mailbox unavailable");
      emails.push(message);
    },
  };
  const clock = { now: () => new Date(now) };
  const jobs = createJobs({ sql, email, clock, baseUrl: "https://app.test" });
  const app = createApp({
    sql,
    email,
    clock,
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
    tutorModel: { reply: modelReply },
    baseUrl: "https://app.test",
    firstAdminEmail: options.firstAdminEmail,
    contactEmail: "contact@app.test",
  });

  return {
    app,
    jobs,
    emails,
    advance(ms) {
      now += ms;
    },
    failEmailTo(address) {
      undeliverable.add(address);
    },
    deliverEmailTo(address) {
      undeliverable.delete(address);
    },
    mathsChecker,
    tutorModel,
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
