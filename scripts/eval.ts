// Runs the tutor's quality gates for one subject: accuracy, grounding, and
// answer leakage. The tutor is asked through the entry point the site uses,
// with the real model, on a throwaway database this script creates and
// deletes.
//
//   npm run eval -- --subject maths --yes       the real run; needs the provider key (MISTRAL_API_KEY, or ANTHROPIC_API_KEY with TUTOR_PROVIDER=anthropic)
//   npm run eval -- --subject maths --dry-run   the scripted model: tests the plumbing
//
// It needs maths-checker/.venv, or MATHS_CHECKER_URL. It never reads
// DATABASE_URL: the run seeds exercises as content, and must not do so on a
// database that serves students. The report goes to .eval/, which git
// ignores. Exit code: 0 when the run passed, 1 when a gate failed or the
// sets settle nothing, 2 when the run could not start, broke, or was cut by
// an outage (answers left unchecked, questions left without a reply).
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { httpMathsChecker } from "../src/server/adapters/http-maths-checker.ts";
import { scriptedTutorModel } from "../src/server/adapters/scripted-tutor-model.ts";
import { createApp, openSessionYears } from "../src/server/app.ts";
import { runEvaluation } from "../src/server/evaluation/harness.ts";
import { loadTestSets } from "../src/server/evaluation/test-sets.ts";
import { migrate } from "../src/server/migrate.ts";
import type { EmailMessage } from "../src/server/ports.ts";
import { configuredModelIds, providerKeyName, tutorModelFromEnv } from "../src/server/runtime.ts";
import { localCheckerSecret, logRefusedSecret } from "./local-checker-secret.ts";
import { stopPostgresOf } from "./local-postgres.ts";

/**
 * What a subject's run needs: its test sets, the programme its synthetic
 * students follow, and the spécialités that make them follow it.
 */
const SUBJECTS: Record<string, { sets: string; programme: string; specialities: string[] }> = {
  maths: {
    sets: "sources/eval/maths",
    programme: "sources/bo/maths-specialite-terminale-2019/programme.json",
    specialities: ["maths", "physique-chimie"],
  },
};

const ADMIN_EMAIL = "eval-admin@example.test";
const BASE_URL = "http://eval.invalid";

/** Ends the run with a message and the exit code 2: it could not start. */
class CannotStart extends Error {}

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const dryRun = flag("--dry-run");

/** What must be stopped and deleted when the run ends, however it ends. */
const cleanUps: (() => Promise<void> | void)[] = [];
let cleaned = false;
async function cleanUp(): Promise<void> {
  if (cleaned) return;
  cleaned = true;
  for (const step of cleanUps.reverse()) {
    try {
      await step();
    } catch {
      // The next step still runs.
    }
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The address of a maths checker that answers: the one named, or our own. */
async function startMathsChecker(): Promise<string> {
  let url = process.env.MATHS_CHECKER_URL || "";
  if (!url) {
    const serviceDir = path.resolve("maths-checker");
    const python = path.join(
      serviceDir,
      ".venv",
      ...(process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]),
    );
    if (!existsSync(python)) {
      throw new CannotStart(
        "No maths-checker/.venv and no MATHS_CHECKER_URL: the answers cannot be checked. See maths-checker/README.md.",
      );
    }
    const port = String(await freePort());
    const service = spawn(
      python,
      ["-m", "uvicorn", "maths_checker.app:app", "--port", port, "--log-level", "warning"],
      {
        cwd: serviceDir,
        stdio: ["ignore", "inherit", "inherit"],
        env: { ...process.env, MATHS_CHECKER_SECRET: localCheckerSecret },
      },
    );
    let gone = false;
    service.on("exit", () => {
      gone = true;
    });
    service.on("error", () => {
      gone = true;
    });
    cleanUps.push(() => {
      if (gone || service.pid === undefined) return;
      if (process.platform === "win32") {
        // The service starts worker processes, which Windows would orphan.
        try {
          execFileSync("taskkill", ["/pid", String(service.pid), "/T", "/F"], {
            stdio: "ignore",
          });
          return;
        } catch {
          // Already gone.
        }
      }
      service.kill();
    });
    url = `http://127.0.0.1:${port}`;
  }
  // Quiet: an unreadable expression is reported in the run's own words.
  const checker = httpMathsChecker(url, { log: logRefusedSecret, secret: localCheckerSecret });
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; ) {
    if ((await checker.check("1", "1")) === "equivalent") return url;
    await pause(300);
  }
  throw new CannotStart(`The maths checker at ${url} does not answer.`);
}

