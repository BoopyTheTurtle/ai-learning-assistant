import { activeStudent } from "./accounts.ts";
import type { App, AppDeps, ItemType, PulledItem } from "./app.ts";
import { servedVersions, withdrawItemById } from "./content.ts";
import { lockedItems } from "./learner.ts";
import { parisDay, parisMidnight } from "./paris.ts";
import { isUuid, versionsFollowed } from "./programme.ts";
import { staffFor } from "./roles.ts";

type FlagOperations = Pick<App, "flagItem" | "itemFlags" | "flagQueue" | "flagStats">;

const MIN_REASON = 3;
const MAX_REASON = 500;

/**
 * Flags from distinct students that pull the item: on the version being
 * served, and since a reviewer last put the item back in circulation.
 */
export const FLAGS_TO_PULL = 3;

/** Items a student may flag in one day, Paris time. */
export const FLAGS_PER_DAY = 10;

/** What the withdrawal of an item pulled by its flags says. */
export const PULLED_REASON =
  "Retiré automatiquement après trois signalements d'élèves sur cette version.";

const lengthOf = (text: string) => [...text].length;

/**
 * A reason as it is stored, or null when it will not do. A line break or a
 * tab becomes a space. The other control characters go, and so do the
 * characters that change the direction of text (marks, embeddings,
 * overrides, isolates): a reviewer reads the reason as plain text, and it
 * must not be able to disguise what it says. Then it is trimmed and must
 * hold 3 to 500 characters.
 */
export function flagReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value
    .replace(/[\t\n\r]+/g, " ")
    .replace(/[\p{Cc}؜‎‏‪-‮⁦-⁩]/gu, "")
    .trim();
  return lengthOf(clean) >= MIN_REASON && lengthOf(clean) <= MAX_REASON ? clean : null;
}

