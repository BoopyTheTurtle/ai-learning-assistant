import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import type { TestProject } from "vitest/node";
import { createTemplate, dropTestDatabases } from "./template.ts";

declare module "vitest" {
  export interface ProvidedContext {
    postgresUrl: string;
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

/**
 * Starts one real Postgres server for the whole test run. Each test file gets
 * its own database on it, emptied before every test (see harness.ts). Set
 * TEST_DATABASE_URL to use an existing server instead.
 */
export default async function setup(project: TestProject) {
  const external = process.env.TEST_DATABASE_URL;
  if (external) {
    await dropTestDatabases(external);
    await createTemplate(external);
    project.provide("postgresUrl", external);
    return () => dropTestDatabases(external);
  }

  const databaseDir = await mkdtemp(path.join(os.tmpdir(), "ala-pg-"));
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir,
    user: "postgres",
    password: "postgres",
    port,
    persistent: false,
    // On Windows the default follows the system code page, which cannot
    // store every character a student may type.
    initdbFlags: ["--encoding=UTF8"],
    // Throwaway data: skipping disk syncs makes database creation fast.
    postgresFlags: [
      "-c", "fsync=off",
      "-c", "synchronous_commit=off",
      "-c", "full_page_writes=off",
    ],
    onLog: () => {},
  });
  await pg.initialise();
  await pg.start();
  const adminUrl = `postgres://postgres:postgres@127.0.0.1:${port}/postgres`;
  await createTemplate(adminUrl);
  project.provide(
    "postgresUrl",
    `postgres://postgres:postgres@127.0.0.1:${port}/postgres`,
  );

  return async () => {
    await pg.stop();
    await rm(databaseDir, { recursive: true, force: true });
  };
}
