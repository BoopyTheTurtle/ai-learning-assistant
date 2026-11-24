import type { MathsFinding } from "../../../server/app.ts";
import { stageLabels } from "./labels.ts";

const STAGES = ["worked", "half", "solo"] as const;

/** A place in an item's body, as a reviewer would name it. */
function place(where: string): string {
  if (where === "accept.expected") return "expression attendue";
  if (where === "answer") return "réponse rédigée";
  const choice = /^choices\[(\d+)\]$/.exec(where);
  if (choice) return `choix n° ${Number(choice[1]) + 1}`;
  const step = /^stages\[(\d+)\]\.steps\[(\d+)\]\.expected$/.exec(where);
  if (step) {
    const stage = STAGES[Number(step[1])];
    return `étape ${Number(step[2]) + 1} de « ${stage ? stageLabels[stage] : "la chaîne"} »`;
  }
  return "contenu";
}

/** One finding of the maths check, in French. */
export function findingText(finding: MathsFinding): string {
  const at = place(finding.where);
  switch (finding.kind) {
    case "unparseable-expected":
      return `Le vérificateur de maths ne sait pas lire l'expression attendue « ${finding.expected ?? ""} » (${at}).`;
    case "disagreement":
      return `La réponse rédigée donne « ${finding.stated ?? ""} », qui n'est pas égal à l'expression attendue « ${finding.expected ?? ""} ».`;
    case "equivalent-choices":
      return `Le ${at} est égal à la bonne réponse : une seule réponse doit être juste.`;
    case "no-verdict":
      return `Le vérificateur de maths n'a pas répondu (${at}). Relancez les vérifications.`;
    case "not-comparable":
      return `Aucune formule lisible par le vérificateur (${at}) : comparez à la main.`;
  }
}
