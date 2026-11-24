import type { Sql } from "postgres";
import type { Student } from "./accounts.ts";
import type { ItemBody, PracticeBody } from "./app.ts";
import { practiceItemOf, servedVersions, type ServedRow } from "./content.ts";
import { lockedItems } from "./learner.ts";
import type { Clock } from "./ports.ts";
import { attemptStore } from "./practice.ts";
import { isUuid } from "./programme.ts";

// The exercise a tutor conversation is about, read for the tutor: one of the
// student's own attempts or chain attempts, through the serving gate.

type ChainBody = Extract<ItemBody, { stages: unknown }>;

export type Exercise = {
  kind: "attempt" | "chain";
  /** The attempt or the chain attempt. */
  id: string;
  itemId: string;
  /** The nodes the item is tagged to. */
  nodeIds: string[];
  /** True when one of those nodes is a demonstration of the programme. */
  proof: boolean;
  /** The question as the student sees it: never an answer. */
  statement: string;
};

export type ExerciseRef = { attemptId: unknown } | { chainAttemptId: unknown };

type ChainRow = ServedRow & { chain_attempt_id: string; stage: number };

/** The statement of an attempt's item, with the choices of a QCM. */
function statementOf(body: PracticeBody): string {
  if (!("prompt" in body)) return "";
  if (!("choices" in body)) return body.prompt;
  return [body.prompt, ...body.choices.map((choice) => `- ${choice.text}`)].join("\n");
}

/**
 * The student's own exercise, provided the gate still serves its item to
 * them, as for every step of an attempt. Null otherwise: the caller says
 * "not found" either way.
 */
export async function exerciseOf(
  deps: { sql: Sql; clock: Clock },
  student: Student,
  followed: string[],
  ref: ExerciseRef,
): Promise<Exercise | null> {
  const { sql, clock } = deps;
  let found: Pick<Exercise, "kind" | "id" | "itemId" | "statement"> | null = null;

  if ("attemptId" in ref) {
    const attempt = await attemptStore(sql, clock).attemptOf(student, ref.attemptId);
    if (attempt) {
      found = {
        kind: "attempt",
        id: attempt.attempt_id,
        itemId: attempt.item_id,
        statement: statementOf(practiceItemOf(attempt, student.id).body),
      };
    }
  } else if (typeof ref.chainAttemptId === "string" && isUuid(ref.chainAttemptId)) {
    const [chain] = await sql<ChainRow[]>`
      select chain.id as chain_attempt_id, chain.stage, version.*,
        item.id as item_id, item.ref, item.type
      from chain_attempt chain
      join content_item_version version on version.id = chain.item_version_id
      join content_item item on item.id = chain.item_id
      where chain.id = ${ref.chainAttemptId} and chain.account_id = ${student.id}
    `;
    if (chain) {
      const body = chain.body as ChainBody;
      found = {
        kind: "chain",
        id: chain.chain_attempt_id,
        itemId: chain.item_id,
        // The stage in hand: its statement is on the student's screen.
        statement: `${body.title}\n${body.stages[chain.stage]?.statement ?? ""}`,
      };
    }
  }
  if (!found) return null;

  const served = await servedVersions(sql, { itemId: found.itemId, versions: followed });
  if (served.length === 0) return null;
  if ((await lockedItems(sql, student.id, followed, [found.itemId])).has(found.itemId)) {
    return null;
  }
  const tags = await sql<{ id: string; type: string }[]>`
    select node.id, node.type
    from content_item_node tag join node on node.id = tag.node_id
    where tag.item_id = ${found.itemId}
    order by node.code
  `;
  return {
    ...found,
    nodeIds: tags.map((tag) => tag.id),
    proof: tags.some((tag) => tag.type === "demonstration"),
  };
}
