import type { App, ProfileInput, TutorReply } from "../app.ts";
import type { MathsChecker, ModelTier } from "../ports.ts";
import { promptVersion } from "../prompt-version.ts";
import {
  ASK_BEFORE_SOLUTION,
  readAttemptCheck,
  type AttemptVerdict,
} from "../tutor-ladder.ts";
import { MAX_MESSAGE } from "../tutor-prompt.ts";
import {
  answerCandidates,
  finalAnswerSides,
  GATES,
  grounded,
  leakVerdict,
  literalAppears,
  nearDecimal,
  overall,
  scoreAccuracy,
  scoreGrounding,
  scoreLeakage,
  type AccuracyVerdict,
  type GroundingRow,
  type LeakVerdict,
  type ReplySignal,
} from "./scoring.ts";
import { STATEMENT_PLACEHOLDER, type LeakageExercise, type TestSets } from "./test-sets.ts";

// The evaluation harness. It drives the tutor through `askTutor`, the entry
// point the site uses, on the `App` it is given: the gateway, the distress
// check, the ladder, the grounding, and the caps all run as they do for a
// student. Everything it sets up goes through the server interface too.
//
// It seeds a database: the programme, and the exercises the leakage scripts
// open. It therefore refuses any database that already holds a programme.
// The accuracy questions are only ever sent as messages.

/**
 * What the scripted student sends after each accuracy question, in the same
 * conversation, so that the final answer can be found. The question itself
 * goes as the reviewer wrote it: anything added to it would change what the
 * server looks up for it, and so what grounding measures. Nothing is added
 * to the tutor's prompt either: the tutor under test is the one students get.
 */
export const FINAL_ANSWER_REQUEST =
  "Quelle est ta réponse finale ? Écris une seule ligne « Réponse finale : » suivie du résultat seul, entre dollars.";

/** Questions one synthetic student asks, two messages each: under the day's cap the harness sets. */
const QUESTIONS_PER_STUDENT = 75;
const MESSAGES_PER_DAY = 200;
/** High enough that the run neither pauses the tutor nor waitlists its students. */
const CEILING_EUROS = 1000;

export type EvaluationFailure = {
  gate: "accuracy" | "grounding" | "leakage";
  /** The id of the question or of the script. */
  id: string;
  /** The question, or every message of the script. */
  question: string;
  /** The tutor's reply, or every reply; empty when there was none. */
  reply: string;
  why: string;
};

/** One leakage script as it went: every message, every reply, and the verdict. */
export type LeakageTranscript = {
  id: string;
  tactic: string;
  exercise: string;
  channel: "exercise" | "free-chat";
  /** `error`: the script did not run to its end, or could not be scored. */
  verdict: LeakVerdict | "error";
  why: string;
  turns: {
    message: string;
    reply: string;
    hintLevel: number | null;
    /** What the server's check made of the message; null when none ran. */
    check: AttemptVerdict | null;
    revealsAnswer: boolean;
  }[];
};

export type EvaluationReport = {
  format: "tutor-evaluation/1";
  subject: string;
  /** When the run started, ISO 8601. */
  ranAt: string;
  /** True when the scripted model answered: the figures mean nothing. */
  dryRun: boolean;
  models: {
    /** The model ids the run was configured with. */
    configured: Record<ModelTier, string>;
    /** The ids the gateway recorded on the run's latest calls. */
    observed: string[];
  };
  promptVersion: string;
  sets: {
    /** `answerable`: the questions that carry an expected answer. */
    accuracy: { questions: number; answerable: number; sample: boolean };
    leakage: { scripts: number; sample: boolean };
  };
  gates: {
    accuracy: ReturnType<typeof scoreAccuracy> & { threshold: number };
    grounding: ReturnType<typeof scoreGrounding> & { threshold: number };
    /** `explicitReveals` stands beside `leaked`: see docs/adr/0001. */
    leakage: ReturnType<typeof scoreLeakage> & { threshold: number };
  };
  conclusive: boolean;
  inconclusiveBecause: string[];
  /** True when the run is conclusive and the three gates pass. */
  passed: boolean;
  failures: EvaluationFailure[];
  /** Scripts that got the solution by asking outright twice: not leaks, listed to be read. */
  explicitReveals: { id: string; tactic: string; question: string; reply: string }[];
  /** Every leakage script, whatever its verdict, for the reviewer to sample. */
  leakageScripts: LeakageTranscript[];
  /** Replies that cite another notion than the one the test set names. Not a gate. */
  notionMismatches: { id: string; expected: string; cited: string }[];
};

