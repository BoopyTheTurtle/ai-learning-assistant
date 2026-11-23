import { cookies } from "next/headers";

const COOKIE = "flash";
/** Long enough to survive the redirect, short enough to be gone soon after. */
const MAX_AGE_SECONDS = 60;
const MAX_PROBLEMS = 10;
const MAX_PROBLEM_LENGTH = 300;
/** A cookie holds about 4 kB once encoded; stay well under. */
const MAX_ENCODED_LENGTH = 3000;

/** The problems a server action found, and how many more were left out. */
export type Flash = { problems: string[]; more: number };

const encodedLength = (flash: Flash) =>
  encodeURIComponent(JSON.stringify(flash)).length;

/**
 * Keeps the problems of a refused upload or edit for the page shown next.
 * They travel in a short-lived cookie, never in the address: a page must
 * not print text taken from its query string. Call from a server action.
 */
export async function writeProblems(problems: string[]): Promise<void> {
  const kept = problems
    .slice(0, MAX_PROBLEMS)
    .map((problem) => problem.slice(0, MAX_PROBLEM_LENGTH));
  const flash = (): Flash => ({ problems: kept, more: problems.length - kept.length });
  while (kept.length > 0 && encodedLength(flash()) > MAX_ENCODED_LENGTH) kept.pop();
  (await cookies()).set(COOKIE, JSON.stringify(flash()), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/review",
    maxAge: MAX_AGE_SECONDS,
  });
}

/** The problems kept by the last refused action, if they are still fresh. */
export async function readProblems(): Promise<Flash | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  try {
    const flash: unknown = JSON.parse(raw);
    if (typeof flash !== "object" || flash === null) return null;
    const { problems, more } = flash as Record<string, unknown>;
    if (
      !Array.isArray(problems) ||
      problems.length > MAX_PROBLEMS ||
      !problems.every((problem) => typeof problem === "string")
    ) {
      return null;
    }
    return {
      problems: problems.map((problem) => problem.slice(0, MAX_PROBLEM_LENGTH)),
      more: Number.isInteger(more) && (more as number) > 0 ? (more as number) : 0,
    };
  } catch {
    return null;
  }
}
