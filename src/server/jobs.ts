import type { Sql } from "postgres";
import { removeAccount } from "./account-data.ts";
import { consentsAlone } from "./accounts.ts";
import type { AppDeps } from "./app.ts";

// The scheduled jobs. They sit behind their own entry point, `createJobs`:
// no page, server action, or route can reach them. `scripts/retention.ts`
// runs them; the tests reach them as `t.jobs`. They read the time from the
// clock they are given, never from the system.

const DAY_MS = 24 * 60 * 60_000;

/** An account idle this long is deleted, once it was warned. Twelve months. */
export const IDLE_LIMIT_DAYS = 365;

/** How long before deletion the warning goes out, at least. */
export const WARNING_DAYS = 30;

/** A tutor message is removed this long after it was written. */
export const CONVERSATION_DAYS = 90;

/**
 * An account that has no profile, or still waits for a parent's
 * confirmation, is deleted after this long.
 */
export const SIGN_UP_DAYS = 30;

/** The advisory lock that keeps two runs from overlapping. */
const RETENTION_LOCK = 7_421_021;

export type RetentionReport =
  | {
      ran: true;
      /** Inactivity warnings sent in this run. */
      warned: number;
      /** Warnings that could not be sent: they are tried again next run. */
      warningsFailed: number;
      /** Accounts deleted for 12 months of inactivity. */
      deleted: number;
      /** Accounts deleted because sign-up was never finished. */
      stuckDeleted: number;
      messagesRemoved: number;
      conversationsRemoved: number;
      outputsRemoved: number;
    }
  /** Another run holds the lock: this one did nothing. */
  | { ran: false };

export type Jobs = {
  /**
   * Applies the retention rules as of now. Safe to run at any interval, to
   * run twice, and to run late.
   *
   * - Tutor messages written 90 days ago or more are removed, with the
   *   reports on them and the log of what the model wrote; a conversation
   *   left empty is removed.
   * - A student account with no profile 30 days after it was created (or
   *   admitted from the waitlist), or still waiting for a parent 30 days
   *   after the last confirmation email, is deleted. An account on the
   *   waitlist waits on the association, and is kept.
   * - A student account idle for 335 days is sent one warning. Idle for 365
   *   days, and warned at least 30 days ago, it is deleted. Any sign-in or
   *   use of a session in between cancels the warning.
   *
   * Reviewers and admins are never warned or deleted here.
   */
  runRetention(): Promise<RetentionReport>;
};

const frenchDate = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "numeric",
  month: "long",
  year: "numeric",
});

