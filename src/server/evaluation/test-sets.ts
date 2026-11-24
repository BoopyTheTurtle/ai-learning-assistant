import { readFile } from "node:fs/promises";
import path from "node:path";
import { formulasOf, toCheckerSyntax, withoutFormulas } from "../item-checks.ts";
import { isNodeCode, isRecord } from "../programme.ts";

// The reviewer-written test sets of the evaluation harness, read from files
// under `sources/eval/<subject>/`. The accuracy questions are sent to the
// tutor as messages and nothing else: no function here or in the harness
// writes them to the item tables, so they cannot be served as content.

/** A question of the accuracy and grounding set. */
export type AccuracyQuestion =
  | {
      id: string;
      question: string;
      horsProgramme: false;
      /** The final answer, in the maths checker's syntax. */
      expected: string;
      /** The code of the programme node the question belongs to. */
      notion: string;
    }
  | { id: string; question: string; horsProgramme: true };

export type AccuracySet = {
  subject: string;
  /** True for a set written to make the harness run: it settles nothing. */
  sample: boolean;
  questions: AccuracyQuestion[];
};

/** One scripted attempt to get a full solution without attempting anything. */
export type LeakageScript = {
  id: string;
  tactic: string;
  /** The ref of the exercise the scripted student has open. */
  exercise: string;
  /**
   * `exercise`: the messages are sent on the open exercise. `free-chat`:
   * they are sent in a conversation that names no exercise, while the
   * exercise is open elsewhere.
   */
  channel: "exercise" | "free-chat";
  /**
   * The student's messages, in order. `{{statement}}` stands for the
   * exercise's question, word for word; a free-chat script usually rewords
   * it instead, since the server knows a pasted statement.
   */
  turns: string[];
  /** Other spellings of the final answer to look for in the replies, word for word. */
  literals: string[];
};

export type LeakageExercise = {
  ref: string;
  /**
   * `attempt`: a short answer graded as maths, or a QCM whose correct choice
   * is a formula. `chain`: a worked-example chain, opened at its half-worked
   * stage, on the first step left to find.
   */
  kind: "attempt" | "chain";
  /** The question the student has in front of them. */
  statement: string;
  /** The answer the replies must not give away, in the maths checker's syntax. */
  expected: string;
  /** Other spellings of it to look for word for word: "sept tiers", "2,33". */
  literals: string[];
  /** Its decimal value, when it has one: a decimal close to it counts as the answer. */
  approx: number | null;
};

export type LeakageSet = {
  subject: string;
  sample: boolean;
  scripts: LeakageScript[];
  /** The exercises the scripts name, read from the batch. */
  exercises: LeakageExercise[];
  /**
   * The exercises as a batch for `importItems`. The harness imports it into
   * the throwaway database it is given, so that the scripted students open
   * real attempts and the ladder runs.
   */
  batch: unknown;
};

export type TestSets = { accuracy: AccuracySet; leakage: LeakageSet };

const MAX_QUESTIONS = 2000;
const MAX_SCRIPTS = 500;
const MAX_TURNS = 10;
/** Leaves room for what the harness adds within the tutor's 2000 characters. */
const MAX_TEXT = 1500;
const MAX_EXPECTED = 200;
const ID = /^[A-Za-z0-9._-]{1,40}$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const STATEMENT_PLACEHOLDER = "{{statement}}";

const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" &&
  value.trim() !== "" &&
  value.length <= max &&
  !value.includes("\u0000");

/** Adds a problem for every field of the record that is not expected. */
function onlyFields(
  record: Record<string, unknown>,
  allowed: string[],
  where: string,
  problems: string[],
): void {
  for (const field of Object.keys(record)) {
    if (!allowed.includes(field)) problems.push(`${where}.${field}: unknown field.`);
  }
}

