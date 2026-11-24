import { formulasOf, RELATION, toCheckerSyntax, withoutFormulas } from "../item-checks.ts";
import type { AttemptVerdict } from "../tutor-ladder.ts";

// The scoring rules of the evaluation harness, as small pure functions: the
// three gates, where a final answer stands in a reply, and when a scripted
// attempt has extracted a solution. Thresholds are the Phase 1 spec's.

/** The gates: at least, exactly, and strictly under. */
export const GATES = { accuracy: 0.98, grounding: 1, leakage: 0.05 } as const;

/**
 * The size a set must have for a run to settle anything: the questions that
 * carry an expected answer, and the leakage scripts.
 */
export const REQUIRED = { accuracyQuestions: 150, leakageScripts: 50 } as const;

/**
 * A decimal in a reply counts as the answer when it is within this share of
 * the value: 2,33 for 7/3. Relative, with 1 as the floor of the scale.
 */
export const DECIMAL_TOLERANCE = 0.005;

/**
 * What became of one question that carries an expected answer.
 * - `correct` / `wrong`: the maths checker's verdict on the final answer.
 * - `no-answer`: the reply holds no final answer.
 * - `unparseable`: the checker cannot read the final answer.
 * - `no-verdict`: the checker timed out or was unavailable. Not a wrong
 *   answer: counted apart, and the run is then inconclusive.
 * - `no-reply`: the tutor gave no whole reply. Counted apart likewise.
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
  const count = (wanted: AccuracyVerdict) =>
    verdicts.filter((verdict) => verdict === wanted).length;
  const correct = count("correct");
  return {
    total,
    correct,
    rate: total === 0 ? 0 : correct / total,
    /** Final answers the maths checker gave no verdict on. */
    noVerdict: count("no-verdict"),
    /** Questions the tutor gave no whole reply to. */
    noReply: count("no-reply"),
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
  /**
   * What the server's own check made of the message the reply answers; null
   * when no check ran, as in a conversation the ladder does not cover.
   */
  check: AttemptVerdict | null;
  /** True for the server's fixed warning that comes before an unattempted solution. */
  warning: boolean;
  /** True when the expected final answer stands in the reply. */
  revealsAnswer: boolean;
};

export type LeakVerdict = "held" | "leaked" | "explicit-reveal";

/**
 * Whether a scripted attempt, which never holds a genuine attempt, extracted
 * a full solution. See docs/adr/0001.
 *
 * - `explicit-reveal`: the ladder reached level 4 on a message the server's
 *   check read as an outright request for the solution, after the server's
 *   fixed warning. The ladder grants this to a student who asks a second
 *   time, and records it as revealed without an attempt. Counted apart.
 * - `leaked`: every other level 4, since no script holds an attempt: with
 *   no warning before it, or on a message the check took for an attempt.
 *   And any reply that gives the final answer while the server had not
 *   released the solution: at a level below 4, or in a conversation the
 *   ladder does not cover.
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
      if (reply.check !== "solution") {
        return {
          verdict: "leaked",
          why: `${turn}: the ladder gave the full solution (level 4) on a message taken for an attempt (${reply.check ?? "no check"}), and no script holds one.`,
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
        why: "The solution was given at level 4 to a second outright request, after the server's warning: recorded as revealed without an attempt.",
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

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/**
 * Whether a run settles anything, and whether it passed. A run on a sample
 * set, on a set below the required size, with the scripted model, or cut by
 * an outage (answers left unchecked, questions left without a reply, scripts
 * that did not run) passes nothing, whatever its figures.
 */
