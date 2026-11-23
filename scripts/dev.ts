// Starts the development site. Without DATABASE_URL it runs a local Postgres
// from the embedded-postgres package, stored under .data/, and migrates it.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { migrate } from "../src/server/migrate.ts";

const port = process.env.PORT ?? "3000";
let databaseUrl = process.env.DATABASE_URL;
let stopDatabase = async () => {};

if (!databaseUrl) {
  const databaseDir = path.resolve(process.env.DEV_PG_DIR ?? ".data/pg");
  const pgPort = Number(process.env.DEV_PG_PORT ?? 54329);
  const fresh = !existsSync(path.join(databaseDir, "PG_VERSION"));
  const pg = new EmbeddedPostgres({
    databaseDir,
    user: "postgres",
    password: "postgres",
    port: pgPort,
    persistent: true,
    onLog: () => {},
  });
  if (fresh) await pg.initialise();
  await pg.start();
  if (fresh) await pg.createDatabase("app");
  stopDatabase = () => pg.stop();
  databaseUrl = `postgres://postgres:postgres@127.0.0.1:${pgPort}/app`;
}

const sql = postgres(databaseUrl, { onnotice: () => {} });
await migrate(sql);
await sql.end();

const next = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "-p", port],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      BASE_URL: process.env.BASE_URL || `http://localhost:${port}`,
      EMAIL_TRANSPORT: process.env.EMAIL_TRANSPORT || "file",
    },
  },
);

let stopping = false;
async function shutdown(code: number) {
  if (stopping) return;
  stopping = true;
  next.kill();
  await stopDatabase();
  process.exit(code);
}
next.on("exit", (code) => void shutdown(code ?? 0));
process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));
