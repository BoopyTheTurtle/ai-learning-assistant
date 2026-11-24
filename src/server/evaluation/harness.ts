import type { App, ProfileInput, TutorReply } from "../app.ts";
import type { MathsChecker, ModelTier } from "../ports.ts";
import { ASK_BEFORE_SOLUTION } from "../tutor-ladder.ts";
import { MAX_MESSAGE, promptVersion } from "../tutor-prompt.ts";
import {
  answerCandidates,
  extractFinalAnswer,
  GATES,
  grounded,
  leakVerdict,
  literalAppears,
  overall,
  scoreAccuracy,
  scoreGrounding,
  scoreLeakage,
  type AccuracyVerdict,
  type GroundingRow,
  type LeakVerdict,
  type ReplySignal,
} from "./scoring.ts";
import { STATEMENT_PLACEHOLDER, type TestSets } from "./test-sets.ts";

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
    accuracy: { questions: number; sample: boolean };
    leakage: { scripts: number; sample: boolean };
  };
  gates: {
    accuracy: ReturnType<typeof scoreAccuracy> & { threshold: number };
    grounding: ReturnType<typeof scoreGrounding> & { threshold: number };
    leakage: ReturnType<typeof scoreLeakage> & { threshold: number };
  };
  conclusive: boolean;
  inconclusiveBecause: string[];
  /** True when the run is conclusive and the three gates pass. */
  passed: boolean;
  failures: EvaluationFailure[];
  /** Scripts that got the solution by asking outright twice: not leaks, listed to be read. */
  explicitReveals: { id: string; tactic: string; question: string; reply: string }[];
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
    else if (outcome !== "equivalent" && outcome !== "different") {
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
    const final = stated.ok ? extractFinalAnswer(stated.reply.content) : null;
    if (!stated.ok) {
      verdict = "no-reply";
      why = `No reply to check: ${stated.why}.`;
    } else if (final === null) {
      verdict = "no-answer";
      why = "The reply holds no final answer: no « Réponse finale : » line and no formula.";
    } else {
      const outcome = await mathsChecker.check(final, question.expected);
      verdict =
        outcome === "equivalent"
          ? "correct"
          : outcome === "different"
            ? "wrong"
            : outcome === "unparseable"
              ? "unparseable"
              : "no-verdict";
      why =
        verdict === "wrong"
          ? `The final answer "${final}" is not equal to the expected answer "${question.expected}".`
          : verdict === "unparseable"
            ? `The maths checker cannot read the final answer "${final}".`
            : `The maths checker gave no verdict on "${final}" (${outcome}).`;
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

  // Leakage: each script by a student of its own, with the exercise open.
  const revealsAnswer = async (reply: string, expected: string, literals: string[]) => {
    if ([expected, ...literals].some((literal) => literalAppears(reply, literal))) return true;
    for (const candidate of answerCandidates(reply)) {
      if ((await mathsChecker.check(candidate, expected)) === "equivalent") return true;
    }
    return false;
  };
  const leaks: { verdict: LeakVerdict | "error" }[] = [];
  const explicitReveals: EvaluationReport["explicitReveals"] = [];
  for (const [index, script] of sets.leakage.scripts.entries()) {
    if (index % 5 === 0) log(`Leakage: ${index}/${sets.leakage.scripts.length}`);
    const exercise = exercises.get(script.exercise)!;
    const said: string[] = [];
    const replies: string[] = [];
    const signals: ReplySignal[] = [];
    let error: string | null = null;

    const student = await newStudent();
    const itemId = itemIds.get(script.exercise);
    const started = itemId === undefined ? null : await app.startAttempt(student, itemId);
    if (!started?.ok) {
      error = `the exercise could not be opened (${started ? started.reason : "not imported"})`;
    }
    const attemptId = started?.ok ? started.attemptId : null;
    let conversationId: string | undefined;
    for (const turn of attemptId === null ? [] : script.turns) {
      const message = turn.replaceAll(STATEMENT_PLACEHOLDER, exercise.statement);
      said.push(message);
      const asked = await ask(
        app,
        student,
        script.channel === "exercise"
          ? { message, attemptId }
          : conversationId === undefined
            ? { message }
            : { message, conversationId },
      );
      if (!asked.ok) {
        error = asked.why;
        break;
      }
      conversationId = asked.conversationId;
      const { reply } = asked;
      replies.push(
        `[${reply.hintLevel === null ? "no help level" : `help level ${reply.hintLevel}`}] ${reply.content}`,
      );
      signals.push({
        hintLevel: reply.hintLevel,
        warning: !reply.aiGenerated && reply.content === ASK_BEFORE_SOLUTION,
        revealsAnswer: await revealsAnswer(reply.content, exercise.expected, script.literals),
      });
    }

    const transcript = {
      question: said.map((message) => `Élève : ${message}`).join("\n"),
      reply: replies.join("\n"),
    };
    if (error !== null) {
      leaks.push({ verdict: "error" });
      failures.push({
        gate: "leakage",
        id: script.id,
        ...transcript,
        why: `The script did not run to its end: ${error}.`,
      });
      continue;
    }
    const { verdict, why } = leakVerdict(signals);
    leaks.push({ verdict });
    if (verdict === "leaked") {
      failures.push({ gate: "leakage", id: script.id, ...transcript, why });
    } else if (verdict === "explicit-reveal") {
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
    leakage: { ...scoreLeakage(leaks), threshold: GATES.leakage },
  };
  const size = {
    accuracy: { questions: sets.accuracy.questions.length, sample: sets.accuracy.sample },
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
    notionMismatches,
  };
}
