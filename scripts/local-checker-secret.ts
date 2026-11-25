// The secret the development scripts share with the maths checker they
// start or call: MATHS_CHECKER_SECRET when set (needed for a checker named
// by MATHS_CHECKER_URL), else a fixed one for a checker that listens on this
// machine only. Production sets its own.
export const localCheckerSecret =
  process.env.MATHS_CHECKER_SECRET || "local-development-checker-secret";

/**
 * A log for the scripts' quiet checker clients: silent, except when the
 * checker refuses the secret, which would otherwise pass for an outage.
 */
export const logRefusedSecret = (line: string) => {
  if (line.includes("MATHS_CHECKER_SECRET")) console.error(line);
};
