import type postgres from "postgres";
import type { Sql } from "postgres";
import { activeStudent, type Student } from "./accounts.ts";
import type {
  AnswerInput,
  App,
  AppDeps,
  AttemptView,
  Confidence,
  ErrorType,
  ItemBody,
  LearningEvent,
  Solution,
} from "./app.ts";
import {
  choiceIndexFor,
  nodesUnder,
  practiceItemOf,
  servedVersions,
  shuffledChoices,
  type ServedRow,
} from "./content.ts";
import { recordError } from "./errors.ts";
import { lockedItems, lockedNodes } from "./learner.ts";
import { openCheckpointOf } from "./checkpoint-gate.ts";
import type { Clock, MathsChecker } from "./ports.ts";
import { dueAmong, reschedule } from "./review-schedule.ts";
import { isNodeCode, isRecord, isUuid, versionsFollowed } from "./programme.ts";

type PracticeOperations = Pick<
  App,
  | "practiceNodes"
  | "startAttempt"
  | "startNextAttempt"
  | "stateConfidence"
  | "submitAnswer"
  | "attempt"
  | "myLearningEvents"
>;

/** Longer than any short answer; the maths checker itself stops at 200. */
const MAX_ANSWER = 500;

export type { Student };

type ShortAnswerBody = Extract<ItemBody, { accept: unknown }>;

/** How the item is answered, or null for a type not answered here. */
export function answerInputOf(row: ServedRow): AnswerInput | null {
  switch (row.type) {
    case "recall":
      return "self-grade";
    case "qcm":
      return "choice";
    case "short-answer":
      return (row.body as ShortAnswerBody).accept.kind;
    default:
      return null;
  }
}

const isConfidence = (value: unknown): value is Confidence =>
  value === 1 || value === 2 || value === 3 || value === 4;

/** An attempt joined to the version it was opened on. */
export type AttemptRow = ServedRow & {
  attempt_id: string;
  started_at: Date;
  confidence: Confidence | null;
  answered_at: Date | null;
  /** The verdict of the attempt's learning event; null until graded. */
  graded_correct: boolean | null;
  /** The attempt's learning event; null until graded. */
  event_id: string | null;
  /** That event's sequence number, as text. */
  event_seq: string | null;
  /** The entry of the error log, for an incorrect answer. */
  error_type: ErrorType | null;
  error_chosen: boolean | null;
  /** True once the student has flagged the version of the attempt. */
  flagged: boolean;
};

/**
 * What stating confidence reveals: the answer of a recall item, which the
 * student then judges themselves. Nothing for the other types.
 */
const revealedBy = (attempt: AttemptRow): string | null =>
  attempt.type === "recall" && attempt.confidence !== null
    ? (attempt.body as { answer: string }).answer
    : null;

/**
 * A typed text as it is compared: one Unicode form (NFC); typographic and
 * modifier apostrophes and the backtick read as the straight apostrophe;
 * trailing spaces and one trailing full stop dropped; inner spaces
 * collapsed; case ignored.
 *
 * Accents are kept: in French they change the word. Ligatures are left
 * alone too: "coeur" does not match "cœur". An item that takes both
 * spellings lists both among its accepted answers.
 */
