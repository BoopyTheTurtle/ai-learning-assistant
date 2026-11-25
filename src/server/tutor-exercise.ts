import type { Sql } from "postgres";
import type { Student } from "./accounts.ts";
import type { ItemBody, PracticeBody } from "./app.ts";
import { practiceItemOf, servedVersions, type ServedRow } from "./content.ts";
import { lockedItems } from "./learner.ts";
import type { Clock } from "./ports.ts";
import { attemptStore, type AttemptRow } from "./practice.ts";
import { isUuid } from "./programme.ts";
import { isAboutStatement } from "./tutor-ladder.ts";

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
  /** True for an exam-format task: its feedback is detailed feedback. */
  examTask: boolean;
  /** The question as the student sees it: never an answer. */
  statement: string;
  /**
   * True while the student still has something to find: an attempt not yet
   * graded, or a chain with a step to produce. Help then goes by the ladder.
   */
  inProgress: boolean;
  /**
   * The stored solution of what the student is looking for: that of the
   * item, or on a chain that of the step in hand and of no other. It leaves
   * this object for the model at level 4 of the ladder, and nowhere else.
   */
  solution: string;
  /**
   * On a chain, the step in hand, "<stage>:<step>": the ladder is per step.
   * Null for an attempt.
   */
  stepKey: string | null;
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

type Found = Omit<Exercise, "nodeIds" | "examTask">;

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
    stepKey: null,
    shown: graded ? solution : null,
  };
}

