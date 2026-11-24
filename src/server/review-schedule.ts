import type { Sql, TransactionSql } from "postgres";
import type { ItemBody, ItemType } from "./app.ts";
import { ANSWERED_TYPES, servedVersions } from "./content.ts";
import { examsOfSession } from "./exam-spec.ts";
import {
  effectiveDueDate,
  ratingOf,
  schedule,
  type CardState,
  type Graded,
  type Rating,
} from "./scheduler.ts";

// Server-internal. Where review schedules are stored and read. The practice
// module writes one at each graded answer; the learner model and the review
// operations read what is due.
//
// The table keeps what the scheduler proposed. The date a student is held to
// depends on the exam spec, their session, and the review settings of the
// moment, so it is worked out at each read, by `effectiveSchedule` alone:
// nothing else may compare `due_at` to the clock.

/** The days before a written exam in which every item falls due once. */
export const DEFAULT_FINAL_WINDOW_DAYS = 21;

export const MAX_FINAL_WINDOW_DAYS = 120;

export const isFinalWindow = (value: unknown): value is number =>
  Number.isInteger(value) &&
  (value as number) >= 1 &&
  (value as number) <= MAX_FINAL_WINDOW_DAYS;

/** The key of the review settings in the `setting` table. */
export const REVIEW_SETTINGS = "review-settings";

/** The final window an admin has set, or the default. */
export async function finalWindowDays(sql: Sql): Promise<number> {
  const [row] = await sql<{ value: unknown }[]>`
    select value from setting where key = ${REVIEW_SETTINGS}
  `;
  const stored = (row?.value as { finalWindowDays?: unknown } | undefined)
    ?.finalWindowDays;
  return isFinalWindow(stored) ? stored : DEFAULT_FINAL_WINDOW_DAYS;
}

type StoredRow = {
  item_id: string;
  stability: number;
  difficulty: number;
  due_at: Date;
  last_review_at: Date;
  reps: number;
  lapses: number;
  last_rating: Rating;
};

const stateOf = (row: StoredRow): CardState => ({
  stability: row.stability,
  difficulty: row.difficulty,
  dueAt: row.due_at,
  lastReviewAt: row.last_review_at,
  reps: row.reps,
  lapses: row.lapses,
  lastRating: row.last_rating,
});

/**
 * Reschedules an item for a student after a graded answer. Call it in the
 * transaction that records the answer's learning event: every graded answer
 * reschedules, repeats on the same day included.
 */
export async function reschedule(
  tx: TransactionSql,
  input: { accountId: string; itemId: string; graded: Graded; at: Date },
): Promise<void> {
  const [previous] = await tx<StoredRow[]>`
    select item_id, stability, difficulty, due_at, last_review_at, reps,
      lapses, last_rating
    from review_schedule
    where account_id = ${input.accountId} and item_id = ${input.itemId}
    for update
  `;
  const next = schedule(
    previous ? stateOf(previous) : null,
    ratingOf(input.graded),
    input.at,
  );
  await tx`
    insert into review_schedule (account_id, item_id, stability, difficulty,
      due_at, last_review_at, reps, lapses, last_rating)
    values (${input.accountId}, ${input.itemId}, ${next.stability},
      ${next.difficulty}, ${next.dueAt}, ${next.lastReviewAt}, ${next.reps},
      ${next.lapses}, ${next.lastRating})
    on conflict (account_id, item_id) do update
    set stability = excluded.stability,
      difficulty = excluded.difficulty,
      due_at = excluded.due_at,
      last_review_at = excluded.last_review_at,
      reps = excluded.reps,
      lapses = excluded.lapses,
      last_rating = excluded.last_rating
  `;
}

/** Whose schedule is read: the session year names the exams that cap it. */
export type Scheduler = { id: string; sessionYear: number };

/** One item's schedule for a student, as it stands when read. */
export type Scheduled = {
  itemId: string;
  programmeId: string;
  /** The date the student is held to. */
  dueAt: Date;
  /** The date the scheduler proposed. */
  proposedDueAt: Date;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
};

/**
 * A student's schedule with the effective due date of each item, the soonest
 * first; of the given items only, when some are named. The one place where
 * the stored proposal becomes a due date: it applies the exam spec of the
 * student's session for the subject of the item's programme and the final
 * window as they are now.
 */