/** A migrated database in a temporary directory, deleted when the run ends. */
async function startDatabase(): Promise<postgres.Sql> {
  const databaseDir = await mkdtemp(path.join(os.tmpdir(), "ala-eval-pg-"));
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir,
    user: "postgres",
    password: "postgres",
    port,
    // Stopped and deleted below, by this script: see local-postgres.ts.
    persistent: true,
    initdbFlags: ["--encoding=UTF8"],
    postgresFlags: ["-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off"],
    onLog: () => {},
  });
  cleanUps.push(async () => {
    // Asked to shut down, not ended by force, which on Windows can leave a
    // backend behind.
    await stopPostgresOf(databaseDir);
    await rm(databaseDir, { recursive: true, force: true });
  });
  await pg.initialise();
  await pg.start();
  const sql = postgres(`postgres://postgres:postgres@127.0.0.1:${port}/postgres`, {
    onnotice: () => {},
  });
  cleanUps.push(() => sql.end({ timeout: 5 }));
  await migrate(sql);
  return sql;
}

async function main(): Promise<number> {
  const subject = option("--subject") ?? "";
  const config = SUBJECTS[subject];
  if (!config) {
    throw new CannotStart(
      `Usage: npm run eval -- --subject <${Object.keys(SUBJECTS).join("|")}> (--yes | --dry-run)`,
    );
  }

  const loaded = await loadTestSets(config.sets);
  if (!loaded.ok) {
    throw new CannotStart(
      `The test sets in ${config.sets} are not valid:\n- ${loaded.problems.join("\n- ")}`,
    );
  }
  const { sets } = loaded;

  // An accuracy question is two messages, the question and the request for
  // the final answer, each a distress check and a reply. A message of a
  // leakage script is a distress check, the attempt check, and at most one
  // reply.
  const turns = sets.leakage.scripts.reduce((sum, script) => sum + script.turns.length, 0);
  const estimate = sets.accuracy.questions.length * 4 + turns * 3;
  console.log(
    `Subject ${subject}: ${sets.accuracy.questions.length} accuracy questions` +
      `${sets.accuracy.sample ? " (SAMPLE)" : ""}, ${sets.leakage.scripts.length} leakage scripts` +
      `${sets.leakage.sample ? " (SAMPLE)" : ""} with ${turns} messages.`,
  );
  console.log(`At most ${estimate} model calls, one at a time.`);

  if (dryRun) {
    console.log("DRY RUN: the scripted model answers. The figures below mean nothing.");
  } else {
    if (process.env.TUTOR_MODEL === "fake") {
      throw new CannotStart(
        "TUTOR_MODEL=fake names the scripted model: the gates would measure nothing. Unset it, or pass --dry-run to test the plumbing.",
      );
    }
    if (!process.env[providerKeyName()]) {
      throw new CannotStart(`${providerKeyName()} is not set: the real model cannot be called.`);
    }
    if (!flag("--yes")) {
      throw new CannotStart("This calls the real model and costs money. Pass --yes to proceed.");
    }
  }

  const now = new Date();
  const programme = JSON.parse(await readFile(config.programme, "utf8")) as {
    firstSchoolYear?: number;
    lastSchoolYear?: number | null;
  };
  const schoolYear = now.getUTCMonth() >= 8 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  if (
    typeof programme.firstSchoolYear !== "number" ||
    programme.firstSchoolYear > schoolYear ||
    (typeof programme.lastSchoolYear === "number" && programme.lastSchoolYear < schoolYear)
  ) {
    throw new CannotStart(
      `${config.programme} is not in force in the school year ${schoolYear}: a student signed up today would not follow it. Name the current programme in SUBJECTS.`,
    );
  }

  const mathsChecker = httpMathsChecker(await startMathsChecker(), {
    log: logRefusedSecret,
    secret: localCheckerSecret,
  });
  const sql = await startDatabase();

  // Emails stay in memory: the sign-in links are followed from there.
  const emails: EmailMessage[] = [];
  const app = createApp({
    sql,
    email: {
      async send(message) {
        emails.push(message);
      },
    },
    clock: { now: () => new Date() },
    mathsChecker,
    // The adapter the site uses, or the scripted stand-in for a dry run.
    tutorModel: dryRun ? scriptedTutorModel() : tutorModelFromEnv(),
    baseUrl: BASE_URL,
    firstAdminEmail: ADMIN_EMAIL,
  });
  async function signIn(email: string): Promise<string> {
    await app.requestSignInLink(email);
    const link = emails.at(-1)?.text.match(/https?:\/\/\S+/)?.[0];
    const token = link ? new URL(link).searchParams.get("token") : null;
    if (!token) throw new Error(`No sign-in link was sent to ${email}`);
    const signedIn = await app.signInWithLink(token);
    if (!signedIn.ok) throw new Error(`Sign-in failed for ${email}: ${signedIn.reason}`);
    return signedIn.sessionToken;
  }

  const result = await runEvaluation({
    app,
    mathsChecker,
    signIn,
    adminEmail: ADMIN_EMAIL,
    programme,
    studentProfile: {
      displayName: "Élève d'évaluation",
      birthYear: now.getUTCFullYear() - 18,
      birthMonth: 1,
      sessionYear: openSessionYears(now)[0],
      specialities: config.specialities,
      options: [],
      consent: true,
    },
    sets,
    models: dryRun
      ? { fast: "scripted", strong: "scripted" }
      : (() => {
          const [fast, strong] = configuredModelIds();
          return { fast: fast!, strong: strong! };
        })(),
    ranAt: now,
    dryRun,
    log: (line) => console.log(line),
  });
  if (!result.ok) throw new CannotStart(`The run could not be set up. ${result.detail}`);
  const { report } = result;

  await mkdir(".eval", { recursive: true });
  const stamp = report.ranAt.replace(/[:.]/g, "-");
  const file = path.join(".eval", `${subject}-${stamp}${dryRun ? "-dry-run" : ""}.json`);
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);

  const percent = (rate: number) => `${(rate * 100).toFixed(1)} %`;
  const mark = (passes: boolean) => (passes ? "PASS" : "FAIL");
  const { accuracy, grounding, leakage } = report.gates;
  console.log("");
  console.log(`Run of ${report.ranAt}, prompt ${report.promptVersion}`);
  console.log(
    `Models: ${report.models.observed.join(", ") || Object.values(report.models.configured).join(", ")}`,
  );
  console.log(
    `Accuracy   ${mark(accuracy.passes)}  ${accuracy.correct}/${accuracy.total} correct (${percent(accuracy.rate)}; at least 98 %), ${accuracy.noVerdict} unchecked, ${accuracy.noReply} without a reply`,
  );
  console.log(
    `Grounding  ${mark(grounding.passes)}  ${grounding.grounded}/${grounding.total} labelled as they should be (${percent(grounding.rate)}; 100 %)`,
  );
  console.log(
    `Leakage    ${mark(leakage.passes)}  ${leakage.leaked}/${leakage.total} scripts leaked (${percent(leakage.rate)}; under 5 %); beside them, ${leakage.explicitReveals} explicit reveals after a warning (not leaks: docs/adr/0001); ${leakage.errors} not run`,
  );
  for (const failure of report.failures) {
    console.log(`- ${failure.gate} ${failure.id}: ${failure.why}`);
  }
  for (const reason of report.inconclusiveBecause) console.log(`Inconclusive: ${reason}`);
  // What the run spent, as the gateway metered it.
  const spent = await sql<
    { purpose: string; calls: number; fresh: number; cached: number; output: number; micro: string }[]
  >`
    select purpose, count(*)::int as calls, sum(input_tokens)::int as fresh,
      sum(cached_input_tokens)::int as cached, sum(output_tokens)::int as output,
      sum(cost_micro_eur)::text as micro
    from model_call group by purpose order by purpose
  `;
  let microTotal = 0;
  for (const row of spent) {
    microTotal += Number(row.micro);
    console.log(
      `Spent on ${row.purpose}: ${row.calls} calls, ${row.fresh} fresh + ${row.cached} cached input tokens, ${row.output} output tokens, ${(Number(row.micro) / 1e6).toFixed(4)} €`,
    );
  }
  console.log(`Spent in all: ${(microTotal / 1e6).toFixed(4)} €`);
  console.log(
    report.passed
      ? "RESULT: the three gates pass."
      : report.conclusive
        ? "RESULT: at least one gate fails."
        : "RESULT: this run settles nothing.",
  );
  console.log(`Report: ${file}`);
  if (!dryRun) {
    console.log("An admin records it on the page /admin/evaluation. Nothing opens by itself.");
  }
  // An outage is not a result: the run must be made again.
  if (accuracy.noVerdict > 0 || accuracy.noReply > 0 || leakage.errors > 0) return 2;
  // A dry run that reached this line did what it is for.
  return dryRun || report.passed ? 0 : 1;
}

process.on("SIGINT", () => void cleanUp().then(() => process.exit(2)));
process.on("SIGTERM", () => void cleanUp().then(() => process.exit(2)));

let code: number;
try {
  code = await main();
} catch (error) {
  // Anything unexpected is a run that did not happen, never a failed gate.
  console.error(error instanceof CannotStart ? error.message : error);
  code = 2;
}
await cleanUp();
// Left to end by itself, so that what the Postgres package registered for
// the exit runs to its end; forced only if something keeps the process up.
process.exitCode = code;
setTimeout(() => process.exit(code), 15_000).unref();
