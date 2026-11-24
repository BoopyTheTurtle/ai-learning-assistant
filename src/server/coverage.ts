import type { App, AppDeps, CoverageCategory, CoverageReport, ItemType } from "./app.ts";
import { servedVersions } from "./content.ts";
import { chapterTree, programmeNodes } from "./item-checks.ts";
import { isUuid } from "./programme.ts";
import { staffFor } from "./roles.ts";

type CoverageOperations = Pick<App, "coverageReport">;

/**
 * The content targets per chapter, from the Phase 1 spec: what a chapter
 * needs before its subject can open.
 */
export const COVERAGE_TARGETS: Record<
  CoverageReport["depth"],
  Record<CoverageCategory, number>
> = {
  full: { "review-questions": 30, chains: 4, "exam-tasks": 3, summaries: 1 },
  light: { "review-questions": 20, chains: 0, "exam-tasks": 0, summaries: 1 },
};

/** The subjects of wave 4: a programme map and review decks only. */
const LIGHT_SUBJECTS: ReadonlySet<string> = new Set([
  "histoire-geographie",
  "enseignement-scientifique",
  "emc",
  "lva",
  "maths-expertes",
  "maths-complementaires",
]);

/** The target each type of item counts towards. */
const CATEGORY_OF: Record<ItemType, CoverageCategory> = {
  recall: "review-questions",
  "short-answer": "review-questions",
  qcm: "review-questions",
  chain: "chains",
  "exam-task": "exam-tasks",
  summary: "summaries",
};

const CATEGORIES = Object.keys(COVERAGE_TARGETS.full) as CoverageCategory[];

export function coverageOperations({ sql, clock }: AppDeps): CoverageOperations {
  return {
    async coverageReport(sessionToken, programmeId) {
      const reviewer = await staffFor({ sql, clock }, sessionToken, "reviewer");
      if (typeof reviewer === "string") return { ok: false, reason: reviewer };
      if (typeof programmeId !== "string" || !isUuid(programmeId)) {
        return { ok: false, reason: "not-found" };
      }
      const [programme] = await sql<
        { id: string; key: string; title: string; subject: string }[]
      >`
        select id, key, title, subject from programme_version
        where id = ${programmeId}
      `;
      if (!programme) return { ok: false, reason: "not-found" };

      const tree = chapterTree(await programmeNodes(sql, programmeId));
      // What students can be served: approved, in circulation, pool open.
      const served = await servedVersions(sql, { versions: [programmeId] });
      const tags =
        served.length === 0
          ? []
          : await sql<{ item_id: string; node_id: string }[]>`
              select item_id, node_id from content_item_node
              where item_id in ${sql(served.map((row) => row.item_id))}
            `;

      const depth = LIGHT_SUBJECTS.has(programme.subject) ? "light" : "full";
      const targets = COVERAGE_TARGETS[depth];
      const counts = new Map(
        tree.chapters.map((chapter) => [
          chapter.id,
          { "review-questions": 0, chains: 0, "exam-tasks": 0, summaries: 0 },
        ]),
      );
      let outsideChapters = 0;
      for (const row of served) {
        const chapters = new Set(
          tags
            .filter((tag) => tag.item_id === row.item_id)
            .map((tag) => tree.chapterOf(tag.node_id))
            .filter((chapter): chapter is string => chapter !== null),
        );
        if (chapters.size === 0) outsideChapters += 1;
        for (const chapter of chapters) counts.get(chapter)![CATEGORY_OF[row.type]] += 1;
      }

      const chapters = tree.chapters.map((chapter) => {
        const mine = counts.get(chapter.id)!;
        const missing = Object.fromEntries(
          CATEGORIES.map((category) => [
            category,
            Math.max(targets[category] - mine[category], 0),
          ]),
        ) as Record<CoverageCategory, number>;
        return {
          code: chapter.code,
          wording: chapter.wording,
          counts: mine,
          missing,
          complete: CATEGORIES.every((category) => missing[category] === 0),
        };
      });
      return {
        ok: true,
        report: {
          programme,
          depth,
          targets,
          chapters,
          outsideChapters,
          gatePasses: chapters.length > 0 && chapters.every((chapter) => chapter.complete),
        },
      };
    },
  };
}