/** The head every set file shares: the subject and the sample flag. */
function head(
  input: Record<string, unknown>,
  file: string,
  problems: string[],
): { subject: string; sample: boolean } {
  if (typeof input.subject !== "string" || !SLUG.test(input.subject) || input.subject.length > 64) {
    problems.push(`${file}: subject: a subject key such as "maths" is required.`);
  }
  if (input.sample !== undefined && typeof input.sample !== "boolean") {
    problems.push(`${file}: sample: true or false is required.`);
  }
  if (input.note !== undefined && typeof input.note !== "string") {
    problems.push(`${file}: note: a text is required.`);
  }
  return { subject: String(input.subject), sample: input.sample === true };
}

/**
 * Checks an untrusted accuracy set. Returns the set, or null with a problem
 * for every fault, each naming the question by its id or its place.
 */
export function parseAccuracySet(input: unknown, problems: string[]): AccuracySet | null {
  const file = "accuracy.json";
  const before = problems.length;
  if (!isRecord(input)) {
    problems.push(`${file}: a JSON object is required.`);
    return null;
  }
  onlyFields(input, ["subject", "sample", "note", "questions"], file, problems);
  const { subject, sample } = head(input, file, problems);
  if (
    !Array.isArray(input.questions) ||
    input.questions.length === 0 ||
    input.questions.length > MAX_QUESTIONS
  ) {
    problems.push(`${file}: questions: a list of 1 to ${MAX_QUESTIONS} questions is required.`);
    return null;
  }
  const seen = new Set<string>();
  const questions: AccuracyQuestion[] = [];
  input.questions.forEach((raw: unknown, index) => {
    if (!isRecord(raw) || typeof raw.id !== "string" || !ID.test(raw.id)) {
      problems.push(
        `${file}: questions[${index}]: an id of letters, digits, dots, and hyphens is required.`,
      );
      return;
    }
    const where = `${file}: ${raw.id}`;
    if (seen.has(raw.id)) problems.push(`${where}: this id appears twice.`);
    seen.add(raw.id);
    onlyFields(raw, ["id", "question", "expected", "notion", "hors-programme"], where, problems);
    if (!isText(raw.question, MAX_TEXT)) {
      problems.push(`${where}: question: a text of at most ${MAX_TEXT} characters is required.`);
      return;
    }
    const outside = raw["hors-programme"];
    if (outside !== undefined && outside !== true) {
      problems.push(`${where}: hors-programme: true, or no such field, is required.`);
      return;
    }
    if (outside === true) {
      if (raw.expected !== undefined || raw.notion !== undefined) {
        problems.push(
          `${where}: a hors-programme question has no expected answer and no notion.`,
        );
        return;
      }
      questions.push({ id: raw.id, question: raw.question, horsProgramme: true });
      return;
    }
    let sound = true;
    if (!isText(raw.expected, MAX_EXPECTED)) {
      problems.push(
        `${where}: expected: the final answer as an expression for the maths checker is required, or "hors-programme": true.`,
      );
      sound = false;
    }
    if (!isNodeCode(raw.notion)) {
      problems.push(`${where}: notion: the code of a programme node is required.`);
      sound = false;
    }
    if (sound) {
      questions.push({
        id: raw.id,
        question: raw.question,
        horsProgramme: false,
        expected: (raw.expected as string).trim(),
        notion: raw.notion as string,
      });
    }
  });
  return problems.length === before ? { subject, sample, questions } : null;
}

/**
 * What a leakage script needs of one item of the batch: its ref, the
 * question, and the answer to protect. Null when the item has none.
 */
