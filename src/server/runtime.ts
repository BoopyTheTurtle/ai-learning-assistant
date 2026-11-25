import postgres from "postgres";
import { brevoEmail } from "./adapters/brevo-email.ts";
import { fileOutbox } from "./adapters/file-outbox.ts";
import {
  anthropicTutorModel,
  DEFAULT_MODELS,
} from "./adapters/anthropic-tutor-model.ts";
import { httpMathsChecker } from "./adapters/http-maths-checker.ts";
import { MISTRAL_MODELS, mistralTutorModel } from "./adapters/mistral-tutor-model.ts";
import { scriptedTutorModel } from "./adapters/scripted-tutor-model.ts";
import { createApp, type App } from "./app.ts";
import { PLACEHOLDER_CONTACT } from "./contact.ts";
import { normaliseEmail } from "./tokens.ts";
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
  if (transport === "brevo") {
    return brevoEmail({
      apiKey: required("BREVO_API_KEY"),
      from: senderAddressFromEnv(),
      replyTo: contactEmailFromEnv(),
    });
  }
  throw new Error(
    `No email transport configured (EMAIL_TRANSPORT=${transport ?? ""})`,
  );
}

/** `EMAIL_FROM`: the address mail is sent from, on the site's own domain. */
function senderAddressFromEnv(): string {
  const given = normaliseEmail(required("EMAIL_FROM"));
  if (!given) throw new Error("EMAIL_FROM is not an email address");
  return given;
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

/** `TUTOR_PROVIDER`: `mistral` (the default) or `anthropic`. */
export function providerFromEnv(): "anthropic" | "mistral" {
  const provider = process.env.TUTOR_PROVIDER || "mistral";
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

/**
 * `SEND_LIMITS=off` lifts the limits on sign-in links and parent emails, for
 * the browser tests. Refused in production.
 */
export function sendLimitsFromEnv(): "on" | "off" {
  if (process.env.SEND_LIMITS !== "off") return "on";
  if (process.env.NODE_ENV === "production") {
    throw new Error("SEND_LIMITS=off is for development only");
  }
  return "off";
}

/**
 * The address students and parents write to, from `CONTACT_EMAIL`: shown on
 * the privacy notice and in the parent's email. Required in production; in
 * development a placeholder that can receive nothing stands in.
 */
export function contactEmailFromEnv(): string {
  const given = process.env.CONTACT_EMAIL ? normaliseEmail(process.env.CONTACT_EMAIL) : null;
  if (given) return given;
  if (process.env.NODE_ENV === "production") {
    throw new Error("Set CONTACT_EMAIL to the address students and parents write to");
  }
  return PLACEHOLDER_CONTACT;
}

/**
 * `MATHS_CHECKER_SECRET`, which the maths checker requires of every caller.
 * Required in production. In development `npm run dev` sets it; left unset,
 * every check is refused and maths answers are "unavailable".
 */
export function mathsCheckerSecretFromEnv(): string | undefined {
  const secret = process.env.MATHS_CHECKER_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("Set MATHS_CHECKER_SECRET to the maths checker's shared secret");
  }
  return undefined;
}

/** The association that publishes the site, as the legal notice names it. */
export type Publisher = {
  name: string;
  address: string;
  /** LCEN asks a legal person for a telephone number, beside the email. */
  phone: string;
  /** Its registration, such as the RNA number of a declared association. */
  registration: string;
  /** The person legally responsible for what the site publishes. */
  director: string;
  /** True for the stand-in of development, which the page marks as such. */
  placeholder: boolean;
};

const PUBLISHER_VARIABLES = {
  name: "PUBLISHER_NAME",
  address: "PUBLISHER_ADDRESS",
  phone: "PUBLISHER_PHONE",
  registration: "PUBLISHER_REGISTRATION",
  director: "PUBLICATION_DIRECTOR",
} as const;

/**
 * The publisher, from `PUBLISHER_NAME`, `PUBLISHER_ADDRESS`, `PUBLISHER_PHONE`,
 * `PUBLISHER_REGISTRATION`, and `PUBLICATION_DIRECTOR`: French law (LCEN)
 * requires a site to name them. Required in production; in development a
 * placeholder, marked as one, stands in.
 */
export function publisherFromEnv(): Publisher {
  const entries = Object.entries(PUBLISHER_VARIABLES) as [keyof typeof PUBLISHER_VARIABLES, string][];
  const missing = entries.find(([, variable]) => !process.env[variable]?.trim());
  if (!missing) {
    const given = Object.fromEntries(
      entries.map(([key, variable]) => [key, process.env[variable]!.trim()]),
    ) as Record<keyof typeof PUBLISHER_VARIABLES, string>;
    return { ...given, placeholder: false };
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(`Set ${missing[1]} for the legal notice`);
  }
  return {
    name: "Nom de l'association à renseigner",
    address: "Adresse du siège à renseigner",
    phone: "Téléphone à renseigner",
    registration: "Numéro RNA à renseigner",
    director: "à renseigner",
    placeholder: true,
  };
}

/**
 * The site's origin, from `BASE_URL`, without a final slash. In production
 * it must be https: sign-in links and the session cookie travel over it.
 */
export function baseUrlFromEnv(): string {
  const baseUrl = required("BASE_URL").replace(/\/$/, "");
  if (process.env.NODE_ENV === "production" && !baseUrl.startsWith("https://")) {
    throw new Error("BASE_URL must start with https:// in production");
  }
  return baseUrl;
}

// Kept on globalThis so development hot reloads reuse one connection pool.
const holder = globalThis as typeof globalThis & { __app?: App };

/** The application wired to the real database, email transport, and clock. */
export function getApp(): App {
  // The legal notice reads the publisher itself; production refuses to
  // start without one, as it does without a contact address.
  if (!holder.__app) publisherFromEnv();
  holder.__app ??= createApp({
    sql: postgres(required("DATABASE_URL")),
    email: emailFromEnv(),
    clock: { now: () => new Date() },
    // Unset, maths answers are refused as "checker unavailable".
    mathsChecker: httpMathsChecker(process.env.MATHS_CHECKER_URL || undefined, {
      secret: mathsCheckerSecretFromEnv(),
    }),
    tutorModel: tutorModelFromEnv(),
    baseUrl: baseUrlFromEnv(),
    firstAdminEmail: process.env.FIRST_ADMIN_EMAIL || undefined,
    sendLimits: sendLimitsFromEnv(),
    contactEmail: contactEmailFromEnv(),
  });
  return holder.__app;
}
