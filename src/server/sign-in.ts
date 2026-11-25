import { accountForSession } from "./accounts.ts";
import type { App, AppDeps, SignInResult } from "./app.ts";
import { recordRole } from "./roles.ts";
import { allowSend, DAY_MS, HOUR_MS, MINUTE_MS } from "./send-limit.ts";
import { hashOf, newToken, normaliseEmail } from "./tokens.ts";
import { budgetAt, signUpModeOf } from "./usage.ts";

export const LINK_LIFETIME_MINUTES = 15;
const LINK_LIFETIME_MS = LINK_LIFETIME_MINUTES * 60_000;
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60_000;

type SignInOperations = Pick<
  App,
  "requestSignInLink" | "signInWithLink" | "currentAccount" | "signOut"
>;

export function signInOperations({
  sql,
  email,
  clock,
  baseUrl,
  firstAdminEmail,
  sendLimits,
}: AppDeps): SignInOperations {
  const firstAdmin = firstAdminEmail ? normaliseEmail(firstAdminEmail) : null;

  return {
    async requestSignInLink(input) {
      const address = normaliseEmail(input);
      if (!address) return { ok: false, reason: "invalid-email" };

      const now = clock.now();
      if (sendLimits !== "off") {
        // Per address first, and silently: past it the answer is the same
        // as for a link sent, so that no one learns anything of the address.
        // Its requests then never reach the breaker for all addresses.
        if (
          !(await allowSend(sql, now, `sign-in:${address}`, 15 * MINUTE_MS, 3)) ||
          !(await allowSend(sql, now, `sign-in:${address}`, DAY_MS, 10))
        ) {
          return { ok: true };
        }
        if (!(await allowSend(sql, now, "sign-in", HOUR_MS, 300))) {
          return { ok: false, reason: "too-many-requests" };
        }
      }

      const token = newToken();
      const expiresAt = new Date(now.getTime() + LINK_LIFETIME_MS);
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

        // `xmax` is 0 on a row this statement inserted: the account is new.
        const [account] = await tx<{ id: string; created: boolean }[]>`
          insert into account (email, created_at, last_active_at)
          values (${link.email}, ${now}, ${now})
          -- A sign-in is activity: it also cancels a pending deletion for
          -- inactivity.
          on conflict (email) do update
          set last_active_at = excluded.last_active_at,
            inactivity_warned_at = null
          returning id, (xmax = 0) as created
        `;
        // A new account joins the waitlist while sign-up is by invitation,
        // and while the month's AI spend stands at 80% of the ceiling or
        // more. Accounts that exist are never put on it, and neither is the
        // configured first admin.
        if (
          account!.created &&
          link.email !== firstAdmin &&
          ((await signUpModeOf(tx)) === "invite" || (await budgetAt(tx, now)).waitlisting)
        ) {
          await tx`
            update account set waitlisted_at = ${now} where id = ${account!.id}
          `;
        }
        if (link.email === firstAdmin) {
          // The upsert above holds this account's row lock, so two sign-ins
          // by the configured address cannot both see "no admin".
          const [existing] = await tx`
            select 1 from account where role = 'admin' limit 1
          `;
          if (!existing) {
            await recordRole(tx, {
              accountId: account!.id,
              role: "admin",
              changedBy: null,
              at: now,
            });
          }
        }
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

    currentAccount(sessionToken) {
      return accountForSession(sql, clock, sessionToken);
    },

    async signOut(sessionToken) {
      await sql`
        delete from session where token_hash = ${hashOf(sessionToken)}
      `;
    },
  };
}