export function flagOperations({ sql, clock }: AppDeps): FlagOperations {
  return {
    async flagItem(sessionToken, itemId, reason) {
      const student = await activeStudent(sql, clock, sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (typeof itemId !== "string" || !isUuid(itemId)) {
        return { ok: false, reason: "not-found" };
      }
      const why = flagReason(reason);
      if (why === null) return { ok: false, reason: "invalid-reason" };
      const now = clock.now();
      // Through the gate, like every step of an attempt: an item that is
      // withdrawn, in a closed pool, locked, or of a programme the student no
      // longer follows is not acted on.
      const followed = (await versionsFollowed(sql, student.profile, now)).map(
        (version) => version.id,
      );
      const [served] = await servedVersions(sql, { itemId, versions: followed });
      if (!served) return { ok: false, reason: "not-found" };
      if ((await lockedItems(sql, student.id, followed, [itemId])).has(itemId)) {
        return { ok: false, reason: "not-found" };
      }

      return sql.begin(async (tx) => {
        // One flag at a time on an item: of two third flags sent at once,
        // the second finds the item already pulled.
        const [item] = await tx<
          { withdrawn_at: Date | null; reinstated_flag_seq: string | null }[]
        >`
          select withdrawn_at, reinstated_flag_seq::text from content_item
          where id = ${itemId} for update
        `;
        if (!item || item.withdrawn_at !== null) {
          return { ok: false, reason: "not-found" } as const;
        }
        // The version the student was last served: the one they speak of.
        // Of two servings at the same instant, the newer version.
        const [seen] = await tx<{ item_version_id: string }[]>`
          select serving.item_version_id from (
            select item_version_id, started_at from attempt
            where account_id = ${student.id} and item_id = ${itemId}
            union all
            select item_version_id, started_at from chain_attempt
            where account_id = ${student.id} and item_id = ${itemId}
          ) serving
          join content_item_version version on version.id = serving.item_version_id
          order by serving.started_at desc, version.version desc limit 1
        `;
        if (!seen) return { ok: false, reason: "not-found" } as const;
        // A student reports what they come across, not the whole catalogue.
        const [today] = await tx<{ count: number }[]>`
          select count(*)::int as count from item_flag
          where account_id = ${student.id}
            and created_at >= ${parisMidnight(parisDay(now))}
        `;
        if (today!.count >= FLAGS_PER_DAY) {
          return { ok: false, reason: "too-many-flags" } as const;
        }
        const [flag] = await tx<{ id: string }[]>`
          insert into item_flag (item_id, item_version_id, account_id, reason, created_at)
          values (${itemId}, ${seen.item_version_id}, ${student.id}, ${why}, ${now})
          on conflict (account_id, item_version_id) do nothing
          returning id
        `;
        if (!flag) return { ok: false, reason: "already-flagged" } as const;
        // Only flags on the version students receive now count against it,
        // and only those sent since a reviewer last put the item back: a
        // reinstated version needs three fresh flags. What was sent before
        // is told by the flags' sequence numbers, not their instants: a flag
        // may carry the instant of the reinstatement.
        const [current] = await tx<{ id: string; flags: number }[]>`
          select version.id, (
            select count(*)::int from item_flag
            where item_version_id = version.id
              and seq > ${item.reinstated_flag_seq ?? "0"}::bigint
          ) as flags
          from content_item_version version
          where version.item_id = ${itemId} and version.status = 'approved'
          order by version.version desc limit 1
        `;
        if (
          current &&
          current.id === seen.item_version_id &&
          current.flags >= FLAGS_TO_PULL
        ) {
          await withdrawItemById(tx, {
            itemId,
            reason: PULLED_REASON,
            actor: null,
            at: now,
          });
        }
        return { ok: true } as const;
      });
    },

    async itemFlags(sessionToken, itemId) {
      const reviewer = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      if (typeof itemId !== "string" || !isUuid(itemId)) {
        return { ok: false, reason: "not-found" };
      }
      const [item] = await sql`select 1 from content_item where id = ${itemId}`;
      if (!item) return { ok: false, reason: "not-found" };
      // The reason and the date only: who flagged is not the reviewer's concern.
      const rows = await sql<{ version: number; reason: string; created_at: Date }[]>`
        select version.version, flag.reason, flag.created_at
        from item_flag flag
        join content_item_version version on version.id = flag.item_version_id
        where flag.item_id = ${itemId}
        order by version.version desc, flag.created_at, flag.seq
      `;
      const versions = [...new Set(rows.map((row) => row.version))].map((version) => {
        const flags = rows
          .filter((row) => row.version === version)
          .map((row) => ({ reason: row.reason, at: row.created_at }));
        return { version, count: flags.length, flags };
      });
      return { ok: true, versions };
    },

    async flagQueue(sessionToken) {
      const reviewer = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      // Pulled by the system: a withdrawal without an actor. The oldest first.
      const rows = await sql<
        {
          id: string;
          ref: string;
          type: ItemType;
          withdrawn_at: Date;
          programme_id: string;
          title: string;
          version_id: string;
          version: number;
        }[]
      >`
        select item.id, item.ref, item.type, item.withdrawn_at,
          programme.id as programme_id, programme.title,
          served.id as version_id, served.version
        from content_item item
        join programme_version programme on programme.id = item.programme_version_id
        join lateral (
          select id, version from content_item_version
          where item_id = item.id and status = 'approved'
          order by version desc limit 1
        ) served on true
        where item.withdrawn_at is not null and item.withdrawn_by_email is null
          and item.withdrawn_reason = ${PULLED_REASON}
        order by item.withdrawn_at, item.ref
      `;
      if (rows.length === 0) return { ok: true, items: [] };
      // The flags of every pulled item in one read.
      const flags = await sql<{ item_version_id: string; reason: string; created_at: Date }[]>`
        select item_version_id, reason, created_at from item_flag
        where item_version_id in ${sql(rows.map((row) => row.version_id))}
        order by created_at, seq
      `;
      return {
        ok: true,
        items: rows.map(
          (row): PulledItem => ({
            itemId: row.id,
            ref: row.ref,
            type: row.type,
            programmeId: row.programme_id,
            programmeTitle: row.title,
            version: row.version,
            pulledAt: row.withdrawn_at,
            flags: flags
              .filter((flag) => flag.item_version_id === row.version_id)
              .map((flag) => ({ reason: flag.reason, at: flag.created_at })),
          }),
        ),
      };
    },

    async flagStats(sessionToken, options) {
      const reviewer = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      const since: unknown = options?.since;
      if (
        since !== undefined &&
        !(since instanceof Date && !Number.isNaN(since.getTime()))
      ) {
        return { ok: false, reason: "invalid-since" };
      }
      const from = since ?? null;
      // Served: an item with a graded answer or a completed chain in the
      // period. Flagged: one of those with a flag sent in the period.
      const [row] = await sql<{ served: number; flagged: number }[]>`
        with served as (
          select distinct item_id from learning_event
          where ${from}::timestamptz is null or created_at >= ${from}
        )
        select
          (select count(*)::int from served) as served,
          (
            select count(distinct flag.item_id)::int from item_flag flag
            join served on served.item_id = flag.item_id
            where ${from}::timestamptz is null or flag.created_at >= ${from}
          ) as flagged
      `;
      const served = row?.served ?? 0;
      const flagged = row?.flagged ?? 0;
      return {
        ok: true,
        itemsServed: served,
        itemsFlagged: flagged,
        share: served === 0 ? null : flagged / served,
      };
    },
  };
}
