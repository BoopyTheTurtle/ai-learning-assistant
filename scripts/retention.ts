// Runs the retention job once against the database named by DATABASE_URL:
// the 90-day purge of tutor conversations, the deletion of accounts whose
// sign-up was never finished, and the inactivity warning and deletion.
// Schedule it once a day. It needs the same environment as the site:
// DATABASE_URL, BASE_URL, and EMAIL_TRANSPORT.
import postgres from "postgres";
import { createJobs } from "../src/server/jobs.ts";
import { emailFromEnv } from "../src/server/runtime.ts";

const url = process.env.DATABASE_URL;
const baseUrl = process.env.BASE_URL;
if (!url || !baseUrl) {
  console.error("Set DATABASE_URL and BASE_URL first.");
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
  const report = await jobs.runRetention();
  // Counts only: no address is printed.
  console.log(JSON.stringify(report));
  // One line an operator cannot miss when something needs a look.
  if (report.ran && (report.warningsFailed > 0 || report.failed > 0)) {
    console.error(
      `retention: ${report.warningsFailed} inactivity warning(s) could not be sent and ${report.failed} account deletion(s) failed; they are tried again at the next run.`,
    );
  }
} finally {
  await sql.end();
}
