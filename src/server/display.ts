import { accountForSession } from "./accounts.ts";
import type { App, AppDeps } from "./app.ts";
import { isRecord } from "./programme.ts";
import { hashOf } from "./tokens.ts";

// The dyslexia-friendly display: one preference, kept on the account so that
// it follows the student from one device to the next. The layout reads it on
// every page and sets a class on the body: the page arrives already styled.

type DisplayOperations = Pick<App, "displayPreference" | "setDisplayPreference">;

export function displayOperations({ sql, clock }: AppDeps): DisplayOperations {
  return {
    async displayPreference(sessionToken) {
      if (typeof sessionToken !== "string" || sessionToken === "") {
        return { dyslexiaFriendly: false };
      }
      // One read, and nothing written: every page asks, and using the
      // session as activity is `accountForSession`'s business.
      const [row] = await sql<{ dyslexia_display: boolean }[]>`
        select account.dyslexia_display
        from session
        join account on account.id = session.account_id
        where session.token_hash = ${hashOf(sessionToken)}
          and session.expires_at > ${clock.now()}
      `;
      return { dyslexiaFriendly: row?.dyslexia_display ?? false };
    },

    async setDisplayPreference(sessionToken, preference) {
      const account = await accountForSession(sql, clock, sessionToken);
      if (!account) return { ok: false, reason: "not-signed-in" };
      // Refused until the account is active. Before the profile there is no
      // consent to record anything; a student under 15 waits for a parent,
      // and nothing accrues on the account before that parent agrees
      // (the notice they read names this preference); a waitlisted account
      // holds nothing but its address.
      if (account.status !== "active") return { ok: false, reason: "not-active" };
      if (!isRecord(preference) || typeof preference.dyslexiaFriendly !== "boolean") {
        return { ok: false, reason: "invalid-preference" };
      }
      await sql`
        update account set dyslexia_display = ${preference.dyslexiaFriendly}
        where id = ${account.id}
      `;
      return { ok: true };
    },
  };
}
