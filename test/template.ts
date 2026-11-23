import postgres from "postgres";
import { migrate } from "../src/server/migrate.ts";

/** A migrated database that each test copies to get its own. */
export const TEMPLATE_DATABASE = "ala_test_template";

/** Builds the template afresh on the server at `adminUrl`. */
export async function createTemplate(adminUrl: string): Promise<void> {
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${TEMPLATE_DATABASE}`);
  await admin.unsafe(`create database ${TEMPLATE_DATABASE}`);
  await admin.end();

  const url = new URL(adminUrl);
  url.pathname = `/${TEMPLATE_DATABASE}`;
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
  await migrate(sql);
  // Postgres refuses to copy a template that still has a connection open.
  await sql.end();
}

/** Drops the databases that test files created on the server. */
export async function dropTestDatabases(adminUrl: string): Promise<void> {
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  const rows = await admin<{ datname: string }[]>`
    select datname from pg_database where datname ~ '^t_[0-9a-f]{16}$'
  `;
  for (const row of rows) {
    await admin.unsafe(`drop database if exists ${row.datname} with (force)`);
  }
  await admin.end();
}
