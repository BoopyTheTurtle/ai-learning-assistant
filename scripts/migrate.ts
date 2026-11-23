// Applies pending migrations to the database named by DATABASE_URL.
import postgres from "postgres";
import { migrate } from "../src/server/migrate.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL first.");
  process.exit(1);
}

const sql = postgres(url, { onnotice: () => {} });
await migrate(sql);
await sql.end();
console.log("Migrations applied.");
