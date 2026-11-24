import postgres from "postgres";
import { fileOutbox } from "./adapters/file-outbox.ts";
import { httpMathsChecker } from "./adapters/http-maths-checker.ts";
import { createApp, type App } from "./app.ts";
import type { EmailSender } from "./ports.ts";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

function emailFromEnv(): EmailSender {
  const transport = process.env.EMAIL_TRANSPORT;
  if (transport === "file") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("EMAIL_TRANSPORT=file is for development only");
    }
    return fileOutbox(process.env.EMAIL_OUTBOX_DIR ?? ".outbox");
  }
  // The production email provider is not chosen yet; add its adapter here.
  throw new Error(
    `No email transport configured (EMAIL_TRANSPORT=${transport ?? ""})`,
  );
}

// Kept on globalThis so development hot reloads reuse one connection pool.
const holder = globalThis as typeof globalThis & { __app?: App };

/** The application wired to the real database, email transport, and clock. */
export function getApp(): App {
  holder.__app ??= createApp({
    sql: postgres(required("DATABASE_URL")),
    email: emailFromEnv(),
    clock: { now: () => new Date() },
    // Unset, maths answers are refused as "checker unavailable".
    mathsChecker: httpMathsChecker(process.env.MATHS_CHECKER_URL || undefined),
    baseUrl: required("BASE_URL").replace(/\/$/, ""),
    firstAdminEmail: process.env.FIRST_ADMIN_EMAIL || undefined,
  });
  return holder.__app;
}
