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

/**
 * `fast`: the cheaper model, for chat, hints, and the server's checks.
 * `strong`: the one for feedback on a substantial piece of the student's own
 * writing, and on exam-format tasks.
 */
export type ModelTier = "fast" | "strong";

/**
 * What a call to the model is for. The gateway records it; an adapter may
 * read it but must not change what it sends because of it.
 */
export type ModelPurpose =
  | "explanation"
  | "essay-feedback"
  | "attempt-check"
  | "distress-check"
  | "exercise-match";

export type ModelRequest = {
  tier: ModelTier;
  purpose: ModelPurpose;
  /** The fixed part of the prompt: the same text at every call, cached. */
  system: string;
  /** What the server looked up for this request: never cached. */
  context: string;
  /** The exchange so far, oldest first; the last message is the student's. */
  messages: { role: "user" | "assistant"; content: string }[];
  maxOutputTokens: number;
};

/** Euros per million tokens, by kind of token. */
export type ModelPrice = {
  input: number;
  output: number;
  cachedInput: number;
  cacheWrite: number;
};

export type ModelUsage = {
  /** Input tokens billed at the full price. */
  inputTokens: number;
  outputTokens: number;
  /** Input tokens read from the prompt cache. */
  cachedInputTokens: number;
  /** Input tokens written to the prompt cache. */
  cacheWriteTokens: number;
};

/**
 * - `text`: the next piece of the reply.
 * - `end`: the reply is complete; always the last event of a call that worked.
 * - `failed`: no reply, or not a whole one; always the last event. `refused`
 *   when the provider declined to answer, `unavailable` for anything else.
 */
export type ModelEvent =
  | { type: "text"; text: string }
  | { type: "end"; model: string; usage: ModelUsage }
  | {
      type: "failed";
      reason: "unavailable" | "refused";
      model?: string;
      usage?: ModelUsage;
    };

/**
 * The AI model behind the tutor: one streaming call. Faked in tests. Only the
 * model gateway calls it. It never throws: a failure is its last event.
 */
export type TutorModel = {
  /**
   * The provider's prices per tier, in euros per million tokens. Without
   * them the gateway uses its own table.
   */
  prices?: Record<ModelTier, ModelPrice>;
  /**
   * `call.signal` cancels the call when the one who asked has gone away:
   * the stream then ends with a failure, like any other call cut short.
   */
  reply(request: ModelRequest, call?: { signal?: AbortSignal }): AsyncIterable<ModelEvent>;
};
