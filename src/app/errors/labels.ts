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

export const verdictLabels: Record<CalibrationVerdict, string> = {
  overconfident: "Trop confiant : tu te trompes plus souvent que tu ne le penses",
  underconfident: "Pas assez confiant : tu réussis plus souvent que tu ne le penses",
  calibrated: "Bien calibré",
  "not-enough-data": "Pas encore assez de réponses",
};
