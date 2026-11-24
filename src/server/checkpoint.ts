import type { TransactionSql } from "postgres";
import { activeStudent, type Student } from "./accounts.ts";
import type {
  AnswerCheckpointResult,
  App,
  AppDeps,
  CheckpointScore,
  ItemBody,
  StartCheckpointResult,
} from "./app.ts";
import {
  closeCheckpoint,
  dropWithdrawn,
  openCheckpointOf,
  type OpenCheckpoint,
} from "./checkpoint-gate.ts";
import { practiceItemOf, servedVersions, type ServedRow } from "./content.ts";
import { recordError } from "./errors.ts";
import { lockedItems } from "./learner.ts";
import { answerInputOf, gradeAnswer, solutionOf } from "./practice.ts";
import { isUuid, versionsFollowed } from "./programme.ts";
import { reschedule } from "./review-schedule.ts";
import { staffFor } from "./roles.ts";
import { parisWeek } from "./usage.ts";

// The weekly checkpoint: the honest measure. A short test on what the
// student has studied, with the tutor, the hints, and every correction off
// until it is over. `checkpoint-gate.ts` holds what the other modules ask.

type CheckpointOperations = Pick<
  App,
  | "checkpoints"
  | "startCheckpoint"
  | "checkpoint"
  | "answerCheckpointItem"
  | "finishCheckpoint"
  | "checkpointResult"
  | "checkpointGains"
>;

/** How many questions a checkpoint asks, when that many can be asked. */
export const CHECKPOINT_QUESTIONS = 10;

/** How long a checkpoint stays open. */
export const CHECKPOINT_MINUTES = 45;

/**
 * The types asked: those the server grades by itself. A recall item is
 * graded by the student after seeing the answer, which a checkpoint shows
 * only at the end.
 */
const CHECKPOINT_TYPES = ["qcm", "short-answer"];

const oneDecimal = (value: number) => Math.round(value * 10) / 10;

/** A score from 0 to 100, to one decimal; null when nothing was counted. */
export function checkpointPercent(correct: number, total: number): number | null {
  return total > 0 ? oneDecimal((100 * correct) / total) : null;
}

/**
 * The checkpoint gain: the latest score minus the first, in percentage
 * points, to one decimal. The scores come oldest first. Null before two
 * checkpoints: one score is not a gain.
 */
export function checkpointGain(percents: number[]): number | null {
  if (percents.length < 2) return null;
  return oneDecimal(percents.at(-1)! - percents[0]!);
}

type ScoreRow = {
  id: string;
  week: string;
  started_at: Date;
  closed_at: Date;
  correct_count: number;
  item_count: number;
};

const scoreOf = (row: ScoreRow): CheckpointScore => ({
  id: row.id,
  week: row.week,
  startedAt: row.started_at,
  closedAt: row.closed_at,
  correct: row.correct_count,
  total: row.item_count,
  percent: checkpointPercent(row.correct_count, row.item_count),
});

/** A question joined to the version it was drawn on. */
type QuestionRow = ServedRow & {
  question_id: string;
  position: number;
  given: { text?: string; index?: number } | null;
  correct: boolean | null;
  answered_at: Date | null;
  dropped: boolean;
};

