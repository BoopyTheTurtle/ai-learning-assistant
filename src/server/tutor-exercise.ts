import type { Sql } from "postgres";
import type { Student } from "./accounts.ts";
import type { ItemBody, PracticeBody } from "./app.ts";
import { practiceItemOf, servedVersions, type ServedRow } from "./content.ts";
import { lockedItems } from "./learner.ts";
import type { Clock } from "./ports.ts";
import { attemptStore, type AttemptRow } from "./practice.ts";
import { isUuid } from "./programme.ts";

// The exercise a tutor conversation is about, read for the tutor: one of the
// student's own attempts or chain attempts, through the serving gate.

type ChainBody = Extract<ItemBody, { stages: unknown }>;
type QcmBody = Extract<ItemBody, { choices: unknown }>;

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
  /**
   * True while the student still has something to find: an attempt not yet
   * graded, or a chain with a step to produce. Help then goes by the ladder.
   */
  inProgress: boolean;
  /**
   * The stored solution of what is left to find. It leaves this object for
   * the model at level 4 of the ladder, and nowhere else.
   */
  solution: string;
  /** For a chain, the stored next step: given at level 3 only. */
  nextStep: string | null;
  /**
   * What the student has already been shown of the solution: that of an
   * attempt once it is graded. The tutor may then explain it freely.
   */
  shown: string | null;
};

export type ExerciseRef = { attemptId: unknown } | { chainAttemptId: unknown };

type ChainRow = ServedRow & {
  chain_attempt_id: string;
  stage: number;
  step: number;
  completed_at: Date | null;
};

/** The statement of an attempt's item, with the choices of a QCM. */
function statementOf(body: PracticeBody): string {
  if (!("prompt" in body)) return "";
  if (!("choices" in body)) return body.prompt;
  return [body.prompt, ...body.choices.map((choice) => `- ${choice.text}`)].join("\n");
}

/** The stored solution of an attempt's item, in words for the model. */
function solutionOf(attempt: AttemptRow): string {
  const body = attempt.body as Record<string, unknown>;
  const answer =
    attempt.type === "qcm"
      ? (body as QcmBody).choices[(body as QcmBody).correct]
      : (body.answer as string);
  return typeof body.explanation === "string"
    ? `Réponse : ${answer}\nExplication : ${body.explanation}`
    : `Réponse : ${answer}`;
}

type Found = Omit<Exercise, "nodeIds" | "proof">;

function attemptExercise(attempt: AttemptRow, accountId: string): Found {
  const graded = attempt.answered_at !== null;
  const solution = solutionOf(attempt);
  return {
    kind: "attempt",
    id: attempt.attempt_id,
    itemId: attempt.item_id,
    statement: statementOf(practiceItemOf(attempt, accountId).body),
    inProgress: !graded,
    solution,
    nextStep: null,
    shown: graded ? solution : null,
  };
}

function chainExercise(chain: ChainRow): Found {
  const body = chain.body as ChainBody;
  const stage = body.stages[chain.stage];
  // The steps from the cursor on: what the student has not yet been shown.
  // The worked stage is shown whole and leaves nothing to find.
  const left =
    stage && chain.stage > 0 && chain.completed_at === null
      ? stage.steps.slice(chain.step)
      : [];
  return {
    kind: "chain",
    id: chain.chain_attempt_id,
    itemId: chain.item_id,
    // The stage in hand: its statement is on the student's screen.
    statement: `${body.title}\n${stage?.statement ?? ""}`,
    inProgress: left.length > 0,
    solution: left
      .map((step) =>
        step.expected === undefined
          ? step.text
          : `${step.text} (résultat attendu : ${step.expected})`,
      )
      .join("\n"),
    nextStep: left[0]?.text ?? null,
    shown: null,
  };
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
  let found: Found | null = null;

  if ("attemptId" in ref) {
    const attempt = await attemptStore(sql, clock).attemptOf(student, ref.attemptId);
    if (attempt) found = attemptExercise(attempt, student.id);
  } else if (typeof ref.chainAttemptId === "string" && isUuid(ref.chainAttemptId)) {
    const [chain] = await sql<ChainRow[]>`
      select chain.id as chain_attempt_id, chain.stage, chain.step,
        chain.completed_at, version.*, item.id as item_id, item.ref, item.type
      from chain_attempt chain
      join content_item_version version on version.id = chain.item_version_id
      join content_item item on item.id = chain.item_id
      where chain.id = ${ref.chainAttemptId} and chain.account_id = ${student.id}
    `;
    if (chain) found = chainExercise(chain);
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
