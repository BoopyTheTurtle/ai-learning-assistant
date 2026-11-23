import type { NodeType, ProgrammeStatus } from "../../../server/app.ts";

export const statusLabels: Record<ProgrammeStatus, string> = {
  draft: "brouillon",
  scheduled: "validé, à venir",
  "in-force": "en vigueur",
  retired: "retiré",
};

export const typeLabels: Record<NodeType, string> = {
  theme: "Partie",
  chapter: "Section",
  introduction: "Introduction",
  notion: "Contenu",
  "expected-skill": "Capacité attendue",
  demonstration: "Démonstration",
  "algorithm-example": "Exemple d'algorithme",
  extension: "Approfondissement possible",
  repere: "Repère",
  author: "Auteur",
};
