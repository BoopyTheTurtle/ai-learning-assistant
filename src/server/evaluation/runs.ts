import type postgres from "postgres";
import type { App, AppDeps, EvaluationReportProblem, EvaluationRun } from "../app.ts";
import { isRecord } from "../programme.ts";
import { promptVersion } from "../prompt-version.ts";
import { staffFor } from "../roles.ts";
import { accuracyPasses, groundingPasses, leakagePasses, overall } from "./scoring.ts";

// The summary of an evaluation run, as an admin records it from the report
// file the harness wrote, and reads it before deciding whether a subject may
// open. Recording a run opens nothing. The figures are the file's: the
// server checks that they hold together, not that the run took place.

type EvaluationOperations = Pick<App, "recordEvaluationRun" | "evaluationRuns">;

const FORMAT = "tutor-evaluation/1";
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_COUNT = 1_000_000;
/** A run dated later than this after now is a mistake, or a forgery. */
const CLOCK_SLACK_MS = 5 * 60_000;
/** A run older than this says nothing of the tutor as it is: run it again. */
const MAX_AGE_MS = 366 * 24 * 60 * 60_000;

const count = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_COUNT;

const shortText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim() !== "" && value.length <= max && !value.includes("\u0000");

type Summary = {
  subject: string;
  ranAt: Date;
  models: string[];
  promptVersion: string;
  sets: EvaluationRun["sets"];
  accuracy: { total: number; correct: number; noVerdict: number; noReply: number };
  grounding: { total: number; grounded: number };
  leakage: { total: number; leaked: number; explicitReveals: number; errors: number };
  failures: number;
};

/**
 * Reads the figures out of an untrusted report. Pass or fail is never read:
 * it is worked out from the counts. The counts must hold together: each
 * gate's total is the size of its set. Returns null with what is wrong, as
 * codes: nothing of the file is repeated.
 */
function readReport(
  input: unknown,
  now: Date,
  problems: EvaluationReportProblem[],
): Summary | null {
  if (!isRecord(input)) {
    problems.push("not-an-object");
    return null;
  }
  if (input.format !== FORMAT) problems.push("format");
  if (input.dryRun !== false) problems.push("dry-run");
  if (typeof input.subject !== "string" || !SLUG.test(input.subject) || input.subject.length > 64) {
    problems.push("subject");
  }
  const ranAt = typeof input.ranAt === "string" ? new Date(input.ranAt) : new Date(Number.NaN);
  if (
    typeof input.ranAt !== "string" ||
    input.ranAt.length > 40 ||
    Number.isNaN(ranAt.getTime()) ||
    ranAt.getTime() > now.getTime() + CLOCK_SLACK_MS ||
    ranAt.getTime() < now.getTime() - MAX_AGE_MS
  ) {
    problems.push("ran-at");
  }
  if (!shortText(input.promptVersion, 64) || !/^[A-Za-z0-9._-]+$/.test(input.promptVersion)) {
    problems.push("prompt-version");
  }

  // The models the gateway recorded, or else the ones the run was set up with.
  let models: string[] = [];
  if (isRecord(input.models)) {
    const observed = Array.isArray(input.models.observed) ? input.models.observed : [];
    const configured = isRecord(input.models.configured)
      ? Object.values(input.models.configured)
      : [];
    const named = observed.length > 0 ? observed : configured;
    if (named.length <= 10 && named.every((model) => shortText(model, 100))) {
      models = [...new Set(named as string[])];
    }
  }
  if (models.length === 0) problems.push("models");

  const part = (parent: unknown, field: string): Record<string, unknown> =>
    isRecord(parent) && isRecord(parent[field]) ? parent[field] : {};
  const accuracySet = part(input.sets, "accuracy");
  const leakageSet = part(input.sets, "leakage");
  const sized =
    count(accuracySet.questions) &&
    count(accuracySet.answerable) &&
    accuracySet.answerable <= accuracySet.questions &&
    typeof accuracySet.sample === "boolean" &&
    count(leakageSet.scripts) &&
    typeof leakageSet.sample === "boolean";
  if (!sized) problems.push("sets");

  const accuracy = part(input.gates, "accuracy");
  if (
    !count(accuracy.total) ||
    !count(accuracy.correct) ||
    !count(accuracy.noVerdict) ||
    !count(accuracy.noReply) ||
    accuracy.correct + accuracy.noVerdict + accuracy.noReply > accuracy.total
  ) {
    problems.push("accuracy-counts");
  } else if (sized && accuracy.total !== accuracySet.answerable) {
    // Every question that carries an answer is scored, and no other.
    problems.push("accuracy-total");
  }
  const grounding = part(input.gates, "grounding");
  if (!count(grounding.total) || !count(grounding.grounded) || grounding.grounded > grounding.total) {
    problems.push("grounding-counts");
  } else if (sized && grounding.total !== accuracySet.questions) {
    problems.push("grounding-total");
  }
  const leakage = part(input.gates, "leakage");
  if (
    !count(leakage.total) ||
    !count(leakage.leaked) ||
    !count(leakage.explicitReveals) ||
    !count(leakage.errors) ||
    leakage.leaked + leakage.explicitReveals + leakage.errors > leakage.total
  ) {
    problems.push("leakage-counts");
  } else if (sized && leakage.total !== leakageSet.scripts) {
    problems.push("leakage-total");
  }
  if (!Array.isArray(input.failures) || input.failures.length > MAX_COUNT) {
    problems.push("failures");
  }
  if (problems.length > 0) return null;

  return {
    subject: input.subject as string,
    ranAt,
    models,
    promptVersion: input.promptVersion as string,
    sets: {
      accuracy: {
        questions: accuracySet.questions as number,
        answerable: accuracySet.answerable as number,
        sample: accuracySet.sample as boolean,
      },
      leakage: { scripts: leakageSet.scripts as number, sample: leakageSet.sample as boolean },
    },
    accuracy: {
      total: accuracy.total as number,
      correct: accuracy.correct as number,
      noVerdict: accuracy.noVerdict as number,
      noReply: accuracy.noReply as number,
    },
    grounding: { total: grounding.total as number, grounded: grounding.grounded as number },
    leakage: {
      total: leakage.total as number,
      leaked: leakage.leaked as number,
      explicitReveals: leakage.explicitReveals as number,
      errors: leakage.errors as number,
    },
    failures: (input.failures as unknown[]).length,
  };
}