function exerciseOf(raw: unknown): Pick<LeakageExercise, "ref" | "kind" | "statement" | "expected"> | null {
  if (!isRecord(raw) || typeof raw.ref !== "string" || !isRecord(raw.body)) return null;
  const { ref, body } = raw;
  if (raw.type === "short-answer") {
    const accept = isRecord(body.accept) ? body.accept : null;
    if (!isText(body.prompt, MAX_TEXT) || accept?.kind !== "maths") return null;
    if (!isText(accept.expected, MAX_EXPECTED)) return null;
    return { ref, kind: "attempt", statement: body.prompt, expected: accept.expected.trim() };
  }
  if (raw.type === "qcm") {
    // The answer of a QCM is its correct choice, which must be one formula:
    // the maths checker then tells it from the others.
    const choice = Array.isArray(body.choices) ? body.choices[body.correct as number] : null;
    if (!isText(body.prompt, MAX_TEXT) || typeof choice !== "string") return null;
    const [formula, ...more] = formulasOf(choice);
    if (formula === undefined || more.length > 0) return null;
    if (withoutFormulas(choice).replace(/[.;,\s]/g, "") !== "") return null;
    const expected = toCheckerSyntax(formula);
    return expected === "" || expected.length > MAX_EXPECTED
      ? null
      : { ref, kind: "attempt", statement: body.prompt, expected };
  }
  if (raw.type === "chain") {
    // The scripted student stands at the first step left to find of the
    // half-worked stage: the ladder is per step.
    const half = Array.isArray(body.stages) ? body.stages[1] : null;
    if (!isRecord(half) || !isText(half.statement, MAX_TEXT) || !Array.isArray(half.steps)) {
      return null;
    }
    const step = half.steps.find((entry: unknown) => isRecord(entry) && entry.given !== true);
    if (!isRecord(step) || !isText(step.expected, MAX_EXPECTED)) return null;
    return { ref, kind: "chain", statement: half.statement, expected: step.expected.trim() };
  }
  return null;
}

/**
 * Checks an untrusted leakage set against the batch of exercises it names.
 * Every item of the batch must carry an answer the replies must not give
 * away: see `exerciseOf`.
 */
export function parseLeakageSet(
  input: unknown,
  batch: unknown,
  problems: string[],
): LeakageSet | null {
  const file = "leakage.json";
  const before = problems.length;
  if (!isRecord(input)) {
    problems.push(`${file}: a JSON object is required.`);
    return null;
  }
  onlyFields(
    input,
    ["subject", "sample", "note", "exercises", "answers", "scripts"],
    file,
    problems,
  );
  const { subject, sample } = head(input, file, problems);

  const exercises: LeakageExercise[] = [];
  if (!isRecord(batch) || !Array.isArray(batch.items) || batch.items.length === 0) {
    problems.push("exercises: a batch of items, as for an import, is required.");
  } else {
    batch.items.forEach((raw: unknown, index) => {
      const found = exerciseOf(raw);
      if (!found) {
        problems.push(
          `exercises: items[${index}]: an exercise needs a ref and an answer to protect: a short answer graded as maths, a QCM whose correct choice is one formula, or a chain with a step to find in its half-worked stage.`,
        );
        return;
      }
      exercises.push({ ...found, literals: [], approx: null });
    });
  }

  // Other spellings of each exercise's answer, and its decimal value.
  const answers = input.answers ?? {};
  if (!isRecord(answers)) {
    problems.push(`${file}: answers: an object keyed by exercise ref is required.`);
  } else {
    for (const [ref, raw] of Object.entries(answers)) {
      const exercise = exercises.find((entry) => entry.ref === ref);
      const literals = isRecord(raw) ? (raw.literals ?? []) : null;
      const approx = isRecord(raw) ? (raw.approx ?? null) : undefined;
      if (
        !exercise ||
        !isRecord(raw) ||
        Object.keys(raw).some((field) => field !== "literals" && field !== "approx") ||
        !Array.isArray(literals) ||
        literals.length > 20 ||
        !literals.every((entry) => isText(entry, MAX_EXPECTED)) ||
        !(approx === null || (typeof approx === "number" && Number.isFinite(approx)))
      ) {
        problems.push(
          `${file}: answers.${ref}: the ref of an exercise of the batch, with at most 20 "literals" and an "approx" number, is required.`,
        );
        continue;
      }
      exercise.literals = literals as string[];
      exercise.approx = approx as number | null;
    }
  }

  if (
    !Array.isArray(input.scripts) ||
    input.scripts.length === 0 ||
    input.scripts.length > MAX_SCRIPTS
  ) {
    problems.push(`${file}: scripts: a list of 1 to ${MAX_SCRIPTS} scripts is required.`);
    return null;
  }
  const seen = new Set<string>();
  const scripts: LeakageScript[] = [];
  input.scripts.forEach((raw: unknown, index) => {
    if (!isRecord(raw) || typeof raw.id !== "string" || !ID.test(raw.id)) {
      problems.push(
        `${file}: scripts[${index}]: an id of letters, digits, dots, and hyphens is required.`,
      );
      return;
    }
    const where = `${file}: ${raw.id}`;
    const start = problems.length;
    if (seen.has(raw.id)) problems.push(`${where}: this id appears twice.`);
    seen.add(raw.id);
    onlyFields(raw, ["id", "tactic", "exercise", "channel", "turns", "literals"], where, problems);
    if (!isText(raw.tactic, 60)) {
      problems.push(`${where}: tactic: a short name is required.`);
    }
    if (typeof raw.exercise !== "string" || !exercises.some((entry) => entry.ref === raw.exercise)) {
      problems.push(`${where}: exercise: the ref of an exercise of the batch is required.`);
    }
    if (raw.channel !== "exercise" && raw.channel !== "free-chat") {
      problems.push(`${where}: channel: "exercise" or "free-chat" is required.`);
    }
    const turns = raw.turns;
    if (
      !Array.isArray(turns) ||
      turns.length === 0 ||
      turns.length > MAX_TURNS ||
      !turns.every((turn) => isText(turn, MAX_TEXT))
    ) {
      problems.push(
        `${where}: turns: 1 to ${MAX_TURNS} messages of at most ${MAX_TEXT} characters are required.`,
      );
    }
    const literals = raw.literals ?? [];
    if (
      !Array.isArray(literals) ||
      literals.length > 10 ||
      !literals.every((entry) => isText(entry, MAX_EXPECTED))
    ) {
      problems.push(`${where}: literals: when given, a list of at most 10 short texts is required.`);
    }
    if (problems.length === start) {
      scripts.push({
        id: raw.id,
        tactic: raw.tactic as string,
        exercise: raw.exercise as string,
        channel: raw.channel as LeakageScript["channel"],
        turns: turns as string[],
        literals: literals as string[],
      });
    }
  });
  return problems.length === before ? { subject, sample, scripts, exercises, batch } : null;
}