export function createJobs({
  sql,
  clock,
  email,
  baseUrl,
}: Pick<AppDeps, "sql" | "clock" | "email" | "baseUrl">): Jobs {
  /** Removes tutor messages past their 90 days, and what hangs on them. */
  const purgeConversations = async (db: Sql, now: Date) => {
    const cutoff = new Date(now.getTime() - CONVERSATION_DAYS * DAY_MS);
    // The reports and the distress flags go with their messages.
    const messages = await db`
      delete from tutor_message where created_at <= ${cutoff}
    `;
    // What the model wrote, whole, for every call: replies, and the checks.
    const outputs = await db`
      delete from model_output where created_at <= ${cutoff}
    `;
    // Only a conversation old enough to have lost every message: one being
    // started at this instant has none yet.
    const conversations = await db`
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

  /** Deletes the student accounts whose sign-up was never finished. */
  const deleteStuck = async (db: Sql, now: Date) => {
    const cutoff = new Date(now.getTime() - SIGN_UP_DAYS * DAY_MS);
    let deleted = 0;
    const unfinished = await db<{ id: string; email: string }[]>`
      select id, email from account
      where role = 'student' and display_name is null
        and (waitlisted_at is null or admitted_at is not null)
        and greatest(created_at, admitted_at) <= ${cutoff}
    `;
    for (const account of unfinished) {
      deleted += await db.begin(async (tx) => {
        // Rechecked under the lock: the profile may have just been given.
        const [still] = await tx`
          select 1 from account
          where id = ${account.id} and role = 'student' and display_name is null
          for update
        `;
        if (!still) return 0;
        await removeAccount(tx, account);
        return 1;
      });
    }
    const unconfirmed = await db<
      { id: string; email: string; birth_year: number; birth_month: number }[]
    >`
      select account.id, account.email, account.birth_year, account.birth_month
      from account
      where account.role = 'student' and account.display_name is not null
        and account.parent_email is not null
        and account.parent_confirmed_at is null
        and greatest(account.consented_at, (
          select max(link.created_at) from parental_consent_link link
          where link.account_id = account.id
        )) <= ${cutoff}
    `;
    for (const account of unconfirmed) {
      // A student who has turned 15 since consents alone: the account is open.
      if (consentsAlone(account.birth_year, account.birth_month, now)) continue;
      deleted += await db.begin(async (tx) => {
        const [still] = await tx`
          select 1 from account
          where id = ${account.id} and role = 'student'
            and parent_confirmed_at is null
          for update
        `;
        if (!still) return 0;
        await removeAccount(tx, account);
        return 1;
      });
    }
    return deleted;
  };

  /** Deletes the idle accounts that were warned long enough ago. */
  const deleteIdle = async (db: Sql, now: Date) => {
    const idleSince = new Date(now.getTime() - IDLE_LIMIT_DAYS * DAY_MS);
    const warnedBy = new Date(now.getTime() - WARNING_DAYS * DAY_MS);
    const idle = await db<{ id: string; email: string }[]>`
      select id, email from account
      where role = 'student' and last_active_at <= ${idleSince}
        and inactivity_warned_at <= ${warnedBy}
    `;
    let deleted = 0;
    for (const account of idle) {
      deleted += await db.begin(async (tx) => {
        // Rechecked under the lock: a sign-in at this instant keeps the
        // account.
        const [still] = await tx`
          select 1 from account
          where id = ${account.id} and role = 'student'
            and last_active_at <= ${idleSince}
            and inactivity_warned_at <= ${warnedBy}
          for update
        `;
        if (!still) return 0;
        await removeAccount(tx, account);
        return 1;
      });
    }
    return deleted;
  };

  /** Warns the accounts that reach 12 months of inactivity in 30 days or less. */
  const warnIdle = async (db: Sql, now: Date) => {
    const idleSince = new Date(
      now.getTime() - (IDLE_LIMIT_DAYS - WARNING_DAYS) * DAY_MS,
    );
    const due = await db<{ id: string; email: string; last_active_at: Date }[]>`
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
      // leaves no trace, and the next run tries again.
      try {
        await email.send({
          to: account.email,
          subject: "Ton compte Assistant Terminale sera supprimé dans 30 jours",
          text: `Bonjour,\n\nTu ne t'es pas connecté à l'Assistant Terminale depuis bientôt un an. Sans connexion de ta part, ton compte et toutes tes données seront supprimés à partir du ${frenchDate.format(deletion)}.\n\nPour garder ton compte, connecte-toi avant cette date :\n${baseUrl}/sign-in\n\nSi tu ne veux plus utiliser l'application, tu n'as rien à faire.\n`,
        });
      } catch {
        failed += 1;
        continue;
      }
      // Conditional: a sign-in during the send leaves the account unwarned.
      await db`
        update account set inactivity_warned_at = ${now}
        where id = ${account.id} and inactivity_warned_at is null
          and last_active_at <= ${idleSince}
      `;
      warned += 1;
    }
    return { warned, warningsFailed: failed };
  };

  return {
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
          const purged = await purgeConversations(sql, now);
          const stuckDeleted = await deleteStuck(sql, now);
          const deleted = await deleteIdle(sql, now);
          const warnings = await warnIdle(sql, now);
          return { ran: true, ...warnings, deleted, stuckDeleted, ...purged };
        } finally {
          await lock`select pg_advisory_unlock(${RETENTION_LOCK})`;
        }
      } finally {
        lock.release();
      }
    },
  };
}