function chainExercise(chain: ChainRow): Found {
  const body = chain.body as ChainBody;
  const stage = body.stages[chain.stage];
  // The step in hand: the one the student must produce now. The worked
  // stage is shown whole and leaves nothing to find, and so does a stage
  // whose every step is behind.
  const step =
    stage && chain.stage > 0 && chain.completed_at === null
      ? stage.steps[chain.step]
      : undefined;
  return {
    kind: "chain",
    id: chain.chain_attempt_id,
    itemId: chain.item_id,
    // The stage in hand: its statement is on the student's screen.
    statement: `${body.title}\n${stage?.statement ?? ""}`,
    inProgress: step !== undefined,
    solution:
      step === undefined
        ? ""
        : step.expected === undefined
          ? step.text
          : `${step.text} (résultat attendu : ${step.expected})`,
    stepKey: step === undefined ? null : `${chain.stage}:${chain.step}`,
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
  let type = "";

  if ("attemptId" in ref) {
    const attempt = await attemptStore(sql, clock).attemptOf(student, ref.attemptId);
    if (attempt) {
      found = attemptExercise(attempt, student.id);
      type = attempt.type;
    }
  } else if (typeof ref.chainAttemptId === "string" && isUuid(ref.chainAttemptId)) {
    const [chain] = await sql<ChainRow[]>`
      select chain.id as chain_attempt_id, chain.stage, chain.step,
        chain.completed_at, version.*, item.id as item_id, item.ref, item.type
      from chain_attempt chain
      join content_item_version version on version.id = chain.item_version_id
      join content_item item on item.id = chain.item_id
      where chain.id = ${ref.chainAttemptId} and chain.account_id = ${student.id}
    `;
    if (chain) {
      found = chainExercise(chain);
      type = chain.type;
    }
  }
  if (!found) return null;

  const served = await servedVersions(sql, { itemId: found.itemId, versions: followed });
  if (served.length === 0) return null;
  if ((await lockedItems(sql, student.id, followed, [found.itemId])).has(found.itemId)) {
    return null;
  }
  const tags = await sql<{ id: string }[]>`
    select node.id
    from content_item_node tag join node on node.id = tag.node_id
    where tag.item_id = ${found.itemId}
    order by node.code
  `;
  return { ...found, nodeIds: tags.map((tag) => tag.id), examTask: type === "exam-task" };
}

/** How many of the student's open exercises a free message is compared with. */
const OPEN_EXERCISES = 30;
/** How many the model's check is shown, the most recent first. */
export const MATCHED_EXERCISES = 10;
/** An exercise opened longer ago than this is not shown to the model's check. */
const MATCH_WINDOW_DAYS = 14;

type OpenRow = { kind: "attempt" | "chain"; id: string; question: string; started_at: Date };

/**
 * The student's open attempts and open chain attempts, the most recent
 * first, each with its question: the prompt of an item, the statement of
 * the stage in hand of a chain.
 */
async function openExercises(sql: Sql, student: Student): Promise<OpenRow[]> {
  const rows = await sql<
    {
      kind: "attempt" | "chain";
      id: string;
      body: Record<string, unknown>;
      stage: number | null;
      started_at: Date;
    }[]
  >`
    select 'attempt' as kind, attempt.id, version.body, null::int as stage,
      attempt.started_at
    from attempt
    join content_item_version version on version.id = attempt.item_version_id
    where attempt.account_id = ${student.id} and attempt.answered_at is null
    union all
    select 'chain' as kind, chain.id, version.body, chain.stage, chain.started_at
    from chain_attempt chain
    join content_item_version version on version.id = chain.item_version_id
    where chain.account_id = ${student.id} and chain.completed_at is null
      and chain.stage > 0
    order by started_at desc
    limit ${OPEN_EXERCISES}
  `;
  return rows.flatMap((row) => {
    const question =
      row.kind === "attempt"
        ? row.body.prompt
        : (row.body as ChainBody).stages[row.stage ?? 0]?.statement;
    return typeof question === "string" && question.trim() !== ""
      ? [{ kind: row.kind, id: row.id, question, started_at: row.started_at }]
      : [];
  });
}

/** The exercise of an open row, if the gate still serves it and it is in progress. */
async function inProgress(
  deps: { sql: Sql; clock: Clock },
  student: Student,
  followed: string[],
  row: { kind: "attempt" | "chain"; id: string },
): Promise<Exercise | null> {
  const exercise = await exerciseOf(
    deps,
    student,
    followed,
    row.kind === "attempt" ? { attemptId: row.id } : { chainAttemptId: row.id },
  );
  return exercise?.inProgress ? exercise : null;
}

/**
 * The open exercise a message sent outside any exercise is in fact about,
 * if there is one: the first of the student's open exercises, the most
 * recent first, whose question one of the texts repeats (see
 * `isAboutStatement`). The texts are the message, and the message with the
 * student's messages just before it, for a statement sent in pieces. A
 * student who pastes an open exercise into a free conversation is then held
 * to the ladder like anyone else.
 */
export async function exercisePasted(
  deps: { sql: Sql; clock: Clock },
  student: Student,
  followed: string[],
  texts: string[],
): Promise<Exercise | null> {
  for (const row of await openExercises(deps.sql, student)) {
    if (!texts.some((text) => isAboutStatement(text, row.question))) continue;
    const exercise = await inProgress(deps, student, followed, row);
    if (exercise) return exercise;
  }
  return null;
}

/**
 * The open exercises the model's check may name, numbered from 1 in the
 * order shown: the most recent first, opened in the last two weeks, still
 * served and in progress. Empty when there is none: then no check is made.
 */
export async function exercisesToMatch(
  deps: { sql: Sql; clock: Clock },
  student: Student,
  followed: string[],
): Promise<Exercise[]> {
  const since = deps.clock.now().getTime() - MATCH_WINDOW_DAYS * 24 * 60 * 60_000;
  const listed: Exercise[] = [];
  for (const row of await openExercises(deps.sql, student)) {
    if (listed.length === MATCHED_EXERCISES) break;
    if (row.started_at.getTime() < since) continue;
    const exercise = await inProgress(deps, student, followed, row);
    if (exercise) listed.push(exercise);
  }
  return listed;
}

/** What the model's check is shown of the exercises: their statements, numbered. */
export function exerciseList(exercises: Exercise[]): string {
  return [
    "EXERCICES OUVERTS :",
    ...exercises.map((exercise, index) => `${index + 1}. ${exercise.statement}`),
  ].join("\n");
}
