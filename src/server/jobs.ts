import type { PendingQuery, Row, Sql, TransactionSql } from "postgres";
import { forgetAddress, removeAccount } from "./account-data.ts";
import { consentsAlone } from "./accounts.ts";
import type { AppDeps, RetentionCounts } from "./app.ts";
import { recordRetentionRun } from "./retention-log.ts";
import {
  CONVERSATION_DAYS,
  IDLE_LIMIT_DAYS,
  SIGN_UP_DAYS,
  WARNING_DAYS,
} from "./retention-rules.ts";
import { purgeSendLimits } from "./send-limit.ts";
import { normaliseEmail } from "./tokens.ts";

// The scheduled jobs, and the operator's one-off removal of named accounts.
// They sit behind their own entry point, `createJobs`:
// no page, server action, or route can reach them. `scripts/retention.ts`
// runs them; the tests reach them as `t.jobs`. They read the time from the
// clock they are given, never from the system.

const DAY_MS = 24 * 60 * 60_000;

/** One stderr line by the error's name and code, never the error itself. */
function logFailure(what: string, error: unknown) {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  console.error(`Job failed ${what}: ${String(name ?? "Error")} ${String(code ?? "")}`.trim());
}

export { CONVERSATION_DAYS, IDLE_LIMIT_DAYS, SIGN_UP_DAYS, WARNING_DAYS };

/** An expired sign-in link is kept this long, then removed. */
export const EXPIRED_LINK_DAYS = 1;

/** The advisory lock that keeps two runs from overlapping. */
const RETENTION_LOCK = 7_421_021;

export type RetentionReport =
  | ({ ran: true } & RetentionCounts)
  /** Another run holds the lock: this one did nothing. */
  | { ran: false };

export type Jobs = {
  /**
   * Applies the retention rules as of now. Safe to run at any interval, to
   * run twice, and to run late. A failure on one account does not stop the
   * run: it is counted in `failed`.
   *
   * - Tutor messages written 90 days ago or more are removed, with the
   *   reports on them and the log of what the model wrote; a conversation
   *   left empty is removed.
   * - Sign-in links are removed a day after they expire, sessions once
   *   they have expired: a link holds an address that may have no account.
   *   The counts of email windows go 2 days after their window began.
   * - A student account with no profile, 30 days after the latest of its
   *   creation, its admission from the waitlist, and its last activity, is
   *   deleted: signing in to finish the sign-up restarts the count. So is
   *   one still waiting for a parent 30 days after its profile, whatever
   *   address it gave since. An account on the waitlist waits on the
   *   association, and is kept.
   * - A student who waited for a parent and has turned 15 since has an open
   *   account: the parent's address and links are forgotten.
   * - A student account idle for 335 days is sent one warning. Idle for 365
   *   days, and warned at least 30 days ago, it is deleted. Any sign-in or
   *   use of a session in between cancels the warning. Without a warning
   *   that was delivered, nothing is deleted.
   *
   * Reviewers and admins are never warned or deleted here.
   */
  runRetention(): Promise<RetentionReport>;
  /**
   * The operator's one-off removal of named student accounts, such as the
   * testers' on the eve of the alpha. Each goes through `removeAccount`, as
   * a student's own deletion does. Reviewers and admins are never removed:
   * their addresses come back under `staff`.
   */
  removeStudentAccounts(addresses: string[]): Promise<RemovalReport>;
};

export type RemovalReport = {
  removed: number;
  /** Addresses with no account. */
  notFound: string[];
  /** Reviewers and admins, kept. */
  staff: string[];
  /** Input that is no email address. */
  invalid: string[];
  /** Addresses whose removal failed; nothing of theirs was removed. */
  failed: string[];
};

const frenchDate = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "numeric",
  month: "long",
  year: "numeric",
});

type Db = Sql | TransactionSql;

/** A student account with no profile, left alone since the cutoff. */
const unfinished = (db: Db, cutoff: Date) => db`
  account.role = 'student' and account.display_name is null
  and (account.waitlisted_at is null or account.admitted_at is not null)
  and greatest(account.created_at, account.admitted_at, account.last_active_at)
    <= ${cutoff}
`;

/**
 * A student account whose parent has not confirmed, its profile given by
 * the cutoff. A corrected parent address does not restart the count: the
 * sign-up has 30 days in all.
 */
const unconfirmed = (db: Db, cutoff: Date) => db`
  account.role = 'student' and account.display_name is not null
  and account.parent_email is not null
  and account.parent_confirmed_at is null
  and account.consented_at <= ${cutoff}
`;

/** A student account idle since one instant and warned by another. */
const idleAndWarned = (db: Db, idleSince: Date, warnedBy: Date) => db`
  account.role = 'student' and account.last_active_at <= ${idleSince}
  and account.inactivity_warned_at <= ${warnedBy}
`;