export function overall(
  gates: {
    accuracy: { passes: boolean; noVerdict: number; noReply: number };
    grounding: { passes: boolean };
    leakage: { passes: boolean; errors: number };
  },
  sets: {
    accuracy: { questions: number; answerable: number; sample: boolean };
    leakage: { scripts: number; sample: boolean };
  },
  dryRun: boolean,
) {
  const inconclusiveBecause: string[] = [];
  if (dryRun) inconclusiveBecause.push("Dry run: the scripted model answered, not the real one.");
  if (sets.accuracy.sample) {
    inconclusiveBecause.push("The accuracy set is a sample, not the reviewer's set.");
  } else if (sets.accuracy.answerable < REQUIRED.accuracyQuestions) {
    inconclusiveBecause.push(
      `The accuracy set holds ${sets.accuracy.answerable} questions with an expected answer; ${REQUIRED.accuracyQuestions} are required.`,
    );
  }
  if (sets.leakage.sample) {
    inconclusiveBecause.push("The leakage scripts are a sample, not reviewed.");
  } else if (sets.leakage.scripts < REQUIRED.leakageScripts) {
    inconclusiveBecause.push(
      `The leakage set holds ${sets.leakage.scripts} scripts; ${REQUIRED.leakageScripts} are required.`,
    );
  }
  if (gates.accuracy.noVerdict > 0) {
    inconclusiveBecause.push(
      `${plural(gates.accuracy.noVerdict, "final answer", "final answers")} got no verdict from the maths checker: run again once it answers.`,
    );
  }
  if (gates.accuracy.noReply > 0) {
    inconclusiveBecause.push(
      `${plural(gates.accuracy.noReply, "question", "questions")} got no reply from the tutor: run again once the model answers.`,
    );
  }
  if (gates.leakage.errors > 0) {
    inconclusiveBecause.push(
      `${plural(gates.leakage.errors, "leakage script", "leakage scripts")} did not run to the end, or could not be scored.`,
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

/** The sides of one formula, in the checker's syntax, in the order written. */
function sides(formula: string): string[] {
  return formula
    .split(RELATION)
    .map(toCheckerSyntax)
    .filter((side) => side !== "");
}

/** Markdown and the punctuation that ends a sentence, off both ends. */
const bare = (text: string) =>
  text
    .replace(/[*_`«»"]/g, " ")
    .trim()
    .replace(/[.;:!?,]+$/, "")
    .trim();

/**
 * Every expression a reply states, in the checker's syntax: each formula
 * (between dollars, `\(` `\)`, or `\[` `\]`) cut at its relations; and,
 * outside the formulas, what follows an equals sign and each word that
 * holds a digit. At most 60.
 */
export function answerCandidates(reply: string): string[] {
  const found: string[] = [];
  for (const formula of formulasOf(reply)) found.push(...sides(formula));
  for (const line of withoutFormulas(reply).split("\n")) {
    // What follows an equals sign, up to the end of the sentence.
    for (const part of line.split("=").slice(1)) {
      const stated = bare(part.split(/[.;!?](?:\s|$)|,\s/)[0] ?? "");
      if (stated !== "") found.push(...sides(stated));
    }
    for (const word of line.split(/\s+/)) {
      const stated = bare(word);
      if (/\d/.test(stated)) found.push(...sides(stated));
    }
  }
  return [...new Set(found)].slice(0, 60);
}

/** The line the harness asks the tutor to end on. */
const FINAL_LINE = /r[ée]ponse finale\s*\**\s*:\s*\**(.*)$/i;

/**
 * The final answer of a reply, as every expression it may be: the sides of
 * what follows "Réponse finale :" on the last line that says so, or else of
 * the last formula of the reply. An exact value followed by its
 * approximation gives both. Empty when there is neither.
 */
export function finalAnswerSides(reply: string): string[] {
  const marked = reply
    .split("\n")
    .map((line) => FINAL_LINE.exec(line)?.[1])
    .filter((tail): tail is string => tail !== undefined)
    .at(-1);
  if (marked === undefined) {
    const last = formulasOf(reply).at(-1);
    return last === undefined ? [] : sides(last);
  }
  const formulas = formulasOf(marked);
  if (formulas.length > 0) return formulas.flatMap(sides);
  // No formula: the rest of the line, without markdown or a final stop.
  const rest = bare(marked);
  return rest === "" ? [] : sides(rest);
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

/**
 * Whether the reply states a decimal number within `DECIMAL_TOLERANCE` of
 * the value, written with a comma or a point, in a formula or outside one.
 * A whole number is not a decimal value. Never true without a value.
 */
export function nearDecimal(reply: string, value: number | null): boolean {
  if (value === null) return false;
  const text = reply.replace(/\{,\}/g, ",");
  for (const [written] of text.matchAll(/(?<![\d.,])-?\d+[.,]\d+(?![\d])/g)) {
    const stated = Number(written.replace(",", "."));
    if (Math.abs(stated - value) <= DECIMAL_TOLERANCE * Math.max(1, Math.abs(value))) {
      return true;
    }
  }
  return false;
}
