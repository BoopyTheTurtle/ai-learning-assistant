import type { Sql, TransactionSql } from "postgres";
import type { Clock } from "./ports.ts";

// What the rest of the server needs to know of the weekly checkpoint:
// whether a student has one open. The tutor, the chains, and the practice
// operations ask before they give any help or show any solution. Kept apart
// from `checkpoint.ts`, which imports those modules.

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

/**
 * Closes a checkpoint and writes its score: the right answers over the
 * questions not dropped. Conditional: false when it was closed already.
 */
export async function closeCheckpoint(
  tx: TransactionSql,
  checkpointId: string,
  at: Date,
): Promise<boolean> {
  const [closed] = await tx<{ id: string }[]>`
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
    returning id
  `;
  return closed !== undefined;
}

/**
 * Server-internal. The checkpoint the student has open now, or null. One
 * past its time limit is closed here, as of the limit: so it ends at the
 * next read, whichever operation makes it, and cannot hold the tutor off
 * for longer.
 */
export async function openCheckpointOf(
  sql: Sql,
  clock: Clock,
  accountId: string,
): Promise<OpenCheckpoint | null> {
  const [open] = await sql<OpenCheckpoint[]>`
    select id, week::text as week, started_at, deadline_at from checkpoint
    where account_id = ${accountId} and closed_at is null
    order by started_at desc, seq desc limit 1
  `;
  if (!open) return null;
  if (open.deadline_at.getTime() > clock.now().getTime()) return open;
  await sql.begin(async (tx) => {
    // Locked against an answer or a finish going through at this instant.
    const [still] = await tx`
      select 1 from checkpoint where id = ${open.id} and closed_at is null
      for update
    `;
    if (!still) return;
    await dropWithdrawn(tx, open.id);
    await closeCheckpoint(tx, open.id, open.deadline_at);
  });
  return null;
}
