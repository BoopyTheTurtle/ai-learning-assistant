import type { Sql, TransactionSql } from "postgres";
import { hashOf } from "./tokens.ts";

// How many emails of one kind may go out in a window of time. The windows
// are fixed: the instant floored to a multiple of the window's length since
// the epoch, so a 24-hour window is a day in UTC.

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** How long the count of a window is kept after it began. */
export const SEND_LIMIT_KEEP_DAYS = 2;

/**
 * Counts one send against the key's current window, unless the window is
 * full: false then, and nothing is counted. One statement, so that of two
 * requests made at once only one can be the last allowed. The key is
 * hashed, with the window's length: no address is stored, and two windows of
 * different lengths never share a row.
 */
export async function allowSend(
  sql: Sql | TransactionSql,
  now: Date,
  key: string,
  windowMs: number,
  max: number,
): Promise<boolean> {
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const rows = await sql`
    insert into send_limit (key, window_start, count)
    values (${hashOf(`${key}|${windowMs}`)}, ${windowStart}, 1)
    on conflict (key, window_start) do update
    set count = send_limit.count + 1
    where send_limit.count < ${max}
    returning count
  `;
  return rows.length > 0;
}

/**
 * Server-internal, for the retention job: removes the counts of windows
 * that began more than 2 days ago. The longest window is a day.
 */
export async function purgeSendLimits(sql: Sql, now: Date): Promise<number> {
  const removed = await sql`
    delete from send_limit
    where window_start < ${new Date(now.getTime() - SEND_LIMIT_KEEP_DAYS * DAY_MS)}
  `;
  return removed.count;
}
