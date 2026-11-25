// Fills the local development database with what a student needs to try
// the site: staff, the signed-off maths programme, its exam rules, a few
// approved exercises, the distress wording, and a tutor budget.
//
//   npm run dev          first, so the database runs and is migrated
//   npm run demo:seed    then, in another terminal
//
// It goes through the server interface, like a page would. Development only:
// it refuses NODE_ENV=production and a database that already holds a programme.
import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { httpMathsChecker } from "../src/server/adapters/http-maths-checker.ts";
import { scriptedTutorModel } from "../src/server/adapters/scripted-tutor-model.ts";
import { createApp } from "../src/server/app.ts";
import type { EmailMessage } from "../src/server/ports.ts";
import { localCheckerSecret, logRefusedSecret } from "./local-checker-secret.ts";

const ADMIN = "demo-admin@example.test";
const REVIEWER = "demo-reviewer@example.test";

if (process.env.NODE_ENV === "production") {
  console.error("demo:seed is for the development database only.");
  process.exit(2);
}

const databaseUrl =
  process.env.DATABASE_URL ??
  `postgres://postgres:postgres@127.0.0.1:${process.env.DEV_PG_PORT ?? 54329}/app`;
const sql = postgres(databaseUrl, { onnotice: () => {}, max: 4 });

const emails: EmailMessage[] = [];
const app = createApp({
  sql,
  email: {
    async send(message) {
      emails.push(message);
    },
  },
  clock: { now: () => new Date() },
  mathsChecker: httpMathsChecker(
    process.env.MATHS_CHECKER_URL || `http://127.0.0.1:${process.env.MATHS_CHECKER_PORT ?? 8100}`,
    { log: logRefusedSecret, secret: localCheckerSecret },
  ),
  // Seeding asks the model nothing.
  tutorModel: scriptedTutorModel(),
  baseUrl: "http://localhost:3000",
  firstAdminEmail: ADMIN,
});

function must<T extends { ok: boolean }>(result: T, what: string): Extract<T, { ok: true }> {
  if (!result.ok) {
    const reason = "reason" in result ? String(result.reason) : "refused";
    throw new Error(`${what}: ${reason}`);
  }
  return result as Extract<T, { ok: true }>;
}

async function signIn(email: string): Promise<string> {
  await app.requestSignInLink(email);
  const link = emails.at(-1)?.text.match(/https?:\/\/\S+/)?.[0];
  const token = link ? new URL(link).searchParams.get("token") : null;
  if (!token) throw new Error(`No sign-in link was sent to ${email}`);
  return must(await app.signInWithLink(token), `Signing in ${email}`).sessionToken;
}

const json = async (file: string): Promise<unknown> => JSON.parse(await readFile(file, "utf8"));

try {
  const admin = await signIn(ADMIN);
  const listed = must(await app.listProgrammes(admin), `Reading the programmes as ${ADMIN}`);
  if (listed.programmes.length > 0) {
    console.log("The database already holds a programme: nothing to do.");
  } else {
    // Sign-up is by invitation until an admin opens it; the demo opens it so
    // that any address can try the site.
    must(await app.setSignUpMode(admin, "open"), "Opening sign-up");
    const reviewer = await signIn(REVIEWER);
    must(await app.setRole(admin, REVIEWER, "reviewer"), "Naming the reviewer");
    must(
      await app.setUsageSettings(admin, { monthlyCeilingEuros: 5, tutorMessagesPerDay: 30 }),
      "Setting the tutor budget",
    );
    const wording = must(await app.distressWording(reviewer), "Reading the distress wording");
    if (wording.pending) {
      must(
        await app.approveDistressWording(reviewer, wording.pending.version),
        "Approving the distress wording",
      );
    }
    const loaded = must(
      await app.loadProgramme(
        admin,
        await json("sources/bo/maths-specialite-terminale-2019/programme.json"),
      ),
      "Loading the programme",
    );
    must(await app.signOffProgramme(reviewer, loaded.id), "Signing off the programme");
    must(
      await app.saveExamSpecs(admin, await json("sources/exams/session-2027.json")),
      "Saving the exam rules",
    );
    must(
      await app.importItems(admin, await json("sources/eval/maths/exercises.json")),
      "Importing the exercises",
    );
    // The draft checks run after the import; give them a moment.
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const items = must(
      await app.listItems(reviewer, { programmeId: loaded.id }),
      "Listing the exercises",
    );
    let approved = 0;
    for (const item of items.items) {
      const review = await app.reviewItem(reviewer, item.id, {
        action: "approve",
        version: item.latest.version,
        confirmDuplicate: true,
      });
      if (review.ok) approved += 1;
      else console.warn(`Not approved: ${item.ref} (${review.reason}).`);
    }
    console.log(
      `Seeded: programme signed off, exam rules, ${approved} of ${items.items.length} exercises approved, tutor budget 5 € a month.`,
    );
  }
  console.log(
    `Staff: ${ADMIN} (admin) and ${REVIEWER} (reviewer). Sign in at http://localhost:3000 with any address; the link lands in .outbox/emails.jsonl.`,
  );
} finally {
  await sql.end();
}
