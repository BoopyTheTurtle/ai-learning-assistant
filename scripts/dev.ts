// Starts the development site. Without DATABASE_URL it runs a local Postgres
// from the embedded-postgres package, stored under .data/, and migrates it.
// Without MATHS_CHECKER_URL it runs the maths checker from its virtualenv.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { migrate } from "../src/server/migrate.ts";
import { localCheckerSecret } from "./local-checker-secret.ts";
import { stopPostgresOf } from "./local-postgres.ts";

const port = process.env.PORT ?? "3000";
let databaseUrl = process.env.DATABASE_URL;
let stopDatabase = async () => {};
let stopMathsChecker = () => {};
let next: ChildProcess | undefined;
let localDatabase = false;
let checkerPid = 0;

// Registered before anything starts, so that Ctrl-C during start-up stops
// whatever is already running.
let stopping = false;
async function shutdown(code: number): Promise<never> {
  if (!stopping) {
    stopping = true;
    next?.kill();
    stopMathsChecker();
    await stopDatabase().catch(() => {});
  }
  process.exit(code);
}
process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

/** Stops what has started and ends with the message. */
function fail(message: string): Promise<never> {
  console.error(message);
  return shutdown(1);
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const databaseDir = path.resolve(process.env.DEV_PG_DIR ?? ".data/pg");
if (!databaseUrl) {
  const pgPort = Number(process.env.DEV_PG_PORT ?? 54329);
  const fresh = !existsSync(path.join(databaseDir, "PG_VERSION"));
  const pg = new EmbeddedPostgres({
    databaseDir,
    user: "postgres",
    password: "postgres",
    port: pgPort,
    persistent: true,
    // On Windows the default follows the system code page, which cannot
    // store every character a student may type. Applies to a new directory.
    initdbFlags: ["--encoding=UTF8"],
    onLog: () => {},
  });
  if (fresh) await pg.initialise();
  // An earlier run that was ended by force may have left its server, or
  // part of it, on the directory and on the port.
  const left = await stopPostgresOf(databaseDir);
  if (left.length > 0) {
    console.warn(`Stopped what an earlier run left of the local database: ${left.join(", ")}.`);
  }
  // Asked to shut down, not ended by force as the package does on Windows,
  // which can leave a backend behind holding the port.
  stopDatabase = async () => {
    await stopPostgresOf(databaseDir);
  };
  localDatabase = true;
  await pg.start();
  if (fresh) await pg.createDatabase("app");
  databaseUrl = `postgres://postgres:postgres@127.0.0.1:${pgPort}/app`;
}

const sql = postgres(databaseUrl, { onnotice: () => {} });
const [encoding] = await sql<{ server_encoding: string }[]>`show server_encoding`;
if (encoding?.server_encoding !== "UTF8") {
  await sql.end();
  // A directory created before the script asked for UTF8 keeps its encoding,
  // and refuses characters a student may type. Deleting data is the
  // developer's decision, never the script's.
  await fail(
    process.env.DATABASE_URL
      ? `The database is encoded in ${encoding?.server_encoding}, not UTF8. Use a database created with encoding UTF8.`
      : `The local database in ${databaseDir} is encoded in ${encoding?.server_encoding}, not UTF8. Stop, delete that directory, and start again: it will be created in UTF8. Its data will be lost.`,
  );
}
await migrate(sql);
await sql.end();

let mathsCheckerUrl = process.env.MATHS_CHECKER_URL;

/** Ends a child and the processes it started, which Windows would orphan. */
function stopTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
      return;
    } catch {
      // Already gone, or taskkill is missing: fall through.
    }
  }
  child.kill();
}

async function answers(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/check`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${localCheckerSecret}`,
      },
      body: JSON.stringify({ student: "1", expected: "1" }),
      signal: AbortSignal.timeout(5000),
    });
    if (response.status !== 200) return false;
    // Another program on the port would not say this.
    const reply = (await response.json()) as { outcome?: unknown };
    return reply.outcome === "equivalent";
  } catch {
    return false;
  }
}

