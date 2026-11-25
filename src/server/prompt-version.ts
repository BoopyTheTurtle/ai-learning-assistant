import {
  DISTRESS_CHECK_MAX_TOKENS,
  DISTRESS_CHECK_SYSTEM,
  DISTRESS_CONTEXT_MESSAGES,
} from "./distress.ts";
import {
  ASK_BEFORE_SOLUTION,
  ASK_FOR_ATTEMPT,
  ATTEMPT_CHECK_MAX_TOKENS,
  ATTEMPT_CHECK_SYSTEM,
  EXERCISE_MATCH_MAX_TOKENS,
  EXERCISE_MATCH_SYSTEM,
  LEVEL_INSTRUCTIONS,
  MIN_STATEMENT_WORDS,
  STATEMENT_OVERLAP,
} from "./tutor-ladder.ts";
import {
  cachedSystem,
  ESSAY_MAX_TOKENS,
  FEEDBACK_CAP_NOTE,
  HORS_PROGRAMME_POINTER,
  MAX_MESSAGE,
  PROMPT_VERSION,
  promptVersionOf,
  REPLY_MAX_TOKENS,
  tutorContext,
  TUTOR_SYSTEM,
} from "./tutor-prompt.ts";
import { RETRIEVAL_PARAMETERS } from "./tutor-retrieval.ts";
import { CONVERSATION_PARAMETERS } from "./tutor.ts";

// The version of everything that shapes a request to the model, or what the
// student reads of its reply. An evaluation run holds for this version and
// no other: the admin page says when the two differ.

/**
 * Every text and number the version is made of, in a fixed order: the
 * prompts, the layout of the context the server writes (shown on a sample
 * that uses every part of it), the server's fixed replies, the token caps,
 * and the parameters of the lookup and of the conversation.
 */
export function promptInputs(): string[] {
  const candidates = [{ code: "X.1", wording: "Notion", ancestors: ["Partie", "Chapitre"] }];
  const excerpts = [{ nodes: ["X.1"], text: "Extrait" }];
  return [
    TUTOR_SYSTEM,
    ATTEMPT_CHECK_SYSTEM,
    DISTRESS_CHECK_SYSTEM,
    EXERCISE_MATCH_SYSTEM,
    ...Object.values(LEVEL_INSTRUCTIONS),
    // The layout: a new help level, a repeated one, a solution already shown,
    // nothing found, and the outline of a programme.
    tutorContext({
      candidates,
      excerpts,
      exercise: "Énoncé",
      help: { level: 4, repeated: false, solution: "Solution" },
    }),
    tutorContext({ candidates, excerpts: [], exercise: "Énoncé", help: { level: 2, repeated: true } }),
    tutorContext({ candidates, excerpts, exercise: "Énoncé", shownSolution: "Solution" }),
    tutorContext({ candidates: [], excerpts: [] }),
    cachedSystem({ title: "Programme", outline: [{ code: "X", wording: "Partie", depth: 0 }] }),
    ASK_FOR_ATTEMPT,
    ASK_BEFORE_SOLUTION,
    HORS_PROGRAMME_POINTER,
    FEEDBACK_CAP_NOTE,
    JSON.stringify({
      maxMessage: MAX_MESSAGE,
      replyMaxTokens: REPLY_MAX_TOKENS,
      essayMaxTokens: ESSAY_MAX_TOKENS,
      attemptCheckMaxTokens: ATTEMPT_CHECK_MAX_TOKENS,
      distressCheckMaxTokens: DISTRESS_CHECK_MAX_TOKENS,
      exerciseMatchMaxTokens: EXERCISE_MATCH_MAX_TOKENS,
      distressContextMessages: DISTRESS_CONTEXT_MESSAGES,
      minStatementWords: MIN_STATEMENT_WORDS,
      statementOverlap: STATEMENT_OVERLAP,
    }),
    JSON.stringify(RETRIEVAL_PARAMETERS),
    JSON.stringify(CONVERSATION_PARAMETERS),
  ];
}

/** `v<PROMPT_VERSION>-<hash>`: the hand-kept number, and a hash of `promptInputs`. */
export const promptVersion = (): string => promptVersionOf(PROMPT_VERSION, promptInputs());
