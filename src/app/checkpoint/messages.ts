import type {
  AnswerCheckpointResult,
  StartCheckpointResult,
} from "../../server/app.ts";

/** Why a checkpoint was not started or an answer not taken, as the pages name it. */
export type CheckpointRefusal =
  | Extract<StartCheckpointResult, { ok: false }>["reason"]
  | Extract<AnswerCheckpointResult, { ok: false }>["reason"];

export const checkpointErrors: Partial<Record<CheckpointRefusal, string>> = {
  "already-taken":
    "Tu as déjà fait le test de cette semaine. Le prochain ouvre lundi.",
  "nothing-studied":
    "Le test porte sur les notions que tu as déjà travaillées : réponds d'abord à quelques questions de ton programme.",
  "invalid-answer": "Cette réponse n'est pas valide. Vérifie ta saisie, puis réessaie.",
  "unparseable-answer":
    "Je n'arrive pas à lire cette expression. Vérifie les parenthèses et les signes, puis réessaie. Ta saisie est conservée.",
  "checker-unavailable":
    "La vérification des calculs ne répond pas pour le moment. Ta réponse n'est pas comptée : réessaie dans un instant.",
};

/** What the maths answer form remembers between two submissions. */
export type CheckpointMathsState = { error: CheckpointRefusal | null };

/** A day written `YYYY-MM-DD`, as a French date. */
export const frenchDay = (day: string): string =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${day}T00:00:00Z`));

/** A number as French writes it: a decimal comma. */
export const frenchNumber = (value: number): string =>
  value.toLocaleString("fr-FR", { maximumFractionDigits: 1 });

/** A difference in percentage points, with its sign and in words. */
export function pointsOf(gain: number): string {
  if (gain === 0) return "stable (0 point)";
  const points = `${frenchNumber(Math.abs(gain))} ${Math.abs(gain) < 2 ? "point" : "points"}`;
  return gain > 0 ? `en hausse de ${points}` : `en baisse de ${points}`;
}

/**
 * The position a form field names: a whole number written in digits. NaN
 * for anything else, a missing field included, so that it names no question.
 */
export const positionFrom = (value: unknown): number =>
  typeof value === "string" && /^\d{1,3}$/.test(value) ? Number(value) : Number.NaN;