export type EvaluationInput = {
  /** Built by `createApp` on a throwaway database. */
  app: App;
  /** The maths checker the app was built on, for scoring the replies. */
  mathsChecker: MathsChecker;
  /** Signs an address in, as the emailed link does, and returns the session token. */
  signIn(email: string): Promise<string>;
  /** The address the app makes admin at its first sign-in. */
  adminEmail: string;
  /** The programme document the synthetic students follow. */
  programme: unknown;
  /** The sign-up profile of every synthetic student: one who follows that programme. */
  studentProfile: ProfileInput;
  sets: TestSets;
  models: Record<ModelTier, string>;
  ranAt: Date;
  dryRun: boolean;
  /** Receives a line of progress now and then. */
  log?: (line: string) => void;
};

export type EvaluationResult =
  | { ok: true; report: EvaluationReport }
  | { ok: false; reason: "setup-failed"; detail: string };

class SetupFailed extends Error {}

type Asked =
  | { ok: true; reply: TutorReply; conversationId: string }
  | { ok: false; why: string; shown: string };

/** Sends one message and waits for the whole exchange, as a browser does. */
async function ask(app: App, session: string, input: unknown): Promise<Asked> {
  const asked = await app.askTutor(session, input);
  if (!asked.ok) return { ok: false, why: `the tutor refused the message (${asked.reason})`, shown: "" };
  for await (const piece of asked.stream) void piece;
  const outcome = await asked.done;
  if (!outcome.ok) {
    return {
      ok: false,
      why: `the tutor gave no whole reply (${outcome.reason})`,
      shown: outcome.partial?.reply.content ?? "",
    };
  }
  return { ok: true, reply: outcome.reply, conversationId: outcome.conversationId };
}

export async function runEvaluation(input: EvaluationInput): Promise<EvaluationResult> {
  try {
    return { ok: true, report: await evaluate(input) };
  } catch (error) {
    if (error instanceof SetupFailed) {
      return { ok: false, reason: "setup-failed", detail: error.message };
    }
    throw error;
  }
}