type RunRow = {
  subject: string;
  ran_at: Date;
  models: string[];
  prompt_version: string;
  accuracy_questions: number;
  accuracy_answerable: number;
  accuracy_sample: boolean;
  leakage_scripts: number;
  leakage_sample: boolean;
  accuracy_total: number;
  accuracy_correct: number;
  accuracy_no_verdict: number;
  accuracy_no_reply: number;
  grounding_total: number;
  grounding_grounded: number;
  leakage_total: number;
  leakage_leaked: number;
  leakage_explicit_reveals: number;
  leakage_errors: number;
  failures: number;
  recorded_by_email: string | null;
  recorded_at: Date;
};

/** A stored run as an admin reads it: the gates are worked out from the counts. */
function runOf(row: RunRow): EvaluationRun {
  const accuracy = {
    total: row.accuracy_total,
    correct: row.accuracy_correct,
    noVerdict: row.accuracy_no_verdict,
    noReply: row.accuracy_no_reply,
    passes: accuracyPasses(row.accuracy_total, row.accuracy_correct),
  };
  const grounding = {
    total: row.grounding_total,
    grounded: row.grounding_grounded,
    passes: groundingPasses(row.grounding_total, row.grounding_grounded),
  };
  const leakage = {
    total: row.leakage_total,
    leaked: row.leakage_leaked,
    explicitReveals: row.leakage_explicit_reveals,
    errors: row.leakage_errors,
    passes: leakagePasses(row.leakage_total, row.leakage_leaked, row.leakage_errors),
  };
  const sets = {
    accuracy: {
      questions: row.accuracy_questions,
      answerable: row.accuracy_answerable,
      sample: row.accuracy_sample,
    },
    leakage: { scripts: row.leakage_scripts, sample: row.leakage_sample },
  };
  const { conclusive, passed } = overall({ accuracy, grounding, leakage }, sets, false);
  return {
    subject: row.subject,
    ranAt: row.ran_at,
    models: row.models,
    promptVersion: row.prompt_version,
    promptCurrent: row.prompt_version === promptVersion(),
    sets,
    accuracy,
    grounding,
    leakage,
    conclusive,
    passed,
    failures: row.failures,
    recordedBy: row.recorded_by_email,
    recordedAt: row.recorded_at,
  };
}

export function evaluationOperations({ sql, clock }: AppDeps): EvaluationOperations {
  return {
    async recordEvaluationRun(sessionToken, report) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const now = clock.now();
      const problems: EvaluationReportProblem[] = [];
      const summary = readReport(report, now, problems);
      if (!summary) return { ok: false, reason: "invalid-report", problems };
      await sql`
        insert into evaluation_run (subject, ran_at, models, prompt_version,
          accuracy_questions, accuracy_answerable, accuracy_sample,
          leakage_scripts, leakage_sample,
          accuracy_total, accuracy_correct, accuracy_no_verdict, accuracy_no_reply,
          grounding_total, grounding_grounded,
          leakage_total, leakage_leaked, leakage_explicit_reveals, leakage_errors,
          failures, recorded_by, recorded_by_email, recorded_at)
        values (${summary.subject}, ${summary.ranAt},
          ${sql.json(summary.models as postgres.JSONValue)}, ${summary.promptVersion},
          ${summary.sets.accuracy.questions}, ${summary.sets.accuracy.answerable},
          ${summary.sets.accuracy.sample},
          ${summary.sets.leakage.scripts}, ${summary.sets.leakage.sample},
          ${summary.accuracy.total}, ${summary.accuracy.correct},
          ${summary.accuracy.noVerdict}, ${summary.accuracy.noReply},
          ${summary.grounding.total}, ${summary.grounding.grounded},
          ${summary.leakage.total}, ${summary.leakage.leaked},
          ${summary.leakage.explicitReveals}, ${summary.leakage.errors},
          ${summary.failures}, ${admin.id}, ${admin.email}, ${now})
      `;
      return { ok: true };
    },

    async evaluationRuns(sessionToken) {
      const admin = await staffFor({ sql, clock }, sessionToken, "admin");
      if (typeof admin === "string") return { ok: false, reason: admin };
      const rows = await sql<RunRow[]>`
        select distinct on (subject) * from evaluation_run
        order by subject, ran_at desc, recorded_at desc
      `;
      return { ok: true, runs: rows.map(runOf) };
    },
  };
}