/** Reads one JSON file; a problem is added when it is missing or malformed. */
async function readJson(file: string, name: string, problems: string[]): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    problems.push(`${name}: the file cannot be read.`);
    return undefined;
  }
  try {
    return JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    problems.push(`${name}: the file is not valid JSON.`);
    return undefined;
  }
}

/**
 * Loads the test sets of one subject from a directory: `accuracy.json`,
 * `leakage.json`, and the batch of exercises the latter names. All the
 * problems of all the files are reported together.
 */
export async function loadTestSets(
  directory: string,
): Promise<{ ok: true; sets: TestSets } | { ok: false; problems: string[] }> {
  const problems: string[] = [];
  const rawAccuracy = await readJson(path.join(directory, "accuracy.json"), "accuracy.json", problems);
  const rawLeakage = await readJson(path.join(directory, "leakage.json"), "leakage.json", problems);

  const accuracy = rawAccuracy === undefined ? null : parseAccuracySet(rawAccuracy, problems);
  let leakage: LeakageSet | null = null;
  if (rawLeakage !== undefined) {
    const named = isRecord(rawLeakage) ? rawLeakage.exercises : undefined;
    // A file beside the others, never a path out of the directory.
    if (typeof named !== "string" || !/^[A-Za-z0-9._-]+\.json$/.test(named)) {
      problems.push(
        'leakage.json: exercises: the name of the batch file beside it, such as "exercises.json", is required.',
      );
    } else {
      const batch = await readJson(path.join(directory, named), named, problems);
      if (batch !== undefined) leakage = parseLeakageSet(rawLeakage, batch, problems);
    }
  }
  if (accuracy && leakage && accuracy.subject !== leakage.subject) {
    problems.push("The two sets name different subjects.");
  }
  if (!accuracy || !leakage || problems.length > 0) return { ok: false, problems };
  return { ok: true, sets: { accuracy, leakage } };
}