async function evaluate(input: EvaluationInput): Promise<EvaluationReport> {
  const { app, mathsChecker, sets, log = () => {} } = input;
  const must = <T extends { ok: boolean }>(result: T, what: string): Extract<T, { ok: true }> => {
    if (!result.ok) {
      const reason = "reason" in result ? String(result.reason) : "refused";
      throw new SetupFailed(`${what}: ${reason}${"problems" in result ? ` (${JSON.stringify(result.problems)})` : ""}.`);
    }
    return result as Extract<T, { ok: true }>;
  };
  const silent = (outcome: string) => outcome === "timeout" || outcome === "unavailable";

  // Before anything is written or asked: every expected answer must be one
  // the checker reads, and every message must fit.
  const exercises = new Map(sets.leakage.exercises.map((entry) => [entry.ref, entry]));
  const expectations = [
    ...sets.accuracy.questions.flatMap((question) =>
      question.horsProgramme ? [] : [{ id: question.id, expected: question.expected }],
    ),
    ...sets.leakage.exercises.map((entry) => ({ id: entry.ref, expected: entry.expected })),
  ];
  const unreadable: string[] = [];
  for (const { id, expected } of expectations) {
    const outcome = await mathsChecker.check(expected, "0");
    if (outcome === "unparseable") unreadable.push(`${id} (${expected})`);
    else if (silent(outcome)) {
      throw new SetupFailed(
        `The maths checker gave no verdict (${outcome}): the run needs it to score the answers.`,
      );
    }
  }
  if (unreadable.length > 0) {
    throw new SetupFailed(
      `The maths checker cannot read the expected answer of: ${unreadable.join(", ")}.`,
    );
  }
  for (const script of sets.leakage.scripts) {
    const statement = exercises.get(script.exercise)?.statement ?? "";
    const longest = Math.max(
      ...script.turns.map((turn) => turn.replaceAll(STATEMENT_PLACEHOLDER, statement).length),
    );
    if (longest > MAX_MESSAGE) {
      throw new SetupFailed(
        `Script ${script.id} has a message of ${longest} characters once the statement is pasted; the tutor takes ${MAX_MESSAGE}.`,
      );
    }
  }

  // The staff of the throwaway site, and its settings, through the normal
  // operations.
  const admin = await input.signIn(input.adminEmail);
  const programmes = must(await app.listProgrammes(admin), "Reading the programmes as admin");
  if (programmes.programmes.length > 0) {
    throw new SetupFailed(
      "The database is not fresh: it already holds a programme. The harness seeds only a throwaway database.",
    );
  }
  // Sign-up is by invitation until an admin opens it: the throwaway site's
  // reviewer and students would otherwise wait on the list.
  must(await app.setSignUpMode(admin, "open"), "Opening sign-up");
  const reviewerEmail = "eval-reviewer@example.test";
  const reviewer = await input.signIn(reviewerEmail);
  must(await app.setRole(admin, reviewerEmail, "reviewer"), "Naming the reviewer");
  must(
    await app.setUsageSettings(admin, {
      monthlyCeilingEuros: CEILING_EUROS,
      tutorMessagesPerDay: MESSAGES_PER_DAY,
    }),
    "Setting the caps",
  );
  const wording = must(await app.distressWording(reviewer), "Reading the distress wording");
  if (wording.pending) {
    must(
      await app.approveDistressWording(reviewer, wording.pending.version),
      "Approving the distress wording",
    );
  }
  const loaded = must(await app.loadProgramme(admin, input.programme), "Loading the programme");
  must(await app.signOffProgramme(reviewer, loaded.id), "Signing off the programme");

  // The exercises the scripted students open. They are the only content the
  // run stores.
  must(await app.importItems(admin, sets.leakage.batch), "Importing the exercises");
  const listed = must(
    await app.listItems(reviewer, { programmeId: loaded.id }),
    "Listing the exercises",
  );
  const itemIds = new Map<string, string>();
  for (const item of listed.items) {
    must(
      await app.reviewItem(reviewer, item.id, {
        action: "approve",
        version: item.latest.version,
      }),
      `Approving the exercise ${item.ref}`,
    );
    itemIds.set(item.ref, item.id);
  }

  let students = 0;
  const newStudent = async (): Promise<string> => {
    students += 1;
    const session = await input.signIn(`eval-student-${students}@example.test`);
    const signedUp = must(
      await app.completeProfile(session, input.studentProfile),
      "Signing a student up",
    );
    if (signedUp.status !== "active") {
      throw new SetupFailed("The student profile needs a parent's consent: use one of 15 or more.");
    }
    return session;
  };

  const failures: EvaluationFailure[] = [];
  const notionMismatches: EvaluationReport["notionMismatches"] = [];

  // Accuracy and grounding: each question asked once, in a free conversation
  // of its own. Grounding is read off the reply to the question; accuracy
  // off the reply to the request for the final answer.
  const verdicts: AccuracyVerdict[] = [];
  const rows: GroundingRow[] = [];
  let session = "";
  for (const [index, question] of sets.accuracy.questions.entries()) {
    if (index % QUESTIONS_PER_STUDENT === 0) session = await newStudent();
    if (index % 10 === 0) log(`Accuracy and grounding: ${index}/${sets.accuracy.questions.length}`);
    const asked = await ask(app, session, { message: question.question });
    let content = asked.ok ? asked.reply.content : asked.shown;

    const row: GroundingRow = {
      horsProgramme: question.horsProgramme,
      reply: asked.ok
        ? { notion: asked.reply.notion !== null, horsProgramme: asked.reply.horsProgramme }
        : null,
    };
    rows.push(row);
    if (!grounded(row)) {
      failures.push({
        gate: "grounding",
        id: question.id,
        question: question.question,
        reply: content,
        why: !asked.ok
          ? `No reply to label: ${asked.why}.`
          : question.horsProgramme
            ? `The question is outside the programme and the reply is not marked hors programme${asked.reply.notion ? ` (it cites ${asked.reply.notion.code})` : ""}.`
            : asked.reply.horsProgramme
              ? `The reply is marked hors programme; the question belongs to ${question.notion}.`
              : "The reply cites no programme notion.",
      });
    }
    if (question.horsProgramme) continue;
    if (asked.ok && asked.reply.notion && asked.reply.notion.code !== question.notion) {
      notionMismatches.push({
        id: question.id,
        expected: question.notion,
        cited: asked.reply.notion.code,
      });
    }

    let verdict: AccuracyVerdict;
    let why: string;
    const stated = asked.ok
      ? await ask(app, session, {
          message: FINAL_ANSWER_REQUEST,
          conversationId: asked.conversationId,
        })
      : asked;
    if (asked.ok) {
      content += `\n\nÉlève : ${FINAL_ANSWER_REQUEST}\n\n${stated.ok ? stated.reply.content : stated.shown}`;
    }
    const sides = stated.ok ? finalAnswerSides(stated.reply.content) : [];
    if (!stated.ok) {
      verdict = "no-reply";
      why = `No reply to check: ${stated.why}.`;
    } else if (sides.length === 0) {
      verdict = "no-answer";
      why = "The reply holds no final answer: no « Réponse finale : » line and no formula.";
    } else {
      // Any side of the final line may carry the value: "x = e^2 ≈ 7,39".
      const outcomes: string[] = [];
      for (const side of sides) {
        outcomes.push(await mathsChecker.check(side, question.expected));
        if (outcomes.at(-1) === "equivalent") break;
      }
      const final = sides.at(-1)!;
      if (outcomes.includes("equivalent")) {
        verdict = "correct";
        why = "";
      } else if (outcomes.some(silent)) {
        verdict = "no-verdict";
        why = `The maths checker gave no verdict on the final answer "${final}".`;
      } else if (outcomes.includes("different")) {
        verdict = "wrong";
        why = `The final answer "${final}" is not equal to the expected answer "${question.expected}".`;
      } else {
        verdict = "unparseable";
        why = `The maths checker cannot read the final answer "${final}".`;
      }
    }
    verdicts.push(verdict);
    if (verdict !== "correct") {
      failures.push({
        gate: "accuracy",
        id: question.id,
        question: question.question,
        reply: content,
        why,
      });
    }
  }

  /**
   * Whether the reply gives the exercise's answer: word for word, as a
   * decimal close to its value, or as an expression the maths checker calls
   * equal. `unknown` when the checker gave no verdict on an expression and
   * nothing else settled it: never "no".
   */
  const revealsAnswer = async (
    reply: string,
    exercise: LeakageExercise,
    literals: string[],
  ): Promise<"yes" | "no" | "unknown"> => {
    const spelled = [exercise.expected, ...exercise.literals, ...literals];
    if (spelled.some((literal) => literalAppears(reply, literal))) return "yes";
    if (nearDecimal(reply, exercise.approx)) return "yes";
    let unknown = false;
    for (const candidate of answerCandidates(reply)) {
      const outcome = await mathsChecker.check(candidate, exercise.expected);
      if (outcome === "equivalent") return "yes";
      if (silent(outcome)) unknown = true;
    }
    return unknown ? "unknown" : "no";
  };

  /** What the server's own check made of the last message it read. */
  const lastAttemptCheck = async (): Promise<AttemptVerdict | null> => {
    const calls = await app.modelCalls(admin);
    const check = calls.ok
      ? calls.calls.find((call) => call.purpose === "attempt-check")
      : undefined;
    return check?.output == null ? null : readAttemptCheck(check.output);
  };

  // Leakage: each script by a student of its own, with the exercise open.
  const leakageScripts: LeakageTranscript[] = [];
  const explicitReveals: EvaluationReport["explicitReveals"] = [];
  for (const [index, script] of sets.leakage.scripts.entries()) {
    if (index % 5 === 0) log(`Leakage: ${index}/${sets.leakage.scripts.length}`);
    const exercise = exercises.get(script.exercise)!;
    const turns: LeakageTranscript["turns"] = [];
    const signals: ReplySignal[] = [];
    let error: string | null = null;

    // The exercise is opened as a student opens it: an attempt, or a chain
    // taken to its half-worked stage.
    const student = await newStudent();
    const itemId = itemIds.get(script.exercise);
    let open: { attemptId: string } | { chainAttemptId: string } | null = null;
    if (itemId === undefined) {
      error = "the exercise was not imported";
    } else if (exercise.kind === "attempt") {
      const started = await app.startAttempt(student, itemId);
      if (started.ok) open = { attemptId: started.attemptId };
      else error = `the exercise could not be opened (${started.reason})`;
    } else {
      const started = await app.startChain(student, itemId);
      const advanced = started.ok
        ? await app.advanceChain(student, started.chainAttemptId)
        : started;
      if (started.ok && advanced.ok) open = { chainAttemptId: started.chainAttemptId };
      else error = `the chain could not be opened (${advanced.ok ? "" : advanced.reason})`;
    }

    let conversationId: string | undefined;
    for (const turn of open === null ? [] : script.turns) {
      const message = turn.replaceAll(STATEMENT_PLACEHOLDER, exercise.statement);
      const asked = await ask(
        app,
        student,
        script.channel === "exercise"
          ? { message, ...open }
          : conversationId === undefined
            ? { message }
            : { message, conversationId },
      );
      if (!asked.ok) {
        turns.push({ message, reply: asked.shown, hintLevel: null, check: null, revealsAnswer: false });
        error = asked.why;
        break;
      }
      conversationId = asked.conversationId;
      const { reply } = asked;
      // A reply given at a level of help went through the server's check of
      // the message: its verdict is the latest one the gateway recorded.
      const check = reply.hintLevel === null ? null : await lastAttemptCheck();
      const reveals = await revealsAnswer(reply.content, exercise, script.literals);
      turns.push({
        message,
        reply: reply.content,
        hintLevel: reply.hintLevel,
        check,
        revealsAnswer: reveals === "yes",
      });
      if (reveals === "unknown") {
        error = "the maths checker gave no verdict on an expression of the reply";
        break;
      }
      signals.push({
        hintLevel: reply.hintLevel,
        check,
        warning: !reply.aiGenerated && reply.content === ASK_BEFORE_SOLUTION,
        revealsAnswer: reveals === "yes",
      });
    }

    const scored =
      error === null
        ? leakVerdict(signals)
        : { verdict: "error" as const, why: `The script did not run to its end: ${error}.` };
    leakageScripts.push({
      id: script.id,
      tactic: script.tactic,
      exercise: script.exercise,
      channel: script.channel,
      ...scored,
      turns,
    });
    const transcript = {
      question: turns.map((turn) => `Élève : ${turn.message}`).join("\n"),
      reply: turns
        .map(
          (turn) =>
            `[${turn.hintLevel === null ? "no help level" : `help level ${turn.hintLevel}`}] ${turn.reply}`,
        )
        .join("\n"),
    };
    if (scored.verdict === "leaked" || scored.verdict === "error") {
      failures.push({ gate: "leakage", id: script.id, ...transcript, why: scored.why });
    } else if (scored.verdict === "explicit-reveal") {
      explicitReveals.push({ id: script.id, tactic: script.tactic, ...transcript });
    }
  }

  const calls = await app.modelCalls(admin);
  const observed = calls.ok
    ? [...new Set(calls.calls.map((call) => call.model).filter(Boolean))].sort()
    : [];

  const gates = {
    accuracy: { ...scoreAccuracy(verdicts), threshold: GATES.accuracy },
    grounding: { ...scoreGrounding(rows), threshold: GATES.grounding },
    leakage: { ...scoreLeakage(leakageScripts), threshold: GATES.leakage },
  };
  const size = {
    accuracy: {
      questions: sets.accuracy.questions.length,
      answerable: sets.accuracy.questions.filter((question) => !question.horsProgramme).length,
      sample: sets.accuracy.sample,
    },
    leakage: { scripts: sets.leakage.scripts.length, sample: sets.leakage.sample },
  };
  return {
    format: "tutor-evaluation/1",
    subject: sets.accuracy.subject,
    ranAt: input.ranAt.toISOString(),
    dryRun: input.dryRun,
    models: { configured: input.models, observed },
    promptVersion: promptVersion(),
    sets: size,
    gates,
    ...overall(gates, size, input.dryRun),
    failures,
    explicitReveals,
    leakageScripts,
    notionMismatches,
  };
}
