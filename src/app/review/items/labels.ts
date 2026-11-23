import type {
  ChainStageKind,
  ItemStatus,
  ItemType,
  Pool,
} from "../../../server/app.ts";

export const itemTypeLabels: Record<ItemType, string> = {
  recall: "Question de rappel",
  "short-answer": "Question à réponse courte",
  qcm: "QCM",
  chain: "Chaîne d'exemples résolus",
  "exam-task": "Sujet type bac",
  summary: "Fiche de synthèse",
};

export const itemStatusLabels: Record<ItemStatus, string> = {
  pending: "en attente de relecture",
  approved: "approuvé",
  rejected: "rejeté",
  superseded: "remplacé par une version plus récente",
};

export const poolLabels: Record<Pool, string> = {
  open: "Ouvert",
  "share-alike": "Partage à l'identique",
  "non-commercial": "Non commercial",
};

export const stageLabels: Record<ChainStageKind, string> = {
  worked: "Exemple résolu",
  half: "Exemple à compléter",
  solo: "Exercice en autonomie",
};

export const dateTime = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Paris",
});
