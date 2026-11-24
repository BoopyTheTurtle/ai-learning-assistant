import { accountForSession } from "./accounts.ts";
import type { Account, App, AppDeps, Profile, StudentRefusal } from "./app.ts";
import { lockedItems } from "./learner.ts";
import { daysBetween, parisDay } from "./paris.ts";
import { versionsFollowed } from "./programme.ts";
import {
  dueServed,
  effectiveSchedule,
  finalWindowDays,
  isFinalWindow,
  REVIEW_SETTINGS,
} from "./review-schedule.ts";
import { staffFor } from "./roles.ts";

type ReviewOperations = Pick<
  App,
  "dueItems" | "mySchedule" | "reviewSettings" | "setReviewSettings"
>;

export function reviewOperations({ sql, clock }: AppDeps): ReviewOperations {
  /** The active student behind the session, or why there is none. */
  const studentFor = async (
    sessionToken: string | undefined,
  ): Promise<(Account & { profile: Profile }) | StudentRefusal["reason"]> => {
    const account = await accountForSession(sql, clock, sessionToken);
    if (!account) return "not-signed-in";
    if (account.status !== "active" || !account.profile) return "not-active";
    return account as Account & { profile: Profile };
  };

  return {
    async reviewSettings(sessionToken) {
      const staff = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof staff === "string") return { ok: false, reason: staff };
      return { ok: true, finalWindowDays: await finalWindowDays(sql) };
    },

    async setReviewSettings(sessionToken, change) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const days: unknown = (change as { finalWindowDays?: unknown } | null)
        ?.finalWindowDays;
      if (!isFinalWindow(days)) return { ok: false, reason: "invalid-window" };
      await sql`
        insert into setting (key, value, updated_by, updated_by_email, updated_at)
        values (${REVIEW_SETTINGS}, ${sql.json({ finalWindowDays: days })},
          ${admin.id}, ${admin.email}, ${clock.now()})
        on conflict (key) do update
        set value = excluded.value, updated_by = excluded.updated_by,
          updated_by_email = excluded.updated_by_email,
          updated_at = excluded.updated_at
      `;
      return { ok: true };
    },

    async dueItems(sessionToken) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const now = clock.now();
      const followed = (await versionsFollowed(sql, student.profile, now)).map(
        (version) => version.id,
      );
      const due = await dueServed(
        sql,
        { id: student.id, sessionYear: student.profile.sessionYear },
        followed,
        now,
      );
      // What the student could not start is not asked of them.
      const locked = await lockedItems(
        sql,
        student.id,
        followed,
        due.map((row) => row.itemId),
      );
      const today = parisDay(now);
      return {
        ok: true,
        items: due
          .filter((row) => !locked.has(row.itemId))
          .map((row) => ({
            itemId: row.itemId,
            type: row.type,
            programmeId: row.nodes[0]!.programmeId,
            nodes: row.nodes.map((node) => node.code),
            ...(row.title === undefined ? {} : { title: row.title }),
            dueAt: row.dueAt,
            overdueDays: daysBetween(parisDay(row.dueAt), today),
          })),
      };
    },

    async mySchedule(sessionToken) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      // The caller's own rows only: the account comes from the session.
      const entries = await effectiveSchedule(sql, {
        id: student.id,
        sessionYear: student.profile.sessionYear,
      });
      return {
        ok: true,
        items: entries.map((entry) => ({
          itemId: entry.itemId,
          dueAt: entry.dueAt,
          proposedDueAt: entry.proposedDueAt,
          stability: entry.stability,
          difficulty: entry.difficulty,
          reps: entry.reps,
          lapses: entry.lapses,
        })),
      };
    },
  };
}
