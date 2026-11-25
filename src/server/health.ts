import type { App, AppDeps, HealthPart } from "./app.ts";

// The uptime check's question: does each part the site needs answer? It
// reads no table and returns no data, only one word per part.

type HealthOperations = Pick<App, "health">;

const TIMEOUT_MS = 3000;

/** The same expression on both sides: any working checker says equivalent. */
const PROBE = "2*x+1";

/**
 * Whether `work` settles to true within the time limit. Past it, `giveUp`
 * runs, so that a hung part does not keep what the probe took from it.
 */
async function answersInTime(
  work: Promise<boolean>,
  giveUp: () => void = () => {},
): Promise<HealthPart> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), TIMEOUT_MS);
  });
  try {
    const answer = await Promise.race([work.catch(() => false), late]);
    if (answer === "late") giveUp();
    return answer === true ? "ok" : "down";
  } finally {
    clearTimeout(timer);
  }
}

export function healthOperations({ sql, mathsChecker }: AppDeps): HealthOperations {
  return {
    async health() {
      // A query that hangs is cancelled, so probes repeated during an outage
      // cannot pin every connection of the pool. The checker's own client
      // gives up on its own time limit.
      const query = sql<{ one: number }[]>`select 1 as one`;
      const [database, checker] = await Promise.all([
        answersInTime(
          query.then(([row]) => row?.one === 1),
          () => void query.cancel(),
        ),
        answersInTime(
          mathsChecker.check(PROBE, PROBE).then((outcome) => outcome === "equivalent"),
        ),
      ]);
      return {
        healthy: database === "ok" && checker === "ok",
        parts: { database, mathsChecker: checker },
      };
    },
  };
}
