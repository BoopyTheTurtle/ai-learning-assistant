export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
};

/** Sends email. Faked in tests; the transport is chosen at deployment. */
export type EmailSender = {
  send(message: EmailMessage): Promise<void>;
};

/** The source of the current time. Faked in tests. */
export type Clock = {
  now(): Date;
};

/**
 * - `equivalent` / `different`: a verdict.
 * - `unparseable`: the student's expression is outside the accepted syntax.
 * - `timeout` / `unavailable`: no verdict; never a wrong answer.
 */
export type MathsOutcome =
  | "equivalent"
  | "different"
  | "unparseable"
  | "timeout"
  | "unavailable";

/** Says whether two maths expressions are equal. Faked in tests. */
export type MathsChecker = {
  check(student: string, expected: string): Promise<MathsOutcome>;
};
