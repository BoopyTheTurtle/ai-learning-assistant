import postgres from "postgres";
import { fileOutbox } from "./adapters/file-outbox.ts";
import {
  anthropicTutorModel,
  DEFAULT_MODELS,
} from "./adapters/anthropic-tutor-model.ts";
import { httpMathsChecker } from "./adapters/http-maths-checker.ts";
import { MISTRAL_MODELS, mistralTutorModel } from "./adapters/mistral-tutor-model.ts";
import { scriptedTutorModel } from "./adapters/scripted-tutor-model.ts";
import { createApp, type App } from "./app.ts";
import type { EmailSender, ModelTier, TutorModel } from "./ports.ts";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export function emailFromEnv(): EmailSender {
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

/**
 * The AI model behind the tutor. Without a key the tutor answers
 * "unavailable" and the rest of the site is unaffected. The key is read here
 * and handed to the adapter: it is never logged and never sent to a browser.
 */
export function tutorModelFromEnv(): TutorModel {
  if (process.env.TUTOR_MODEL === "fake") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("TUTOR_MODEL=fake is for development only");
    }
    return scriptedTutorModel();
  }
  const models = modelsFromEnv();
  if (providerFromEnv() === "mistral") {
    return mistralTutorModel({ apiKey: process.env.MISTRAL_API_KEY || undefined, models });
  }
  return anthropicTutorModel({ apiKey: process.env.ANTHROPIC_API_KEY || undefined, models });
}

/** `TUTOR_PROVIDER`: `anthropic` (the default) or `mistral`. */
export function providerFromEnv(): "anthropic" | "mistral" {
  const provider = process.env.TUTOR_PROVIDER || "anthropic";
  if (provider !== "anthropic" && provider !== "mistral") {
    throw new Error(`Unknown TUTOR_PROVIDER=${provider}`);
  }
  return provider;
}

/** The environment variable that holds the provider's key. */
export function providerKeyName(): string {
  return providerFromEnv() === "mistral" ? "MISTRAL_API_KEY" : "ANTHROPIC_API_KEY";
}

function modelsFromEnv(): Record<ModelTier, string> {
  const defaults = providerFromEnv() === "mistral" ? MISTRAL_MODELS : DEFAULT_MODELS;
  return {
    fast: process.env.TUTOR_MODEL_FAST || defaults.fast,
    strong: process.env.TUTOR_MODEL_STRONG || defaults.strong,
  };
}

/**
 * The model ids the site is set up to call, one per tier; empty for the
 * scripted stand-in. For the admin to compare with an evaluation run's.
 */
export function configuredModelIds(): string[] {
  if (process.env.TUTOR_MODEL === "fake") return [];
  const models = modelsFromEnv();
  return [models.fast, models.strong];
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
    tutorModel: tutorModelFromEnv(),
    baseUrl: required("BASE_URL").replace(/\/$/, ""),
    firstAdminEmail: process.env.FIRST_ADMIN_EMAIL || undefined,
  });
  return holder.__app;
}
