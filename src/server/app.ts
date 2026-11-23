import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "postgres";
import type { Clock, EmailSender } from "./ports.ts";

export type AppDeps = {
  sql: Sql;
  email: EmailSender;
  clock: Clock;
  /** Origin of the site, used to build links in emails. */
  baseUrl: string;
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
};

export type Account = { id: string; email: string };

export type RequestLinkResult =
  | { ok: true }
  | { ok: false; reason: "invalid-email" };

export type SignInResult =
  | { ok: true; sessionToken: string }
  | { ok: false; reason: "invalid" | "used" | "expired" };

export const LINK_LIFETIME_MINUTES = 15;
const LINK_LIFETIME_MS = LINK_LIFETIME_MINUTES * 60_000;
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60_000;

const newToken = () => randomBytes(32).toString("base64url");
const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** Trimmed and lower-cased, or null when it cannot be an email address. */
function normaliseEmail(input: string): string | null {
  const address = input.trim().toLowerCase();
  if (address.length > 254) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null;
}

export function createApp({ sql, email, clock, baseUrl }: AppDeps): App {
  return {
    async requestSignInLink(input) {
      const address = normaliseEmail(input);
      if (!address) return { ok: false, reason: "invalid-email" };

      const token = newToken();
      const expiresAt = new Date(clock.now().getTime() + LINK_LIFETIME_MS);
      await sql`
        insert into sign_in_link (token_hash, email, expires_at)
        values (${hashOf(token)}, ${address}, ${expiresAt})
      `;
      const link = `${baseUrl}/sign-in/verify?token=${token}`;
      await email.send({
        to: address,
        subject: "Ton lien de connexion",
        text: `Bonjour,\n\nClique sur ce lien pour te connecter :\n${link}\n\nIl est valable ${LINK_LIFETIME_MINUTES} minutes et ne fonctionne qu'une fois. Si tu n'as rien demandé, ignore ce message.\n`,
      });
      return { ok: true };
    },

    async signInWithLink(token) {
      const now = clock.now();
      const tokenHash = hashOf(token);
      // One transaction: a failure after the link is claimed must not burn it.
      return sql.begin(async (tx): Promise<SignInResult> => {
        // Claiming the link in one statement keeps it single-use under a race.
        const [link] = await tx<{ email: string }[]>`
          update sign_in_link set used_at = ${now}
          where token_hash = ${tokenHash}
            and used_at is null
            and expires_at > ${now}
          returning email
        `;
        if (!link) {
          const [refused] = await tx<{ used: boolean }[]>`
            select used_at is not null as used
            from sign_in_link where token_hash = ${tokenHash}
          `;
          if (!refused) return { ok: false, reason: "invalid" };
          return { ok: false, reason: refused.used ? "used" : "expired" };
        }

        const [account] = await tx<{ id: string }[]>`
          insert into account (email, created_at)
          values (${link.email}, ${now})
          on conflict (email) do update set email = excluded.email
          returning id
        `;
        const sessionToken = newToken();
        await tx`
          insert into session (token_hash, account_id, expires_at)
          values (
            ${hashOf(sessionToken)},
            ${account!.id},
            ${new Date(now.getTime() + SESSION_LIFETIME_MS)}
          )
        `;
        return { ok: true, sessionToken };
      });
    },

    async currentAccount(sessionToken) {
      if (!sessionToken) return null;
      const [account] = await sql<Account[]>`
        select account.id, account.email
        from session
        join account on account.id = session.account_id
        where session.token_hash = ${hashOf(sessionToken)}
          and session.expires_at > ${clock.now()}
      `;
      return account ?? null;
    },

    async signOut(sessionToken) {
      await sql`
        delete from session where token_hash = ${hashOf(sessionToken)}
      `;
    },
  };
}
