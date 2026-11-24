import type { CalibrationVerdict, ErrorType } from "../../server/app.ts";

/** The seven causes of an error, in the order the forms list them. */
export const errorTypeLabels: Record<ErrorType, string> = {
  concept: "Notion mal comprise",
  "method-choice": "Mauvais choix de méthode",
  procedure: "Méthode mal appliquée",
  calculation: "Erreur de calcul",
  "misread-question": "Énoncé mal lu",
  "written-expression": "Rédaction ou expression",
  time: "Manque de temps",
};

/**
 * A share of correct answers as the calibration table prints it: one
 * decimal and a French comma, so that 39 of 49 reads 79,6 % and is seen to
 * be under 80 %.
 */
export function percentOf(correct: number, answers: number): string {
  if (answers === 0) return "—";
  const tenths = Math.round((correct * 1000) / answers);
  return `${Math.floor(tenths / 10)},${tenths % 10}\u00a0%`;
}

export const verdictLabels: Record<CalibrationVerdict, string> = {
  overconfident: "Trop confiant : tu te trompes plus souvent que tu ne le penses",
  underconfident: "Pas assez confiant : tu réussis plus souvent que tu ne le penses",
  calibrated: "Bien calibré",
  "not-enough-data": "Pas encore assez de réponses",
};