export function createJobs({
  sql,
  clock,
  email,
  baseUrl,
}: Pick<AppDeps, "sql" | "clock" | "email" | "baseUrl">): Jobs {
  /** Removes tutor messages past their 90 days, and what hangs on them. */
  const purgeConversations = async (now: Date) => {
    const cutoff = new Date(now.getTime() - CONVERSATION_DAYS * DAY_MS);
    // The reports and the distress flags go with their messages.
    const messages = await sql`
      delete from tutor_message where created_at <= ${cutoff}
    `;
    // What the model wrote, whole, for every call: replies, and the checks.
    const outputs = await sql`
      delete from model_output where created_at <= ${cutoff}
    `;
    // Only a conversation old enough to have lost every message: one being
    // started at this instant has none yet. A reply being written to a
    // conversation removed here is refused by the tutor, not lost in an
    // exception: see `askTutor`.
    const conversations = await sql`
      delete from tutor_conversation conversation
      where conversation.started_at <= ${cutoff}
        and not exists (
          select 1 from tutor_message message
          where message.conversation_id = conversation.id
        )
    `;
    return {
      messagesRemoved: messages.count,
      outputsRemoved: outputs.count,
      conversationsRemoved: conversations.count,
    };
  };

  /** Removes what sign-in leaves behind once it can no longer be used. */
  const purgeSignIn = async (now: Date) => {
    const links = await sql`
      delete from sign_in_link
      where expires_at <= ${new Date(now.getTime() - EXPIRED_LINK_DAYS * DAY_MS)}
    `;
    const sessions = await sql`delete from session where expires_at <= ${now}`;
    return { linksRemoved: links.count, sessionsRemoved: sessions.count };
  };

  /**
   * Deletes each account that still matches the rule once its row is
   * locked: whatever made it a candidate may have changed since it was
   * listed. One account at a time, each in its own transaction, so that a
   * failure on one leaves the others.
   */
  const deleteEach = async (
    candidates: { id: string }[],
    still: (tx: TransactionSql) => PendingQuery<Row[]>,
  ) => {
    let deleted = 0;
    let failed = 0;
    for (const candidate of candidates) {
      try {
        const removed = await sql.begin(async (tx) => {
          const [account] = await tx<{ id: string; email: string }[]>`
            select account.id, account.email from account
            where account.id = ${candidate.id} and ${still(tx)}
            for update of account
          `;
          if (!account) return null;
          await removeAccount(tx, account);
          return account;
        });
        if (!removed) continue;
        deleted += 1;
        // After the commit: see `forgetAddress`.
        await forgetAddress(sql, removed.email);
      } catch {
        failed += 1;
      }
    }
    return { deleted, failed };
  };

  /** Deletes the student accounts whose sign-up was never finished. */
  const deleteStuck = async (now: Date) => {
    const cutoff = new Date(now.getTime() - SIGN_UP_DAYS * DAY_MS);
    const noProfile = await sql<{ id: string }[]>`
      select account.id from account where ${unfinished(sql, cutoff)}
    `;
    const first = await deleteEach(noProfile, (tx) => unfinished(tx, cutoff));
    const waiting = await sql<{ id: string; birth_year: number; birth_month: number }[]>`
      select account.id, account.birth_year, account.birth_month
      from account where ${unconfirmed(sql, cutoff)}
    `;
    const second = await deleteEach(
      // A student who has turned 15 since consents alone: the account is open.
      waiting.filter((account) => !consentsAlone(account.birth_year, account.birth_month, now)),
      (tx) => unconfirmed(tx, cutoff),
    );
    return {
      stuckDeleted: first.deleted + second.deleted,
      failed: first.failed + second.failed,
    };
  };

  /**
   * Forgets the parent's address of each account that waited for a parent
   * and whose student has turned 15 since: the account is open, the consent
   * never came, and the address was kept only as the record of a consent.
   * Its links go with it. Conditional on the row as it stands.
   */
  const clearLapsedParents = async (now: Date) => {
    const waiting = await sql<{ id: string; birth_year: number; birth_month: number }[]>`
      select id, birth_year, birth_month from account
      where role = 'student' and parent_email is not null and parent_confirmed_at is null
        and birth_year is not null
    `;
    let cleared = 0;
    for (const account of waiting) {
      if (!consentsAlone(account.birth_year, account.birth_month, now)) continue;
      const done = await sql.begin(async (tx) => {
        const [row] = await tx`
          update account set parent_email = null
          where id = ${account.id} and parent_email is not null
            and parent_confirmed_at is null
          returning id
        `;
        if (!row) return false;
        await tx`delete from parental_consent_link where account_id = ${account.id}`;
        return true;
      });
      if (done) cleared += 1;
    }
    return cleared;
  };

  /** Deletes the idle accounts that were warned long enough ago. */
  const deleteIdle = async (now: Date) => {
    const idleSince = new Date(now.getTime() - IDLE_LIMIT_DAYS * DAY_MS);
    const warnedBy = new Date(now.getTime() - WARNING_DAYS * DAY_MS);
    const idle = await sql<{ id: string }[]>`
      select account.id from account
      where ${idleAndWarned(sql, idleSince, warnedBy)}
    `;
    // A sign-in at this instant keeps the account.
    return deleteEach(idle, (tx) => idleAndWarned(tx, idleSince, warnedBy));
  };

  /** Warns the accounts that reach 12 months of inactivity in 30 days or less. */
  const warnIdle = async (now: Date) => {
    const idleSince = new Date(
      now.getTime() - (IDLE_LIMIT_DAYS - WARNING_DAYS) * DAY_MS,
    );
    const due = await sql<{ id: string; email: string; last_active_at: Date }[]>`
      select id, email, last_active_at from account
      where role = 'student' and last_active_at <= ${idleSince}
        and inactivity_warned_at is null
    `;
    let warned = 0;
    let failed = 0;
    for (const account of due) {
      // Never sooner than 30 days from this warning, however late it is.
      const deletion = new Date(
        Math.max(
          account.last_active_at.getTime() + IDLE_LIMIT_DAYS * DAY_MS,
          now.getTime() + WARNING_DAYS * DAY_MS,
        ),
      );
      // The email goes first and is recorded after: a send that fails
      // leaves no trace, the account is not deleted, and the next run
      // tries again.
      try {
        await email.send({
          to: account.email,
          subject: `Ton compte Assistant Terminale sera supprimé dans ${WARNING_DAYS} jours`,
          text: `Bonjour,\n\nTu ne t'es pas connecté à l'Assistant Terminale depuis bientôt un an. Sans connexion de ta part, ton compte et toutes tes données seront supprimés à partir du ${frenchDate.format(deletion)}.\n\nPour garder ton compte, connecte-toi avant cette date :\n${baseUrl}/sign-in\n\nSi tu ne veux plus utiliser l'application, tu n'as rien à faire.\n`,
        });
      } catch {
        failed += 1;
        continue;
      }
      // Conditional: a sign-in during the send leaves the account
      // unwarned, and it is not counted.
      const [recorded] = await sql<{ id: string }[]>`
        update account set inactivity_warned_at = ${now}
        where id = ${account.id} and inactivity_warned_at is null
          and last_active_at <= ${idleSince}
        returning id
      `;
      if (recorded) warned += 1;
    }
    return { warned, warningsFailed: failed };
  };

  return {
    async removeStudentAccounts(addresses) {
      const report: RemovalReport = {
        removed: 0,
        notFound: [],
        staff: [],
        invalid: [],
        failed: [],
      };
      for (const given of addresses) {
        const email = normaliseEmail(given);
        if (!email) {
          report.invalid.push(given);
          continue;
        }
        let outcome: "not-found" | "staff" | "removed";
        try {
          outcome = await sql.begin(async (tx) => {
            const [account] = await tx<{ id: string; email: string; role: string }[]>`
              select id, email, role from account where email = ${email} for update
            `;
            if (!account) return "not-found" as const;
            if (account.role !== "student") return "staff" as const;
            await removeAccount(tx, account);
            return "removed" as const;
          });
        } catch (error) {
          // Rolled back: nothing of this account was removed.
          logFailure("removing an account", error);
          report.failed.push(email);
          continue;
        }
        if (outcome === "not-found") report.notFound.push(email);
        else if (outcome === "staff") report.staff.push(email);
        else {
          report.removed += 1;
          // After the commit: see `forgetAddress`. A failure here leaves
          // only expired links, which the retention job removes.
          await forgetAddress(sql, email).catch((error) =>
            logFailure("forgetting an address", error),
          );
        }
      }
      return report;
    },

    async runRetention() {
      // One run at a time: a session-level advisory lock, on a connection
      // of its own. A second run started meanwhile does nothing.
      const lock = await sql.reserve();
      try {
        const [held] = await lock<{ locked: boolean }[]>`
          select pg_try_advisory_lock(${RETENTION_LOCK}) as locked
        `;
        if (!held?.locked) return { ran: false };
        try {
          const now = clock.now();
          const purged = await purgeConversations(now);
          const signIn = await purgeSignIn(now);
          const sendLimitsRemoved = await purgeSendLimits(sql, now);
          const parentAddressesCleared = await clearLapsedParents(now);
          const stuck = await deleteStuck(now);
          const idle = await deleteIdle(now);
          const warnings = await warnIdle(now);
          const counts: RetentionCounts = {
            ...warnings,
            deleted: idle.deleted,
            stuckDeleted: stuck.stuckDeleted,
            failed: stuck.failed + idle.failed,
            ...purged,
            ...signIn,
            sendLimitsRemoved,
            parentAddressesCleared,
          };
          // For the admin's dashboard: when the job last ran, and what it did.
          await recordRetentionRun(sql, now, counts);
          return { ran: true, ...counts };
        } finally {
          await lock`select pg_advisory_unlock(${RETENTION_LOCK})`;
        }
      } finally {
        lock.release();
      }
    },
  };
}
