// Removes the student accounts of the addresses given, for the operator: the
// testers' accounts on the eve of the alpha (docs/operations.md). Reviewers
// and admins are kept. On the server:
//
//   docker compose run --rm --no-deps app node scripts/remove-accounts.ts a@x.fr b@y.fr
//
// It needs DATABASE_URL, BASE_URL, and EMAIL_TRANSPORT, like the retention
// job, and prints what it did as JSON. It exits 1 when any removal failed.
import postgres from "postgres";
import { createJobs } from "../src/server/jobs.ts";
import { emailFromEnv } from "../src/server/runtime.ts";

const url = process.env.DATABASE_URL;
const baseUrl = process.env.BASE_URL;
const addresses = process.argv.slice(2);
if (!url || !baseUrl) {
  console.error("Set DATABASE_URL and BASE_URL first.");
  process.exit(1);
}
if (addresses.length === 0) {
  console.error("Name the addresses whose student accounts to remove.");
  process.exit(1);
}

const sql = postgres(url, { onnotice: () => {} });
try {
  const jobs = createJobs({
    sql,
    clock: { now: () => new Date() },
    email: emailFromEnv(),
    baseUrl: baseUrl.replace(/\/$/, ""),
  });
  const report = await jobs.removeStudentAccounts(addresses);
  console.log(JSON.stringify(report, null, 2));
  if (report.failed.length > 0) process.exitCode = 1;
} finally {
  await sql.end();
}
