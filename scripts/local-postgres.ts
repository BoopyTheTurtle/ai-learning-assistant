// Stopping the local Postgres of the development site for good.
//
// On Windows a process is ended by force, with its tree, and nothing it
// registered gets to run: Playwright ends `npm run dev` that way, and so does
// the embedded-postgres package with its own server. A backend process of
// Postgres can then outlive its postmaster and keep the port, and the next
// start fails. This module stops the server the proper way, and clears what
// an earlier run left behind.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const windows = process.platform === "win32";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The `pg_ctl` that comes with the embedded Postgres. */
async function pgCtl(): Promise<string> {
  const system = windows ? "windows" : os.platform();
  // The binaries are a dependency of embedded-postgres, not of this project.
  const require = createRequire(import.meta.resolve("embedded-postgres"));
  const entry = require.resolve(`@embedded-postgres/${system}-${os.arch()}`);
  const binaries = (await import(pathToFileURL(entry).href)) as { pg_ctl: string };
  return binaries.pg_ctl;
}

type Running = { pid: number; parent: number; command: string };

/** Every running process: its pid, its parent's, and its command line. */
export async function running(): Promise<Running[]> {
  const { stdout } = windows
    ? await run(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, ($_.CommandLine, $_.Name -ne $null)[0] }",
        ],
        { maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      )
    : await run("ps", ["-eo", "pid=,ppid=,args="], { maxBuffer: 16 * 1024 * 1024 });
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter((match) => match !== null)
    .map((match) => ({
      pid: Number(match[1]),
      parent: Number(match[2]),
      command: match[3] ?? "",
    }));
}

/** Text as paths compare in it: one kind of slash, and no case on Windows. */
const flattened = (text: string) => {
  const slashed = text.replaceAll("\\", "/");
  return windows ? slashed.toLowerCase() : slashed;
};

/** A path as it compares. */
const comparable = (file: string) => flattened(path.resolve(file));

const isPostgres = (command: string) => /(^|[\\/"\s])postgres(\.exe)?(["\s]|$)/i.test(command);

/**
 * The pid of the postmaster that last ran on the data directory, from its
 * `postmaster.pid`, provided the file names this very directory.
 */
function recordedPostmaster(databaseDir: string): number | null {
  const file = path.join(databaseDir, "postmaster.pid");
  if (!existsSync(file)) return null;
  const [pid, directory] = readFileSync(file, "utf8").split(/\r?\n/);
  if (!pid || !/^\d+$/.test(pid.trim()) || !directory) return null;
  return comparable(directory.trim()) === comparable(databaseDir) ? Number(pid) : null;
}

function kill(pid: number): void {
  try {
    if (windows) {
      execFileSync("taskkill", ["/pid", String(pid), "/F"], { stdio: "ignore" });
    } else {
      process.kill(pid, "SIGKILL");
    }
  } catch {
    // Already gone.
  }
}

/**
 * Stops the Postgres of the data directory, whether this process started it
 * or an earlier run left it: the postmaster named by the directory's own
 * `postmaster.pid`, asked to shut down and ended if it does not, and the
 * backends that postmaster left behind when it was ended by force. Nothing
 * else is touched: a pid that now belongs to another program is left alone.
 * Returns what it stopped, for the log.
 */
export async function stopPostgresOf(databaseDir: string): Promise<string[]> {
  const postmaster = recordedPostmaster(databaseDir);
  if (postmaster === null) return [];
  const stopped: string[] = [];
  const holder = (await running()).find((entry) => entry.pid === postmaster);
  // The postmaster itself, if the pid is still a Postgres on this directory.
  const alive =
    holder !== undefined &&
    isPostgres(holder.command) &&
    flattened(holder.command).includes(comparable(databaseDir));
  if (alive) {
    try {
      await run(await pgCtl(), ["stop", "-D", databaseDir, "-m", "fast", "-w", "-t", "20"], {
        windowsHide: true,
      });
    } catch {
      // It did not stop when asked: ended below.
    }
    stopped.push(`postmaster ${postmaster}`);
  }
  // A pid taken over by another program says nothing of its children.
  if (holder !== undefined && !alive) return stopped;
  for (let tries = 0; tries < 20; tries += 1) {
    const left: Running[] = (await running()).filter(
      (entry) =>
        isPostgres(entry.command) &&
        (entry.parent === postmaster || (alive && entry.pid === postmaster)),
    );
    if (left.length === 0) break;
    for (const entry of left) {
      if (tries === 0 && entry.pid !== postmaster) stopped.push(`backend ${entry.pid}`);
      kill(entry.pid);
    }
    await pause(250);
  }
  return stopped;
}
