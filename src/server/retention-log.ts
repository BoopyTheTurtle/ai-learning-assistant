import type { Sql } from "postgres";
import type { RetentionCounts } from "./app.ts";

// The record of the retention job's last run, kept in a `setting` row: the
// job writes it, the admin's dashboard reads it. Counts only, no address.

const LAST_RUN = "retention-last-run";

/** Server-internal, for the job: replaces the record with this run's. */
export async function recordRetentionRun(
  sql: Sql,
  at: Date,
  counts: RetentionCounts,
): Promise<void> {
  const value = { at: at.toISOString(), counts };
  await sql`
    insert into setting (key, value, updated_at)
    values (${LAST_RUN}, ${sql.json(value)}, ${at})
    on conflict (key) do update
    set value = excluded.value, updated_by = null, updated_by_email = null,
      updated_at = excluded.updated_at
  `;
}

/** The job's last run, or null before it first runs. */
export async function lastRetentionRun(
  sql: Sql,
): Promise<{ ranAt: Date; counts: RetentionCounts } | null> {
  const [row] = await sql<{ value: { at: string; counts: RetentionCounts } }[]>`
    select value from setting where key = ${LAST_RUN}
  `;
  return row ? { ranAt: new Date(row.value.at), counts: row.value.counts } : null;
}
