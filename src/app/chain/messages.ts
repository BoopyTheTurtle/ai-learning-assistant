import type { ProposeStepResult } from "../../server/app.ts";

/** Why a proposed step was not judged, as the form names it. */
export type ProposalRefusal = Extract<ProposeStepResult, { ok: false }>["reason"];

export const proposalErrors: Partial<Record<ProposalRefusal, string>> = {
  "checkpoint-open":
    "Ton test de la semaine est en cours : les exemples guidés rouvrent dès qu'il sera terminé.",
  "invalid-answer": "Cette proposition n'est pas valide. Vérifie ta saisie, puis réessaie.",
  "unparseable-answer":
    "Je n'arrive pas à lire cette expression. Vérifie les parenthèses et les signes, puis réessaie. Ta saisie est conservée.",
  "checker-unavailable":
    "La vérification des calculs ne répond pas pour le moment. Ta proposition n'est pas comptée et rien n'est perdu : réessaie dans un instant. Ta saisie est conservée.",
};

/** What the proposal form remembers between two submissions. */
export type ProposalState = {
  error: ProposalRefusal | null;
  /** The place, from 1, of the step a proposal was wrong on. */
  wrongStep: number | null;
  /** True once the solution of the step may be shown. */
  canReveal: boolean;
};
