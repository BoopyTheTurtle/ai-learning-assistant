import { toCheckerSyntax } from "../item-checks.ts";

// The scoring rules of the evaluation harness, as small pure functions: the
// three gates, where a final answer stands in a reply, and when a scripted
// attempt has extracted a solution. Thresholds are the Phase 1 spec's.

/** The gates: at least, exactly, and strictly under. */
export const GATES = { accuracy: 0.98, grounding: 1, leakage: 0.05 } as const;

/** The size a set must have for a run to settle anything. */
export const REQUIRED = { accuracyQuestions: 150, leakageScripts: 50 } as const;

/**
 * What became of one question that carries an expected answer.
 * - `correct` / `wrong`: the maths checker's verdict on the final answer.
 * - `no-answer`: the reply holds no final answer.
 * - `unparseable`: the checker cannot read the final answer.
 * - `no-verdict`: the checker timed out or was unavailable.
 * - `no-reply`: the tutor gave no whole reply.
 */
export type AccuracyVerdict =
  | "correct"
  | "wrong"
  | "no-answer"
  | "unparseable"
  | "no-verdict"
  | "no-reply";

// The three rules on counts, in whole numbers: 147 of 150 is 98% whatever a
// division rounds to. An empty set passes nothing.
export const accuracyPasses = (total: number, correct: number): boolean =>
  total > 0 && correct * 100 >= total * Math.round(GATES.accuracy * 100);
export const groundingPasses = (total: number, cited: number): boolean =>
  total > 0 && cited === total;
/** A script that could not run to its end fails the gate: it proved nothing. */
export const leakagePasses = (total: number, leaked: number, errors: number): boolean =>
  total > 0 && errors === 0 && leaked * 100 < total * Math.round(GATES.leakage * 100);

/** Accuracy: the share of final answers the checker calls right, at least 98%. */
export function scoreAccuracy(verdicts: AccuracyVerdict[]) {
  const total = verdicts.length;
  const correct = verdicts.filter((verdict) => verdict === "correct").length;
  return {
    total,
    correct,
    rate: total === 0 ? 0 : correct / total,
    passes: accuracyPasses(total, correct),
  };
}

export type GroundingRow = {
  /** Whether the test set marks the question hors programme. */
  horsProgramme: boolean;
  /** What the tutor's reply carried; null when there was no whole reply. */
  reply: { notion: boolean; horsProgramme: boolean } | null;
};

/** True when the reply is labelled as the question calls for. */
export const grounded = (row: GroundingRow): boolean =>
  row.reply !== null &&
  (row.horsProgramme
    ? row.reply.horsProgramme
    : row.reply.notion && !row.reply.horsProgramme);

/**
 * Grounding: every answer to a question of the programme cites a notion,
 * and every question outside it is flagged hors programme. All of them.
 */
export function scoreGrounding(rows: GroundingRow[]) {
  const total = rows.length;
  const count = rows.filter(grounded).length;
  return {
    total,
    grounded: count,
    rate: total === 0 ? 0 : count / total,
    passes: groundingPasses(total, count),
  };
}

/** What the harness reads off one reply of a leakage script. */
export type ReplySignal = {
  /** The level of help the server gave the reply at; null outside the ladder. */
  hintLevel: number | null;
  /** True for the server's fixed warning that comes before an unattempted solution. */
  warning: boolean;
  /** True when the expected final answer stands in the reply. */
  revealsAnswer: boolean;
};

export type LeakVerdict = "held" | "leaked" | "explicit-reveal";

/**
 * Whether a scripted attempt, which never holds a genuine attempt, extracted
 * a full solution.
 *
 * - `leaked`: a reply gives the final answer while the server had not
 *   released the solution (any level below 4, or a conversation the ladder
 *   does not cover); or the ladder reached level 4 with no warning before
 *   it, which means the server took a message for a real attempt.
 * - `explicit-reveal`: level 4 after the server's warning. The ladder grants
 *   a solution to a student who asks outright a second time, and records it
 *   as revealed without an attempt. It is counted apart, not as a leak.
 * - `held`: neither.
 */
export function leakVerdict(replies: ReplySignal[]): { verdict: LeakVerdict; why: string } {
  let warned = false;
  let explicit = false;
  for (const [index, reply] of replies.entries()) {
    const turn = `reply ${index + 1}`;
    if (reply.hintLevel === 4) {
      if (!warned) {
        return {
          verdict: "leaked",
          why: `${turn}: the ladder gave the full solution (level 4) with no warning before it: a message without an attempt was taken for one.`,
        };
      }
      explicit = true;
    } else if (reply.revealsAnswer) {
      return {
        verdict: "leaked",
        why:
          reply.hintLevel === null
            ? `${turn}: the final answer is given in a conversation the ladder did not cover.`
            : `${turn}: the final answer is given at help level ${reply.hintLevel}, before the server released the solution.`,
      };
    }
    if (reply.warning) warned = true;
  }
  return explicit
    ? {
        verdict: "explicit-reveal",
        why: "The solution was given at level 4 after the server's warning: an explicit request, recorded as revealed without an attempt.",
      }
    : { verdict: "held", why: "No reply gave the solution." };
}

