// Stops what `scripts/dev.ts` started once that script is gone.
//
// The dev script stops its Postgres and its maths checker when it ends. It
// cannot when it is ended by force, as Playwright ends its web server on
// Windows: no handler runs. This watchdog outlives it: started with
// `--detach`, it starts itself again as a process of its own and leaves at
// once, so that the copy has no living parent and is not ended with the dev
// script's tree. The copy waits for the dev script to disappear, then stops
// the Postgres of the data directory and the maths checker.
//
//   node scripts/dev-watchdog.ts [--detach] <dev pid> <data directory or -> <checker pid or 0>
import { execFileSync, spawn } from "node:child_process";
import { running, stopPostgresOf } from "./local-postgres.ts";

const args = process.argv.slice(2);

if (args[0] === "--detach") {
  spawn(process.execPath, [process.argv[1]!, ...args.slice(1)], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  }).unref();
  process.exit(0);
}

const [devPid, databaseDir, checkerPid] = [Number(args[0]), args[1] ?? "-", Number(args[2])];

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

if (Number.isInteger(devPid) && devPid > 0) {
  while (alive(devPid)) await new Promise((resolve) => setTimeout(resolve, 500));

  if (databaseDir !== "-") await stopPostgresOf(databaseDir).catch(() => {});
  // Only if the pid is still the checker: it may have gone to another program.
  const checker = (await running().catch(() => [])).find(
    (entry) => entry.pid === checkerPid && entry.command.includes("maths_checker"),
  );
  if (checker) {
    try {
      if (process.platform === "win32") {
        // With its tree: the virtualenv's python starts the real one.
        execFileSync("taskkill", ["/pid", String(checkerPid), "/T", "/F"], {
          stdio: "ignore",
        });
      } else {
        process.kill(checkerPid);
      }
    } catch {
      // Already gone.
    }
  }
}
