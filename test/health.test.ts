import { createServer, type AddressInfo, type Socket } from "node:net";
import postgres, { type Sql } from "postgres";
import { afterEach, expect, test } from "vitest";
import { createApp } from "../src/server/app.ts";
import type { MathsChecker } from "../src/server/ports.ts";
import { createTestApp, type TestApp } from "./harness.ts";

// What the uptime check asks of the site: does the database answer, and does
// the maths checker give a verdict, each within 3 seconds.

let t: TestApp | undefined;

afterEach(async () => {
  await t?.close();
  t = undefined;
});

test("with the database and the maths checker answering, the site is healthy", async () => {
  t = await createTestApp();

  expect(await t.app.health()).toEqual({
    healthy: true,
    parts: { database: "ok", mathsChecker: "ok" },
  });
});

test("a maths checker that does not answer in time makes the site unhealthy", async () => {
  t = await createTestApp();
  const release = t.mathsChecker.hold();

  const started = Date.now();
  const health = await t.app.health();
  release();

  expect(health).toEqual({ healthy: false, parts: { database: "ok", mathsChecker: "down" } });
  expect(Date.now() - started).toBeLessThan(4500);
});

/** The app on the given database, with the given maths checker. */
function appOn(sql: Sql, mathsChecker: MathsChecker) {
  return createApp({
    sql,
    email: { send: async () => {} },
    clock: { now: () => new Date("2027-01-18T08:00:00Z") },
    mathsChecker,
    tutorModel: {
      async *reply() {
        throw new Error("The health check asks the model nothing");
      },
    },
    baseUrl: "https://app.test",
  });
}

/** The app on a database nobody listens on. */
const appWithoutDatabase = (mathsChecker: MathsChecker) =>
  appOn(postgres("postgres://nobody:nothing@127.0.0.1:1/none", { connect_timeout: 2 }), mathsChecker);

test("a database that does not answer makes the site unhealthy", async () => {
  const app = appWithoutDatabase({ check: async (a, b) => (a === b ? "equivalent" : "different") });

  expect(await app.health()).toEqual({
    healthy: false,
    parts: { database: "down", mathsChecker: "ok" },
  });
});

test("a maths checker with no verdict makes the site unhealthy, and both parts can be down", async () => {
  const app = appWithoutDatabase({ check: async () => "unavailable" });

  expect(await app.health()).toEqual({
    healthy: false,
    parts: { database: "down", mathsChecker: "down" },
  });
});

test("a database that accepts the connection and never answers is down after 3 seconds", async () => {
  // A socket that takes the connection and says nothing, as a hung server would.
  const sockets: Socket[] = [];
  const silent = createServer((socket) => void sockets.push(socket));
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  const { port } = silent.address() as AddressInfo;
  const sql = postgres(`postgres://nobody:nothing@127.0.0.1:${port}/none`, { connect_timeout: 30 });
  const app = appOn(sql, { check: async (a, b) => (a === b ? "equivalent" : "different") });

  const started = Date.now();
  const health = await app.health();

  expect(health).toEqual({ healthy: false, parts: { database: "down", mathsChecker: "ok" } });
  expect(Date.now() - started).toBeLessThan(4500);
  for (const socket of sockets) socket.destroy();
  silent.close();
  await sql.end({ timeout: 0 });
});

test("a maths checker that answers wrongly is down: the probe expects equivalent", async () => {
  const app = appWithoutDatabase({ check: async () => "different" });

  expect((await app.health()).parts.mathsChecker).toBe("down");
});
