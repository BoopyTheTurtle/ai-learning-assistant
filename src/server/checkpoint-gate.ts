import type { Sql, TransactionSql } from "postgres";
import type { AnswerInput, ItemBody, ItemType } from "./app.ts";
import { recordError } from "./errors.ts";
import type { Clock } from "./ports.ts";
import { reschedule } from "./review-schedule.ts";

// What the rest of the server needs to know of the weekly checkpoint:
// whether a student has one open. Every operation that gives help or shows a
// solution asks before it does. Closing a checkpoint lives here too, because
// one past its time limit is closed by whichever read comes next. Kept apart
// from `checkpoint.ts`, which imports the modules that ask.

export type OpenCheckpoint = {
  id: string;
  /** The Monday of its week, `YYYY-MM-DD`. */
  week: string;
  started_at: Date;
  deadline_at: Date;
};

/**
 * Leaves out the questions still unanswered whose item was withdrawn: they
 * are no longer asked and do not count in the score.
 */
export async function dropWithdrawn(
  sql: Sql | TransactionSql,
  checkpointId: string,
): Promise<void> {
  await sql`
    update checkpoint_item question set dropped = true
    from content_item item
    where question.checkpoint_id = ${checkpointId}
      and question.answered_at is null and not question.dropped
      and item.id = question.item_id and item.withdrawn_at is not null
  `;
}

type AnsweredRow = {
  id: string;
  item_id: string;
  item_version_id: string;
  answer: unknown;
  correct: boolean;
  answered_at: Date;
  type: ItemType;
  body: ItemBody;
};

/**
 * Closes a checkpoint and writes its score: the right answers over the
 * questions not dropped. Conditional: false when it was closed already.
 *
 * Nothing of an answer shows anywhere while the checkpoint is open, so what
 * the answers count for is written here, in the transaction that closes it:
 * one learning event per answer, unassisted and dated when the answer was
 * given, the error entry of each wrong one, and the item's next review.
 */
export async function closeCheckpoint(
  tx: TransactionSql,
  checkpointId: string,
  at: Date,
): Promise<boolean> {
  const [closed] = await tx<{ account_id: string; started_at: Date }[]>`
    update checkpoint set closed_at = ${at},
      correct_count = (
        select count(*)::int from checkpoint_item
        where checkpoint_id = ${checkpointId} and correct
      ),
      item_count = (
        select count(*)::int from checkpoint_item
        where checkpoint_id = ${checkpointId} and not dropped
      )
    where id = ${checkpointId} and closed_at is null
    returning account_id, started_at
  `;
  if (!closed) return false;
  const answers = await tx<AnsweredRow[]>`
    select question.id, question.item_id, question.item_version_id,
      question.answer, question.correct, question.answered_at, item.type,
      version.body
    from checkpoint_item question
    join content_item item on item.id = question.item_id
    join content_item_version version on version.id = question.item_version_id
    where question.checkpoint_id = ${checkpointId}
      and question.answered_at is not null
    order by question.answered_at, question.position
  `;
  // The time on a question runs from the answer before it.
  let since = closed.started_at;
  for (const answer of answers) {
    const duration = Math.min(
      Math.max(answer.answered_at.getTime() - since.getTime(), 0),
      2_147_483_647,
    );
    since = answer.answered_at;
    const [event] = await tx<{ id: string }[]>`
      insert into learning_event (account_id, item_id, item_version_id,
        checkpoint_item_id, kind, correct, confidence, duration_ms,
        self_graded, answer, hint_level, solution_revealed, assisted,
        created_at)
      values (${closed.account_id}, ${answer.item_id}, ${answer.item_version_id},
        ${answer.id}, 'checkpoint', ${answer.correct}, null, ${duration},
        false, ${tx.json(answer.answer as never)}, 0, false, false,
        ${answer.answered_at})
      returning id
    `;
    if (!answer.correct) {
      // Only QCM and short answers are asked.
      const answerInput: AnswerInput =
        answer.type === "qcm"
          ? "choice"
          : (answer.body as Extract<ItemBody, { accept: unknown }>).accept.kind;
      await recordError(tx, {
        eventId: event!.id,
        accountId: closed.account_id,
        itemType: answer.type,
        answerInput,
        durationMs: duration,
        at: answer.answered_at,
      });
    }
    await reschedule(tx, {
      accountId: closed.account_id,
      itemId: answer.item_id,
      graded: {
        correct: answer.correct,
        confidence: null,
        hintLevel: 0,
        assisted: false,
        solutionRevealed: false,
      },
      at: answer.answered_at,
    });
  }
  return true;
}

/**
 * Server-internal. Closes the student's checkpoint when it is past its time
 * limit, as of the limit. Every signed-in read passes through here (see
 * `accountForSession`), so it ends at the next read, whichever operation
 * makes it, and what its answers count for is in place before anything is
 * read.
 */
export async function settleCheckpoint(
  sql: Sql,
  accountId: string,
  now: Date,
): Promise<void> {
  const [expired] = await sql<{ id: string; deadline_at: Date }[]>`
    select id, deadline_at from checkpoint
    where account_id = ${accountId} and closed_at is null
      and deadline_at <= ${now}
    limit 1
  `;
  if (!expired) return;
  await sql.begin(async (tx) => {
    // Locked against an answer or a finish going through at this instant.
    const [still] = await tx`
      select 1 from checkpoint where id = ${expired.id} and closed_at is null
      for update
    `;
    if (!still) return;
    await dropWithdrawn(tx, expired.id);
    await closeCheckpoint(tx, expired.id, expired.deadline_at);
  });
}

/**
 * Server-internal. The checkpoint the student has open now, or null. One
 * past its time limit is closed first.
 */
export async function openCheckpointOf(
  sql: Sql,
  clock: Clock,
  accountId: string,
): Promise<OpenCheckpoint | null> {
  const now = clock.now();
  await settleCheckpoint(sql, accountId, now);
  const [open] = await sql<OpenCheckpoint[]>`
    select id, week::text as week, started_at, deadline_at from checkpoint
    where account_id = ${accountId} and closed_at is null
      and deadline_at > ${now}
    order by started_at desc, seq desc limit 1
  `;
  return open ?? null;
}
