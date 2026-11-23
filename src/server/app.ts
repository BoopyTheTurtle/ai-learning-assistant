import type { Sql } from "postgres";
import type { Option, Speciality } from "./catalogue.ts";
import type { Clock, EmailSender } from "./ports.ts";
import { profileOperations } from "./profile.ts";
import { roleOperations } from "./roles.ts";
import { signInOperations } from "./sign-in.ts";

export type AppDeps = {
  sql: Sql;
  email: EmailSender;
  clock: Clock;
  /** Origin of the site, used to build links in emails. */
  baseUrl: string;
  /**
   * The address that becomes admin when it signs in while no admin exists.
   * Set at deployment.
   */
  firstAdminEmail?: string;
};

/**
 * The application's server interface. Pages and server actions call these
 * operations, and so do the tests.
 */
export type App = {
  /** Emails a single-use sign-in link to the address. */
  requestSignInLink(email: string): Promise<RequestLinkResult>;
  /**
   * Exchanges the token from a sign-in link for a session. Creates the
   * account the first time an address signs in.
   */
  signInWithLink(token: string): Promise<SignInResult>;
  /** The account a session token belongs to, or null when it is not valid. */
  currentAccount(sessionToken: string | undefined): Promise<Account | null>;
  /** Ends the session. Unknown tokens are ignored. */
  signOut(sessionToken: string): Promise<void>;

  /**
   * Records the sign-up profile. A student under 15 must name a parent, who
   * receives a confirmation email; the account stays locked until then.
   */
  completeProfile(
    sessionToken: string | undefined,
    input: ProfileInput,
  ): Promise<CompleteProfileResult>;
  /** The parent's confirmation. Unlocks the account; safe to repeat. */
  confirmParentalConsent(token: string): Promise<ParentalConsentResult>;
  /**
   * Lets a locked student correct the parent's address. Sends a new
   * confirmation email and cancels the earlier link.
   */
  changeParentEmail(
    sessionToken: string | undefined,
    parentEmail: string,
  ): Promise<ChangeParentEmailResult>;
  /** Corrects the spécialités and options, from settings. */
  changeStudyChoices(
    sessionToken: string | undefined,
    choices: { specialities: string[]; options: string[] },
  ): Promise<ChangeStudyChoicesResult>;

  /** Admin only. Grants or revokes a role on an existing account. */
  setRole(
    sessionToken: string | undefined,
    email: string,
    role: string,
  ): Promise<SetRoleResult>;
  /** Admin only. Every reviewer and admin. */
  listStaff(
    sessionToken: string | undefined,
  ): Promise<
    { ok: true; staff: { email: string; role: Role }[] } | AdminRefusal
  >;
  /** Admin only. Every role change, newest first. */
  roleHistory(
    sessionToken: string | undefined,
  ): Promise<{ ok: true; changes: RoleChange[] } | AdminRefusal>;
};

/** An admin may also do everything a reviewer does. */
export type Role = "student" | "reviewer" | "admin";

export type AdminRefusal = {
  ok: false;
  reason: "not-signed-in" | "forbidden";
};

export type SetRoleResult =
  | { ok: true }
  | AdminRefusal
  | { ok: false; reason: "invalid-role" | "unknown-account" | "last-admin" };

export type RoleChange = {
  email: string;
  role: Role;
  /** `configuration` for the first admin, seeded at deployment. */
  source: "admin" | "configuration";
  /** The admin who made the change; null for configuration or a deleted admin. */
  changedBy: string | null;
  at: Date;
};

/**
 * - `needs-profile`: signed in, sign-up profile not yet given.
 * - `awaiting-parent`: under 15 at sign-up; locked until a parent confirms.
 * - `active`: may use the app. Reviewers and admins are always active:
 *   they need no student profile.
 */
export type AccountStatus = "needs-profile" | "awaiting-parent" | "active";

export type Account = {
  id: string;
  email: string;
  role: Role;
  status: AccountStatus;
  profile: Profile | null;
};

export type Profile = {
  displayName: string;
  sessionYear: number;
  specialities: Speciality[];
  options: Option[];
};

/** What the sign-up form submits. Codes arrive as untrusted strings. */
export type ProfileInput = {
  displayName: string;
  birthYear: number;
  birthMonth: number;
  sessionYear: number;
  specialities: string[];
  options: string[];
  consent: boolean;
  /** Required when the student is under 15. */
  parentEmail?: string;
};

export type RequestLinkResult =
  | { ok: true }
  | { ok: false; reason: "invalid-email" };

export type SignInResult =
  | { ok: true; sessionToken: string }
  | { ok: false; reason: "invalid" | "used" | "expired" };

export type CompleteProfileResult =
  | { ok: true; status: "active" | "awaiting-parent" }
  | {
      ok: false;
      reason:
        | "not-signed-in"
        | "already-complete"
        | "invalid-display-name"
        | "invalid-birth-date"
        | "invalid-session-year"
        | "invalid-specialities"
        | "invalid-options"
        | "consent-required"
        | "parent-email-required"
        | "invalid-parent-email";
    };

export type ChangeStudyChoicesResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not-signed-in"
        | "not-active"
        | "invalid-specialities"
        | "invalid-options";
    };

export type ParentalConsentResult =
  | { ok: true }
  | { ok: false; reason: "invalid" };

export type ChangeParentEmailResult =
  | { ok: true }
  | {
      ok: false;
      reason: "not-signed-in" | "not-awaiting-parent" | "invalid-parent-email";
    };

export { openSessionYears, PARENT_NOTICE } from "./profile.ts";
export { LINK_LIFETIME_MINUTES, SESSION_LIFETIME_MS } from "./sign-in.ts";

export function createApp(deps: AppDeps): App {
  return {
    ...signInOperations(deps),
    ...profileOperations(deps),
    ...roleOperations(deps),
  };
}