/** Listens on the port for an instant: resolves with the port it got. */
function listenOn(wanted: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(wanted, "127.0.0.1", () => {
      const address = server.address();
      const got = typeof address === "object" && address ? address.port : wanted;
      server.close(() => resolve(got));
    });
  });
}

if (!mathsCheckerUrl) {
  const serviceDir = path.resolve("maths-checker");
  const python = path.join(
    serviceDir,
    ".venv",
    ...(process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]),
  );
  if (existsSync(python)) {
    // A port named in the environment is used as given, and must be free.
    // The default gives way to a free port when another program holds it.
    const named = process.env.MATHS_CHECKER_PORT;
    const checkerPort = named ?? String(await listenOn(8100).catch(() => listenOn(0)));
    if (named && !(await listenOn(Number(named)).then(() => true, () => false))) {
      await fail(
        `Port ${named} (MATHS_CHECKER_PORT) is already in use, perhaps by a maths checker left over from an earlier run. Stop that process or name another port.`,
      );
    }
    if (!named && checkerPort !== "8100") {
      console.warn(`Port 8100 is taken: the maths checker uses ${checkerPort}.`);
    }

    const url = `http://127.0.0.1:${checkerPort}`;
    const service = spawn(
      python,
      ["-m", "uvicorn", "maths_checker.app:app", "--port", checkerPort, "--log-level", "warning"],
      {
        cwd: serviceDir,
        stdio: "inherit",
        env: { ...process.env, MATHS_CHECKER_SECRET: localCheckerSecret },
      },
    );
    // Why our own child is no longer running, once it is not.
    const child = { gone: null as string | null };
    service.on("error", (error) => {
      child.gone = `could not be started (${error.message})`;
    });
    service.on("exit", (code) => {
      child.gone ??= `exited with code ${code}`;
      // Once the site is up, a checker that dies must not die silently.
      if (mathsCheckerUrl && !stopping) {
        console.error(
          `The maths checker on port ${checkerPort} ${child.gone}: maths answers are now refused as "unavailable". Restart npm run dev.`,
        );
      }
    });
    stopMathsChecker = () => stopTree(service);
    checkerPid = service.pid ?? 0;

    const deadline = Date.now() + 60_000;
    let ready = false;
    while (!ready && child.gone === null && Date.now() < deadline) {
      ready = await answers(url);
      if (!ready) await pause(300);
    }
    // An answer proves a checker listens there, not that it is ours: one
    // left over from an earlier run answers the same, while ours fails to
    // bind and exits a moment later.
    if (ready) await pause(1000);
    if (child.gone !== null) {
      await fail(
        ready
          ? `The maths checker ${child.gone}, yet port ${checkerPort} answers: another process holds that port, perhaps a maths checker left over from an earlier run. Stop it, or name another port with MATHS_CHECKER_PORT.`
          : `The maths checker ${child.gone} before answering on port ${checkerPort}. Check maths-checker/.venv (see maths-checker/README.md).`,
      );
    }
    if (!ready) {
      await fail(`The maths checker did not answer on port ${checkerPort} within a minute.`);
    }
    mathsCheckerUrl = url;
  } else {
    console.warn(
      "No maths-checker/.venv: the maths checker is not started, and maths answers will be refused as \"unavailable\". See maths-checker/README.md.",
    );
  }
}

// Should this script be ended by force, nothing above gets to stop what it
// started: a watchdog of its own does, once this process is gone.
if (localDatabase || checkerPid > 0) {
  spawn(
    process.execPath,
    [
      path.resolve("scripts/dev-watchdog.ts"),
      "--detach",
      String(process.pid),
      localDatabase ? databaseDir : "-",
      String(checkerPid),
    ],
    { stdio: "ignore", windowsHide: true },
  ).unref();
}

next = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "-p", port],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      BASE_URL: process.env.BASE_URL || `http://localhost:${port}`,
      EMAIL_TRANSPORT: process.env.EMAIL_TRANSPORT || "file",
      MATHS_CHECKER_URL: mathsCheckerUrl ?? "",
      MATHS_CHECKER_SECRET: localCheckerSecret,
    },
  },
);
next.on("error", (error) => void fail(`Next.js could not be started: ${error.message}`));
next.on("exit", (code) => void shutdown(code ?? 0));