export async function effectiveSchedule(
  sql: Sql,
  student: Scheduler,
  only?: { itemIds: string[] },
): Promise<Scheduled[]> {
  if (only && only.itemIds.length === 0) return [];
  const rows = await sql<
    (StoredRow & { programme_version_id: string; subject: string })[]
  >`
    select schedule.item_id, schedule.stability, schedule.difficulty,
      schedule.due_at, schedule.last_review_at, schedule.reps,
      schedule.lapses, schedule.last_rating, item.programme_version_id,
      version.subject
    from review_schedule schedule
    join content_item item on item.id = schedule.item_id
    join programme_version version on version.id = item.programme_version_id
    where schedule.account_id = ${student.id}
      ${only ? sql`and schedule.item_id in ${sql(only.itemIds)}` : sql``}
  `;
  if (rows.length === 0) return [];
  const exams = await examsOfSession(sql, student.sessionYear, [
    ...new Set(rows.map((row) => row.subject)),
  ]);
  const window = await finalWindowDays(sql);
  return rows
    .map((row) => ({
      itemId: row.item_id,
      programmeId: row.programme_version_id,
      dueAt: effectiveDueDate({
        proposed: row.due_at,
        reviewedAt: row.last_review_at,
        lastRating: row.last_rating,
        examDay: exams.get(row.subject)?.writtenExamDate ?? null,
        finalWindowDays: window,
        accountId: student.id,
        itemId: row.item_id,
      }),
      proposedDueAt: row.due_at,
      stability: row.stability,
      difficulty: row.difficulty,
      reps: row.reps,
      lapses: row.lapses,
    }))
    .sort(
      (a, b) =>
        a.dueAt.getTime() - b.dueAt.getTime() ||
        (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0),
    );
}

/** Among the given items, those due at `now`, the oldest due first. */
export async function dueAmong(
  sql: Sql,
  student: Scheduler,
  itemIds: string[],
  now: Date,
): Promise<string[]> {
  return (await effectiveSchedule(sql, student, { itemIds }))
    .filter((entry) => entry.dueAt.getTime() <= now.getTime())
    .map((entry) => entry.itemId);
}

/** An item whose review has fallen due, as the gate serves it now. */
export type DueRow = {
  itemId: string;
  type: ItemType;
  /** The title of a worked-example chain. */
  title?: string;
  dueAt: Date;
  /** The nodes it is tagged to in the programme versions looked at. */
  nodes: { id: string; code: string; programmeId: string }[];
};

/**
 * The student's items due at `now` among those the serving gate would give
 * them from the programme versions: approved, in circulation, pool open, and
 * a question answered here or a worked-example chain. Oldest due first.
 * Locks are not looked at.
 */
export async function dueServed(
  sql: Sql,
  student: Scheduler,
  versionIds: string[],
  now: Date,
): Promise<DueRow[]> {
  if (versionIds.length === 0) return [];
  const due = (await effectiveSchedule(sql, student)).filter(
    (entry) =>
      entry.dueAt.getTime() <= now.getTime() &&
      versionIds.includes(entry.programmeId),
  );
  if (due.length === 0) return [];
  // The gate looks at the due items only, not at everything it could serve.
  const itemIds = due.map((entry) => entry.itemId);
  const served = new Map(
    (await servedVersions(sql, { itemIds, versions: versionIds }))
      .filter((row) => ANSWERED_TYPES.includes(row.type) || row.type === "chain")
      .map((row) => [row.item_id, row]),
  );
  const kept = due.filter((entry) => served.has(entry.itemId));
  if (kept.length === 0) return [];
  const tags = await sql<
    { item_id: string; id: string; code: string; programme_version_id: string }[]
  >`
    select tag.item_id, node.id, node.code, node.programme_version_id
    from content_item_node tag
    join node on node.id = tag.node_id
    where tag.item_id in ${sql(kept.map((entry) => entry.itemId))}
      and node.programme_version_id in ${sql(versionIds)}
    order by node.code
  `;
  return kept.map((entry) => ({
    itemId: entry.itemId,
    type: served.get(entry.itemId)!.type,
    ...(served.get(entry.itemId)!.type === "chain"
      ? {
          title: (
            served.get(entry.itemId)!.body as Extract<ItemBody, { stages: unknown }>
          ).title,
        }
      : {}),
    dueAt: entry.dueAt,
    nodes: tags
      .filter((tag) => tag.item_id === entry.itemId)
      .map((tag) => ({
        id: tag.id,
        code: tag.code,
        programmeId: tag.programme_version_id,
      })),
  }));
}
