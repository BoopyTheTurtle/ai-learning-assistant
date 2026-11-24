import { activeStudent } from "./accounts.ts";
import type { App, AppDeps } from "./app.ts";
import { servedVersions, withdrawItemById } from "./content.ts";
import { lockedItems } from "./learner.ts";
import { isUuid, versionsFollowed } from "./programme.ts";
import { staffFor } from "./roles.ts";

type FlagOperations = Pick<App, "flagItem" | "itemFlags" | "flagStats">;

const MIN_REASON = 3;
const MAX_REASON = 500;

/**
 * Flags from distinct students on the version being served that pull the
 * item. After a reviewer puts the same version back, it takes as many again.
 */
export const FLAGS_TO_PULL = 3;

/** What the withdrawal of an item pulled by its flags says. */
export const PULLED_REASON =
  "Retiré automatiquement après trois signalements d'élèves sur cette version.";

const lengthOf = (text: string) => [...text].length;

export function flagOperations({ sql, clock }: AppDeps): FlagOperations {
  return {
    async flagItem(sessionToken, itemId, reason) {
      const student = await activeStudent(sql, clock, sessionToken);
      if (typeof student === "string") return { ok: false, reason: student };
      if (typeof itemId !== "string" || !isUuid(itemId)) {
        return { ok: false, reason: "not-found" };
      }
      const why =
        typeof reason === "string" && !reason.includes("\u0000") ? reason.trim() : null;
      if (why === null || lengthOf(why) < MIN_REASON || lengthOf(why) > MAX_REASON) {
        return { ok: false, reason: "invalid-reason" };
      }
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
        const [item] = await tx<{ withdrawn_at: Date | null }[]>`
          select withdrawn_at from content_item where id = ${itemId} for update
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
        const [flag] = await tx<{ id: string }[]>`
          insert into item_flag (item_id, item_version_id, account_id, reason, created_at)
          values (${itemId}, ${seen.item_version_id}, ${student.id}, ${why}, ${now})
          on conflict (account_id, item_version_id) do nothing
          returning id
        `;
        if (!flag) return { ok: false, reason: "already-flagged" } as const;
        // Only flags on the version students receive now count against it.
        const [current] = await tx<{ id: string; flags: number }[]>`
          select version.id, (
            select count(*)::int from item_flag
            where item_version_id = version.id
          ) as flags
          from content_item_version version
          where version.item_id = ${itemId} and version.status = 'approved'
          order by version.version desc limit 1
        `;
        if (
          current &&
          current.id === seen.item_version_id &&
          current.flags % FLAGS_TO_PULL === 0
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
        order by version.version desc, flag.created_at, flag.id
      `;
      const versions = [...new Set(rows.map((row) => row.version))].map((version) => {
        const flags = rows
          .filter((row) => row.version === version)
          .map((row) => ({ reason: row.reason, at: row.created_at }));
        return { version, count: flags.length, flags };
      });
      return { ok: true, versions };
    },

    async flagStats(sessionToken) {
      const reviewer = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      const [row] = await sql<{ served: number; flagged: number }[]>`
        select
          (
            select count(*)::int from (
              select item_id from attempt
              union
              select item_id from chain_attempt
            ) serving
          ) as served,
          (select count(distinct item_id)::int from item_flag) as flagged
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