const normalised = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[\u2019\u02BC`]/g, "'")
    .trim()
    .replace(/\s*\.$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();

type QcmBody = Extract<ItemBody, { choices: unknown }>;

/** A verdict on one answer, with the answer as the event keeps it. */
export type Graded = { correct: boolean; selfGraded: boolean; answer: postgres.JSONValue };

/**
 * Server-internal. Grades an answer against the version that was served, or
 * says why no verdict can be given. The one place an answer is graded: an
 * attempt and a checkpoint question both go through it.
 */
export async function gradeAnswer(
  mathsChecker: MathsChecker,
  attempt: ServedRow,
  accountId: string,
  answer: unknown,
): Promise<Graded | "invalid-answer" | "unparseable-answer" | "checker-unavailable"> {
  if (!isRecord(answer)) return "invalid-answer";
  if (attempt.type === "recall") {
    // The student has seen the answer and says whether they knew it.
    const { knewIt } = answer;
    if (typeof knewIt !== "boolean") return "invalid-answer";
    return { correct: knewIt, selfGraded: true, answer: { knewIt } };
  }
  if (attempt.type === "short-answer") {
    const { text } = answer;
    if (
      typeof text !== "string" ||
      text.trim() === "" ||
      text.length > MAX_ANSWER ||
      text.includes("\u0000")
    ) {
      return "invalid-answer";
    }
    const { accept } = attempt.body as ShortAnswerBody;
    if (accept.kind === "text") {
      const given = normalised(text);
      return {
        correct: accept.answers.some((accepted) => normalised(accepted) === given),
        selfGraded: false,
        answer: { text },
      };
    }
    const outcome = await mathsChecker.check(text, accept.expected);
    if (outcome === "unparseable") return "unparseable-answer";
    // No verdict is never a wrong answer.
    if (outcome !== "equivalent" && outcome !== "different") {
      return "checker-unavailable";
    }
    return { correct: outcome === "equivalent", selfGraded: false, answer: { text } };
  }
  const qcm = attempt.body as QcmBody;
  const { key } = answer;
  if (typeof key !== "string") return "invalid-answer";
  // The version row's id seeded the keys this student was served.
  const index = choiceIndexFor(attempt.id, accountId, qcm.choices.length, key);
  if (index === null) return "invalid-answer";
  return { correct: index === qcm.correct, selfGraded: false, answer: { key, index } };
}

/** The correct answer of the version served, for display after grading. */
export function solutionOf(attempt: ServedRow, accountId: string): Solution {
  const { explanation } = attempt.body as { explanation?: string };
  const explained = explanation === undefined ? {} : { explanation };
  if (attempt.type !== "qcm") {
    return { answer: (attempt.body as { answer: string }).answer, ...explained };
  }
  const qcm = attempt.body as QcmBody;
  const choice = shuffledChoices(attempt.id, accountId, qcm.choices).find(
    (entry) =>
      choiceIndexFor(attempt.id, accountId, qcm.choices.length, entry.key) ===
      qcm.correct,
  )!;
  return { choice, ...explained };
}

/**
 * Server-internal. Opens and reads attempts for a student the caller has
 * already identified and an item the serving gate has already let through.
 * The practice operations and the Today session both go through it.
 */
export function attemptStore(sql: Sql, clock: Clock) {
  /** An attempt joined to the version it was opened on and to its verdict. */
  const attemptQuery = sql`
    select attempt.id as attempt_id, attempt.started_at, attempt.confidence,
      attempt.answered_at, event.correct as graded_correct,
      event.id as event_id, event.seq::text as event_seq,
      error.type as error_type,
      error.chosen as error_chosen,
      exists (
        select 1 from item_flag flag
        where flag.account_id = attempt.account_id
          and flag.item_version_id = attempt.item_version_id
      ) as flagged,
      version.*,
      item.id as item_id, item.ref, item.type
    from attempt
    join content_item_version version on version.id = attempt.item_version_id
    join content_item item on item.id = attempt.item_id
    left join learning_event event on event.attempt_id = attempt.id
    left join error_entry error on error.event_id = event.id
  `;

  /**
   * The student's open attempt on an item the gate has just let through: the
   * one they already have, as it stands, or a new one. One open attempt per
   * student and item, so that reopening an item never lets a stated
   * confidence, and a revealed answer, be taken back.
   */
  const open = async (student: Student, row: ServedRow, input: AnswerInput) => {
    for (let tries = 0; ; tries += 1) {
      // The partial unique index decides between two starts sent at once.
      const [created] = await sql<{ id: string }[]>`
        insert into attempt (account_id, item_id, item_version_id, started_at)
        values (${student.id}, ${row.item_id}, ${row.id}, ${clock.now()})
        on conflict (account_id, item_id) where answered_at is null do nothing
        returning id
      `;
      if (created) {
        return {
          ok: true,
          attemptId: created.id,
          answerInput: input,
          item: practiceItemOf(row, student.id),
        } as const;
      }
      const [existing] = await sql<AttemptRow[]>`
        ${attemptQuery}
        where attempt.account_id = ${student.id}
          and attempt.item_id = ${row.item_id} and attempt.answered_at is null
      `;
      // It may be on an earlier approved version: the one that was served.
      if (existing) {
        // Until a confidence is stated nothing was answered, and the time
        // away is not answering time: the clock starts again. Whatever
        // help the tutor gave on the attempt meanwhile stays on it. Once a
        // confidence is stated the clock keeps running.
        if (existing.confidence === null) {
          await sql`
            update attempt set started_at = ${clock.now()}
            where id = ${existing.attempt_id} and confidence is null
              and answered_at is null
          `;
        }
        return {
          ok: true,
          attemptId: existing.attempt_id,
          answerInput: answerInputOf(existing)!,
          item: practiceItemOf(existing, student.id),
        } as const;
      }
      // Answered in between: the next insert goes through.
      if (tries >= 3) throw new Error("Could not open an attempt");
    }
  };

  /** One of the student's own attempts with the version it was opened on. */
  const attemptOf = async (
    student: Student,
    attemptId: unknown,
  ): Promise<AttemptRow | null> => {
    if (typeof attemptId !== "string" || !isUuid(attemptId)) return null;
    const [row] = await sql<AttemptRow[]>`
      ${attemptQuery}
      where attempt.id = ${attemptId} and attempt.account_id = ${student.id}
    `;
    return row ?? null;
  };

  return { open, attemptOf };
}

/** An attempt as its student sees it, as far as it has gone. */
export function attemptViewOf(attempt: AttemptRow, accountId: string): AttemptView {
  return {
    id: attempt.attempt_id,
    // Only answerable items are ever opened.
    answerInput: answerInputOf(attempt)!,
    item: practiceItemOf(attempt, accountId),
    confidence: attempt.confidence,
    revealed: revealedBy(attempt),
    flagged: attempt.flagged,
    // The solution leaves the server only with a verdict.
    result:
      attempt.graded_correct === null
        ? null
        : {
            correct: attempt.graded_correct,
            solution: solutionOf(attempt, accountId),
            eventId: attempt.event_id!,
            error:
              attempt.error_type === null
                ? null
                : { type: attempt.error_type, chosen: attempt.error_chosen === true },
          },
  };
}

export function practiceOperations({
  sql,
  clock,
  mathsChecker,
}: AppDeps): PracticeOperations {
  const studentFor = (sessionToken: string | undefined) =>
    activeStudent(sql, clock, sessionToken);

  /** The ids of the programme versions the student follows. */
  const followedBy = async (student: Student) =>
    (await versionsFollowed(sql, student.profile, clock.now())).map(
      (version) => version.id,
    );

  const { open, attemptOf } = attemptStore(sql, clock);

  /**
   * The student's own attempt, provided its item is still one the gate
   * serves them: a withdrawn item, a closed pool, or a programme they no
   * longer follow stops an attempt wherever it stands, and so does a lock
   * that has come down on every node the item is tagged to. A newer approved
   * version does not: the attempt stays on the version that was served.
   */
  const liveAttempt = async (
    student: Student,
    attemptId: unknown,
  ): Promise<AttemptRow | null> => {
    const attempt = await attemptOf(student, attemptId);
    if (!attempt) return null;
    const followed = await followedBy(student);
    const served = await servedVersions(sql, {
      itemId: attempt.item_id,
      versions: followed,
    });
    if (served.length === 0) return null;
    const locked = await lockedItems(sql, student.id, followed, [attempt.item_id]);
    return locked.has(attempt.item_id) ? null : attempt;
  };

  return {
    async practiceNodes(sessionToken) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const items = (
        await servedVersions(sql, { versions: await followedBy(student) })
      )
        .filter((row) => answerInputOf(row) !== null)
        .map((row) => row.item_id);
      if (items.length === 0) return { ok: true, codes: [] };
      // The nodes the items are tagged to, and every node above them.
      const rows = await sql<{ code: string }[]>`
        with recursive up as (
          select node.id, node.parent_id, node.code
          from content_item_node tag
          join node on node.id = tag.node_id
          where tag.item_id in ${sql(items)}
          union
          select parent.id, parent.parent_id, parent.code
          from node parent join up on up.parent_id = parent.id
        )
        select distinct code from up order by code
      `;
      return { ok: true, codes: rows.map((row) => row.code) };
    },

    async startAttempt(sessionToken, itemId) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (typeof itemId !== "string" || !isUuid(itemId)) {
        return { ok: false, reason: "not-found" };
      }
      const followed = await followedBy(student);
      const [row] = await servedVersions(sql, { itemId, versions: followed });
      if (!row) return { ok: false, reason: "not-found" };
      const input = answerInputOf(row);
      if (!input) return { ok: false, reason: "not-answerable" };
      if ((await lockedItems(sql, student.id, followed, [itemId])).has(itemId)) {
        return { ok: false, reason: "locked" };
      }
      return open(student, row, input);
    },

    async startNextAttempt(sessionToken, nodeCode, options) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (!isNodeCode(nodeCode)) return { ok: false, reason: "unknown-node" };
      const followed = await followedBy(student);
      if (followed.length === 0) return { ok: false, reason: "unknown-node" };
      const roots = await sql<{ id: string }[]>`
        select id from node
        where programme_version_id in ${sql(followed)} and code = ${nodeCode}
      `;
      if (roots.length === 0) return { ok: false, reason: "unknown-node" };
      // A node opens once its prerequisites are solid.
      const locked = await lockedNodes(
        sql,
        student.id,
        followed,
        roots.map((row) => row.id),
      );
      if (roots.every((row) => locked.get(row.id))) {
        return { ok: false, reason: "locked" };
      }
      const under = await nodesUnder(sql, roots.map((row) => row.id));
      const answerable = (await servedVersions(sql, { under })).filter(
        (row) => answerInputOf(row) !== null,
      );
      if (answerable.length === 0) {
        return { ok: false, reason: "nothing-to-practise" };
      }
      // Questions that sit only on locked nodes beneath this one wait.
      const waiting = await lockedItems(
        sql,
        student.id,
        followed,
        answerable.map((row) => row.item_id),
      );
      const rows = answerable.filter((row) => !waiting.has(row.item_id));
      if (rows.length === 0) return { ok: false, reason: "locked" };
      // A review that has fallen due comes before anything else, the
      // oldest due first.
      const [due] = await dueAmong(
        sql,
        { id: student.id, sessionYear: student.profile.sessionYear },
        rows.map((row) => row.item_id),
        clock.now(),
      );
      const dueRow = rows.find((row) => row.item_id === due);
      if (dueRow) return open(student, dueRow, answerInputOf(dueRow)!);
      // The student's last answer to each item since midnight in Paris.
      // They come oldest first, by (instant, sequence number): two answers
      // may carry the same instant.
      const answered = await sql<{ item_id: string }[]>`
        select item_id from (
          select distinct on (item_id) item_id, created_at, seq
          from learning_event
          where account_id = ${student.id}
            and item_id in ${sql(rows.map((row) => row.item_id))}
            and created_at >= date_trunc(
              'day', ${clock.now()}::timestamptz at time zone 'Europe/Paris'
            ) at time zone 'Europe/Paris'
          order by item_id, created_at desc, seq desc
        ) last
        order by created_at, seq
      `;
      const lastAnswer = new Map(answered.map((row, index) => [row.item_id, index]));
      let next = rows.find((row) => !lastAnswer.has(row.item_id));
      if (!next) {
        if (options?.again !== true) {
          return { ok: false, reason: "all-answered-today" };
        }
        // Starting again: the question answered longest ago comes first.
        const age = (row: ServedRow) => lastAnswer.get(row.item_id)!;
        next = rows.reduce((oldest, row) => (age(row) < age(oldest) ? row : oldest));
      }
      return open(student, next, answerInputOf(next)!);
    },

    async stateConfidence(sessionToken, attemptId, confidence) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (typeof attemptId !== "string" || !isUuid(attemptId)) {
        return { ok: false, reason: "not-found" };
      }
      // A recall answer is not revealed while a checkpoint is open.
      if (await openCheckpointOf(sql, clock, student.id)) {
        return { ok: false, reason: "checkpoint-open" };
      }
      // Checked before anything is recorded or revealed.
      if (!(await liveAttempt(student, attemptId))) {
        return { ok: false, reason: "not-found" };
      }
      if (!isConfidence(confidence)) {
        return { ok: false, reason: "invalid-confidence" };
      }
      // Conditional, so that of two statements at once only one is recorded.
      const [stated] = await sql<{ id: string }[]>`
        update attempt
        set confidence = ${confidence}, confidence_at = ${clock.now()}
        where id = ${attemptId} and account_id = ${student.id}
          and confidence is null
        returning id
      `;
      const attempt = await attemptOf(student, attemptId);
      if (!attempt) return { ok: false, reason: "not-found" };
      if (!stated) return { ok: false, reason: "already-stated" };
      return { ok: true, revealed: revealedBy(attempt) };
    },

    async submitAnswer(sessionToken, attemptId, answer) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      // Grading gives the correction: none is given while a checkpoint is open.
      if (await openCheckpointOf(sql, clock, student.id)) {
        return { ok: false, reason: "checkpoint-open" };
      }
      const attempt = await liveAttempt(student, attemptId);
      if (!attempt) return { ok: false, reason: "not-found" };
      if (attempt.confidence === null) {
        return { ok: false, reason: "confidence-required" };
      }
      if (attempt.answered_at !== null) {
        return { ok: false, reason: "already-answered" };
      }
      const graded = await gradeAnswer(mathsChecker, attempt, student.id, answer);
      if (typeof graded === "string") return { ok: false, reason: graded };
      const now = clock.now();
      // An int column: an attempt left open for weeks is capped, not refused.
      const duration = Math.min(
        Math.max(now.getTime() - attempt.started_at.getTime(), 0),
        2_147_483_647,
      );
      // The attempt closes and its event is written together or not at all.
      // The update is conditional: of two answers sent at once, one closes
      // the attempt and the other finds it closed.
      const closed = await sql.begin(async (tx) => {
        // Held against a withdrawal slipping in between the check above and
        // the event: a reviewer's withdrawal waits for this transaction.
        const [inCirculation] = await tx`
          select 1 from content_item
          where id = ${attempt.item_id} and withdrawn_at is null
          for share
        `;
        if (!inCirculation) return "withdrawn" as const;
        // What the tutor gave on this attempt is read as the attempt closes:
        // help given a moment before the answer is not missed, and none can
        // be given after.
        const [first] = await tx<
          { hint_level: number; solution_revealed_at: Date | null }[]
        >`
          update attempt set answered_at = ${now}
          where id = ${attempt.attempt_id} and answered_at is null
          returning hint_level, solution_revealed_at
        `;
        if (!first) return "answered" as const;
        const help = {
          hintLevel: first.hint_level,
          solutionRevealed: first.solution_revealed_at !== null,
          assisted: first.hint_level >= 1,
        };
        const [event] = await tx<{ id: string }[]>`
          insert into learning_event (account_id, item_id, item_version_id,
            attempt_id, kind, correct, confidence, duration_ms, self_graded,
            answer, hint_level, solution_revealed, assisted, created_at)
          values (${student.id}, ${attempt.item_id}, ${attempt.id},
            ${attempt.attempt_id}, 'answer', ${graded.correct},
            ${attempt.confidence}, ${duration}, ${graded.selfGraded},
            ${tx.json(graded.answer)}, ${help.hintLevel},
            ${help.solutionRevealed}, ${help.assisted}, ${now})
          returning id
        `;
        // Each wrong answer gets its entry in the error log, with the event.
        if (!graded.correct) {
          await recordError(tx, {
            eventId: event!.id,
            accountId: student.id,
            itemType: attempt.type,
            answerInput: answerInputOf(attempt)!,
            durationMs: duration,
            at: now,
          });
        }
        // The answer also sets when the item is next reviewed.
        await reschedule(tx, {
          accountId: student.id,
          itemId: attempt.item_id,
          graded: {
            correct: graded.correct,
            confidence: attempt.confidence!,
            ...help,
          },
          at: now,
        });
        return "closed" as const;
      });
      if (closed === "withdrawn") return { ok: false, reason: "not-found" };
      if (closed === "answered") return { ok: false, reason: "already-answered" };
      return {
        ok: true,
        correct: graded.correct,
        solution: solutionOf(attempt, student.id),
      };
    },

    async attempt(sessionToken, attemptId) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      // An attempt shows a revealed answer or a correction: none during a checkpoint.
      if (await openCheckpointOf(sql, clock, student.id)) {
        return { ok: false, reason: "checkpoint-open" };
      }
      const attempt = await liveAttempt(student, attemptId);
      if (!attempt) return { ok: false, reason: "not-found" };
      return { ok: true, attempt: attemptViewOf(attempt, student.id) };
    },

    async myLearningEvents(sessionToken) {
      const student = await studentFor(sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      const rows = await sql<
        {
          item_id: string;
          version: number;
          kind: "answer" | "chain" | "checkpoint";
          correct: boolean;
          confidence: Confidence | null;
          hint_level: number;
          solution_revealed: boolean;
          answer: { wrongProposals?: number };
          duration_ms: number;
          self_graded: boolean;
          assisted: boolean;
          created_at: Date;
        }[]
      >`
        select event.item_id, version.version, event.kind, event.correct,
          event.confidence, event.hint_level, event.solution_revealed, event.answer,
          event.duration_ms, event.self_graded, event.assisted, event.created_at
        from learning_event event
        join content_item_version version on version.id = event.item_version_id
        where event.account_id = ${student.id}
        order by event.created_at desc, event.seq desc
      `;
      return {
        ok: true,
        events: rows.map(
          (row): LearningEvent => ({
            itemId: row.item_id,
            version: row.version,
            kind: row.kind,
            correct: row.correct,
            confidence: row.confidence,
            hintLevel: row.hint_level,
            solutionRevealed: row.solution_revealed,
            wrongProposals:
              row.kind === "chain" ? (row.answer.wrongProposals ?? 0) : null,
            durationMs: row.duration_ms,
            selfGraded: row.self_graded,
            assisted: row.assisted,
            at: row.created_at,
          }),
        ),
      };
    },
  };
}