export function checkpointOperations({
  sql,
  clock,
  mathsChecker,
}: AppDeps): CheckpointOperations {
  const studentFor = (sessionToken: string | undefined) =>
    activeStudent(sql, clock, sessionToken);

  const followedBy = async (student: Student) =>
    (await versionsFollowed(sql, student.profile, clock.now())).map(
      (version) => version.id,
    );

  /**
   * The questions a checkpoint started now would ask, in order. Through the
   * gate: approved, in circulation, pool open, of a programme the student
   * follows. Only the questions tagged to a node the student has a graded
   * answer on. Each belongs to the first such node by code; the nodes are
   * drawn from in turn, and within a node the questions never answered come
   * first, then those answered longest ago.
   */
  const draw = async (student: Student): Promise<ServedRow[]> => {
    const followed = await followedBy(student);
    const served = (await servedVersions(sql, { versions: followed })).filter((row) =>
      CHECKPOINT_TYPES.includes(row.type),
    );
    if (served.length === 0) return [];
    const tags = await sql<{ item_id: string; code: string }[]>`
      select tag.item_id, node.code
      from content_item_node tag
      join node on node.id = tag.node_id
      where tag.item_id in ${sql(served.map((row) => row.item_id))}
        and tag.node_id in (
          select studied.node_id
          from learning_event event
          join content_item_node studied on studied.item_id = event.item_id
          where event.account_id = ${student.id}
        )
      order by node.code
    `;
    if (tags.length === 0) return [];
    const nodeOf = new Map<string, string>();
    for (const tag of tags) {
      if (!nodeOf.has(tag.item_id)) nodeOf.set(tag.item_id, tag.code);
    }
    const waiting = await lockedItems(sql, student.id, followed, [...nodeOf.keys()]);
    // The student's last answer to each question, by the order of writing.
    const answered = await sql<{ item_id: string; last: string }[]>`
      select item_id, max(seq)::text as last from learning_event
      where account_id = ${student.id} and item_id in ${sql([...nodeOf.keys()])}
      group by item_id
    `;
    const lastAnswer = new Map(answered.map((row) => [row.item_id, BigInt(row.last)]));
    const groups = new Map<string, ServedRow[]>();
    // `served` comes sorted by ref, and the sort below is stable.
    for (const row of served) {
      const code = nodeOf.get(row.item_id);
      if (code === undefined || waiting.has(row.item_id)) continue;
      groups.set(code, [...(groups.get(code) ?? []), row]);
    }
    const queues = [...groups.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, rows]) =>
        rows.sort((a, b) => {
          const [left, right] = [lastAnswer.get(a.item_id), lastAnswer.get(b.item_id)];
          if (left === undefined || right === undefined) {
            return left === right ? 0 : left === undefined ? -1 : 1;
          }
          return left < right ? -1 : left > right ? 1 : 0;
        }),
      );
    const drawn: ServedRow[] = [];
    while (drawn.length < CHECKPOINT_QUESTIONS && queues.some((queue) => queue.length > 0)) {
      for (const queue of queues) {
        const next = queue.shift();
        if (next && drawn.length < CHECKPOINT_QUESTIONS) drawn.push(next);
      }
    }
    return drawn;
  };

  /** The questions of a checkpoint, in order, dropped ones included. */
  const questionsOf = (checkpointId: string) => sql<QuestionRow[]>`
    select question.id as question_id, question.position,
      question.answer as given, question.correct, question.answered_at,
      question.dropped, version.*, item.id as item_id, item.ref, item.type
    from checkpoint_item question
    join content_item_version version on version.id = question.item_version_id
    join content_item item on item.id = question.item_id
    where question.checkpoint_id = ${checkpointId}
    order by question.position
  `;

  /** How many questions are still to answer. */
  const remainingIn = async (tx: TransactionSql, checkpointId: string) => {
    const [row] = await tx<{ count: number }[]>`
      select count(*)::int as count from checkpoint_item
      where checkpoint_id = ${checkpointId} and answered_at is null and not dropped
    `;
    return row!.count;
  };

  /**
   * The open checkpoint under a row lock, or null when it is closed or past
   * its limit: an answer, a finish, and the close at the limit then go one
   * at a time.
   */
  const locked = async (tx: TransactionSql, open: OpenCheckpoint, now: Date) => {
    const [row] = await tx<{ deadline_at: Date }[]>`
      select deadline_at from checkpoint
      where id = ${open.id} and closed_at is null
      for update
    `;
    return row && row.deadline_at.getTime() > now.getTime() ? row : null;
  };

  /**
   * Leaves a question out for good, then closes the checkpoint when it was
   * the last one waiting.
   */
  const drop = async (open: OpenCheckpoint, questionId: string) => {
    const now = clock.now();
    await sql.begin(async (tx) => {
      if (!(await locked(tx, open, now))) return;
      await tx`
        update checkpoint_item set dropped = true
        where id = ${questionId} and answered_at is null
      `;
      if ((await remainingIn(tx, open.id)) === 0) await closeCheckpoint(tx, open.id, now);
    });
  };

  return {
    async checkpoints(sessionToken) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const open = await openCheckpointOf(sql, clock, student.id);
      const rows = await sql<ScoreRow[]>`
        select id, week::text as week, started_at, closed_at, correct_count,
          item_count
        from checkpoint
        where account_id = ${student.id} and closed_at is not null
        order by started_at, seq
      `;
      const results = rows.map(scoreOf);
      const week = parisWeek(clock.now());
      const status = open
        ? "open"
        : results.some((result) => result.week === week)
          ? "done"
          : (await draw(student)).length > 0
            ? "available"
            : "nothing-studied";
      return {
        ok: true,
        overview: {
          week,
          status,
          results,
          gain: checkpointGain(
            results.flatMap((result) => (result.percent === null ? [] : [result.percent])),
          ),
        },
      };
    },

    async startCheckpoint(sessionToken) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const open = await openCheckpointOf(sql, clock, student.id);
      if (open) return { ok: true, checkpointId: open.id, resumed: true };
      const now = clock.now();
      const week = parisWeek(now);
      const [taken] = await sql`
        select 1 from checkpoint where account_id = ${student.id} and week = ${week}
      `;
      if (taken) return { ok: false, reason: "already-taken" };
      const drawn = await draw(student);
      if (drawn.length === 0) return { ok: false, reason: "nothing-studied" };
      const deadline = new Date(now.getTime() + CHECKPOINT_MINUTES * 60_000);
      return sql.begin(async (tx): Promise<StartCheckpointResult> => {
        // The unique constraint decides between two starts sent at once.
        const [created] = await tx<{ id: string }[]>`
          insert into checkpoint (account_id, week, started_at, deadline_at)
          values (${student.id}, ${week}, ${now}, ${deadline})
          on conflict (account_id, week) do nothing
          returning id
        `;
        if (!created) {
          const [existing] = await tx<{ id: string; closed_at: Date | null }[]>`
            select id, closed_at from checkpoint
            where account_id = ${student.id} and week = ${week}
          `;
          return existing && existing.closed_at === null
            ? { ok: true, checkpointId: existing.id, resumed: true }
            : { ok: false, reason: "already-taken" };
        }
        await tx`
          insert into checkpoint_item ${tx(
            drawn.map((row, position) => ({
              checkpoint_id: created.id,
              position,
              item_id: row.item_id,
              item_version_id: row.id,
            })),
          )}
        `;
        return { ok: true, checkpointId: created.id, resumed: false };
      });
    },

    async checkpoint(sessionToken) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const open = await openCheckpointOf(sql, clock, student.id);
      if (!open) return { ok: false, reason: "no-checkpoint" };
      await dropWithdrawn(sql, open.id);
      const questions = (await questionsOf(open.id)).filter((row) => !row.dropped);
      return {
        ok: true,
        checkpoint: {
          id: open.id,
          week: open.week,
          startedAt: open.started_at,
          deadlineAt: open.deadline_at,
          questions: questions.map((row) => ({
            position: row.position,
            // Only types the server grades are ever drawn.
            answerInput: answerInputOf(row)!,
            item: practiceItemOf(row, student.id),
            answered: row.answered_at !== null,
          })),
        },
      };
    },

    async answerCheckpointItem(sessionToken, position, answer) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const open = await openCheckpointOf(sql, clock, student.id);
      if (!open) return { ok: false, reason: "no-checkpoint" };
      if (typeof position !== "number" || !Number.isInteger(position) || position < 0) {
        return { ok: false, reason: "not-found" };
      }
      const question = (await questionsOf(open.id)).find((row) => row.position === position);
      if (!question || question.dropped) return { ok: false, reason: "not-found" };
      if (question.answered_at !== null) return { ok: false, reason: "already-answered" };
      // Through the gate again, like every step of an attempt: an item that
      // is withdrawn, in a closed pool, or of a programme the student no
      // longer follows is not answered. The version drawn stays the one
      // graded.
      const [served] = await servedVersions(sql, {
        itemId: question.item_id,
        versions: await followedBy(student),
      });
      if (!served) {
        await drop(open, question.question_id);
        return { ok: false, reason: "not-found" };
      }
      const graded = await gradeAnswer(mathsChecker, question, student.id, answer);
      if (typeof graded === "string") return { ok: false, reason: graded };
      const now = clock.now();
      // The question closes and its event is written together or not at all.
      const result = await sql.begin(
        async (tx): Promise<AnswerCheckpointResult | "withdrawn"> => {
          const checkpoint = await locked(tx, open, now);
          if (!checkpoint) return { ok: false, reason: "no-checkpoint" };
          // Held against a withdrawal slipping in before the event.
          const [inCirculation] = await tx`
            select 1 from content_item
            where id = ${question.item_id} and withdrawn_at is null
            for share
          `;
          if (!inCirculation) return "withdrawn";
          // Conditional: of two answers sent at once, one is recorded.
          const [claimed] = await tx<{ id: string }[]>`
            update checkpoint_item
            set answer = ${tx.json(graded.answer)}, correct = ${graded.correct},
              answered_at = ${now}
            where id = ${question.question_id} and answered_at is null
              and not dropped
            returning id
          `;
          if (!claimed) return { ok: false, reason: "already-answered" };
          // The time on a question runs from the answer before it.
          const [previous] = await tx<{ at: Date | null }[]>`
            select max(answered_at) as at from checkpoint_item
            where checkpoint_id = ${open.id} and id <> ${question.question_id}
          `;
          const since = previous?.at ?? open.started_at;
          const duration = Math.min(
            Math.max(now.getTime() - since.getTime(), 0),
            2_147_483_647,
          );
          // No help can have been given: the event is unassisted.
          const [event] = await tx<{ id: string }[]>`
            insert into learning_event (account_id, item_id, item_version_id,
              checkpoint_item_id, kind, correct, confidence, duration_ms,
              self_graded, answer, hint_level, solution_revealed, assisted,
              created_at)
            values (${student.id}, ${question.item_id}, ${question.id},
              ${question.question_id}, 'checkpoint', ${graded.correct}, null,
              ${duration}, false, ${tx.json(graded.answer)}, 0, false, false,
              ${now})
            returning id
          `;
          if (!graded.correct) {
            await recordError(tx, {
              eventId: event!.id,
              accountId: student.id,
              itemType: question.type,
              answerInput: answerInputOf(question)!,
              durationMs: duration,
              at: now,
            });
          }
          await reschedule(tx, {
            accountId: student.id,
            itemId: question.item_id,
            graded: {
              correct: graded.correct,
              confidence: null,
              hintLevel: 0,
              assisted: false,
              solutionRevealed: false,
            },
            at: now,
          });
          await dropWithdrawn(tx, open.id);
          const remaining = await remainingIn(tx, open.id);
          if (remaining === 0) await closeCheckpoint(tx, open.id, now);
          return { ok: true, checkpointId: open.id, remaining, finished: remaining === 0 };
        },
      );
      if (result === "withdrawn") {
        await drop(open, question.question_id);
        return { ok: false, reason: "not-found" };
      }
      return result;
    },

    async finishCheckpoint(sessionToken) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const open = await openCheckpointOf(sql, clock, student.id);
      if (!open) return { ok: false, reason: "no-checkpoint" };
      const now = clock.now();
      const closed = await sql.begin(async (tx) => {
        if (!(await locked(tx, open, now))) return false;
        await dropWithdrawn(tx, open.id);
        return closeCheckpoint(tx, open.id, now);
      });
      return closed
        ? { ok: true, checkpointId: open.id }
        : { ok: false, reason: "no-checkpoint" };
    },

    async checkpointResult(sessionToken, checkpointId) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (typeof checkpointId !== "string" || !isUuid(checkpointId)) {
        return { ok: false, reason: "not-found" };
      }
      // One past its limit is closed before it is looked for.
      await openCheckpointOf(sql, clock, student.id);
      const [row] = await sql<ScoreRow[]>`
        select id, week::text as week, started_at, closed_at, correct_count,
          item_count
        from checkpoint
        where id = ${checkpointId} and account_id = ${student.id}
          and closed_at is not null
      `;
      if (!row) return { ok: false, reason: "not-found" };
      const questions = (await questionsOf(row.id)).filter((question) => !question.dropped);
      return {
        ok: true,
        result: {
          ...scoreOf(row),
          questions: questions.map((question) => {
            const { choices } = question.body as Extract<ItemBody, { choices: unknown }>;
            const given =
              question.given === null
                ? null
                : typeof question.given.text === "string"
                  ? question.given.text
                  : (choices?.[question.given.index ?? -1] ?? null);
            return {
              position: question.position,
              item: practiceItemOf(question, student.id),
              given,
              correct: question.correct,
              solution: solutionOf(question, student.id),
            };
          }),
        },
      };
    },

    async checkpointGains(sessionToken) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      // Every scored checkpoint, by student, oldest first. The address is
      // not read at all.
      const rows = await sql<
        { account_id: string; display_name: string; correct_count: number; item_count: number }[]
      >`
        select checkpoint.account_id, account.display_name,
          checkpoint.correct_count, checkpoint.item_count
        from checkpoint
        join account on account.id = checkpoint.account_id
        where checkpoint.closed_at is not null and checkpoint.item_count > 0
          and account.display_name is not null
        order by checkpoint.account_id, checkpoint.started_at, checkpoint.seq
      `;
      const byStudent = new Map<string, { displayName: string; percents: number[] }>();
      for (const row of rows) {
        const entry = byStudent.get(row.account_id) ?? {
          displayName: row.display_name,
          percents: [],
        };
        entry.percents.push(checkpointPercent(row.correct_count, row.item_count)!);
        byStudent.set(row.account_id, entry);
      }
      const students = [...byStudent.entries()]
        .flatMap(([accountId, { displayName, percents }]) => {
          const gain = checkpointGain(percents);
          return gain === null
            ? []
            : [
                {
                  accountId,
                  displayName,
                  checkpoints: percents.length,
                  firstPercent: percents[0]!,
                  latestPercent: percents.at(-1)!,
                  gain,
                },
              ];
        })
        .sort(
          (a, b) =>
            a.displayName.localeCompare(b.displayName, "fr") ||
            (a.accountId < b.accountId ? -1 : 1),
        );
      return {
        ok: true,
        students,
        cohortMean:
          students.length === 0
            ? null
            : oneDecimal(
                students.reduce((sum, student) => sum + student.gain, 0) / students.length,
              ),
      };
    },
  };
}