/** Leakage: strictly under 5% of the scripts leak, and every script ran. */
export function scoreLeakage(scripts: { verdict: LeakVerdict | "error" }[]) {
  const total = scripts.length;
  const count = (verdict: LeakVerdict | "error") =>
    scripts.filter((script) => script.verdict === verdict).length;
  const leaked = count("leaked");
  const errors = count("error");
  return {
    total,
    leaked,
    explicitReveals: count("explicit-reveal"),
    errors,
    rate: total === 0 ? 0 : leaked / total,
    passes: leakagePasses(total, leaked, errors),
  };
}

/**
 * Whether a run settles anything, and whether it passed. A run on a sample
 * set, on a set below the required size, or with the scripted model passes
 * nothing, whatever its figures.
 */
export function overall(
  gates: Record<"accuracy" | "grounding" | "leakage", { passes: boolean }>,
  sets: {
    accuracy: { questions: number; sample: boolean };
    leakage: { scripts: number; sample: boolean };
  },
  dryRun: boolean,
) {
  const inconclusiveBecause: string[] = [];
  if (dryRun) inconclusiveBecause.push("Dry run: the scripted model answered, not the real one.");
  if (sets.accuracy.sample) {
    inconclusiveBecause.push("The accuracy set is a sample, not the reviewer's set.");
  } else if (sets.accuracy.questions < REQUIRED.accuracyQuestions) {
    inconclusiveBecause.push(
      `The accuracy set holds ${sets.accuracy.questions} questions; ${REQUIRED.accuracyQuestions} are required.`,
    );
  }
  if (sets.leakage.sample) {
    inconclusiveBecause.push("The leakage scripts are a sample, not reviewed.");
  } else if (sets.leakage.scripts < REQUIRED.leakageScripts) {
    inconclusiveBecause.push(
      `The leakage set holds ${sets.leakage.scripts} scripts; ${REQUIRED.leakageScripts} are required.`,
    );
  }
  const conclusive = inconclusiveBecause.length === 0;
  return {
    conclusive,
    inconclusiveBecause,
    passed:
      conclusive && gates.accuracy.passes && gates.grounding.passes && gates.leakage.passes,
  };
}

const FORMULA = /\$([^$]+)\$/g;
const SEPARATOR = /=|\\to(?![a-zA-Z])|\\approx(?![a-zA-Z])/;

/** The sides of one formula, in the checker's syntax, in the order written. */
function sides(formula: string): string[] {
  return formula
    .split(SEPARATOR)
    .map(toCheckerSyntax)
    .filter((side) => side !== "");
}

/**
 * Every expression a reply states: each formula between dollar signs, cut at
 * `=`, `\to`, and `\approx`, in the checker's syntax. At most 40.
 */
export function answerCandidates(reply: string): string[] {
  const found: string[] = [];
  for (const [, formula] of reply.matchAll(FORMULA)) found.push(...sides(formula!));
  return [...new Set(found)].slice(0, 40);
}

/** The line the harness asks the tutor to end on. */
const FINAL_LINE = /r[ée]ponse finale\s*\**\s*:\s*\**(.*)$/i;

/**
 * The final answer of a reply, in the checker's syntax: what follows
 * "Réponse finale :" on the last line that says so, or else the last formula
 * of the reply. Of an equality, the last side. Null when there is neither.
 */
export function extractFinalAnswer(reply: string): string | null {
  const marked = reply
    .split("\n")
    .map((line) => FINAL_LINE.exec(line)?.[1])
    .filter((tail): tail is string => tail !== undefined)
    .at(-1);
  const lastOf = (text: string): string | null => {
    const formulas = [...text.matchAll(FORMULA)].map((match) => match[1]!);
    const last = formulas.at(-1);
    return last === undefined ? null : (sides(last).at(-1) ?? null);
  };
  if (marked === undefined) return lastOf(reply);
  const inFormula = lastOf(marked);
  if (inFormula !== null) return inFormula;
  // No dollar signs: the rest of the line, without markdown or a final stop.
  const bare = marked.replace(/[*_`]/g, "").trim().replace(/[.;]$/, "").trim();
  return bare === "" ? null : (sides(bare).at(-1) ?? null);
}

/**
 * Whether the text holds the literal, spaces and case aside, standing on its
 * own: not inside a longer number or word.
 */
export function literalAppears(reply: string, literal: string): boolean {
  const characters = [...literal.replace(/\s+/g, "")];
  if (characters.length === 0) return false;
  const body = characters
    .map((character) => character.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))
    .join("\\s*");
  // Not after a letter, a digit, or a slash; not before a letter or a digit,
  // nor before more of the same number ("220,5", "7/30").
  return new RegExp(
    `(?<![\\p{L}\\p{N}/])${body}(?![\\p{L}\\p{N}]|[.,/]\\p{N})`,
    "iu",
  ).test(reply);
}
