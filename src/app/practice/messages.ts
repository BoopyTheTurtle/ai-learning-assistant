import type { SubmitAnswerResult } from "../../server/app.ts";

/** Why a confidence or an answer was not taken, as the pages name it. */
export type PracticeRefusal =
  | Extract<SubmitAnswerResult, { ok: false }>["reason"]
  | "invalid-confidence";

export const practiceErrors: Partial<Record<PracticeRefusal, string>> = {
  "confidence-required": "Indique d'abord à quel point tu es sûr de toi.",
  "invalid-confidence": "Choisis l'une des quatre propositions.",
  "invalid-answer": "Cette réponse n'est pas valide. Vérifie ta saisie, puis réessaie.",
  "unparseable-answer":
    "Je n'arrive pas à lire cette expression. Vérifie les parenthèses et les signes, puis réessaie. Ta saisie est conservée.",
  "checker-unavailable":
    "La vérification des calculs ne répond pas pour le moment. Ta réponse n'est pas comptée : réessaie dans un instant. Ta saisie est conservée.",
};

/** What the maths answer form remembers between two submissions. */
export type MathsAnswerState = { error: PracticeRefusal | null };

/**
 * Where a question is being answered, so that its forms come back there: the
 * practice page of a node, or the Today session.
 */
export type AttemptOrigin = { code: string; again: boolean } | "today";
