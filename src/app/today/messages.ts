import type { SaveReflectionResult } from "../../server/app.ts";

/** Why a reflection was not saved, as the form names it. */
export type ReflectionRefusal = Extract<SaveReflectionResult, { ok: false }>["reason"];

/** The French text of each refusal, and the field it is about. */
export const reflectionErrors: Partial<
  Record<ReflectionRefusal, { field: "hardest" | "next"; text: string }>
> = {
  "invalid-reflection": {
    field: "hardest",
    text: "Ce texte n'est pas valide. Vérifie ta saisie, puis réessaie.",
  },
  "hardest-required": {
    field: "hardest",
    text: "Écris en quelques mots ce qui a été le plus difficile.",
  },
  "hardest-too-long": {
    field: "hardest",
    text: "Ta réponse est trop longue : 500 caractères au plus.",
  },
  "next-too-long": {
    field: "next",
    text: "Ta réponse est trop longue : 500 caractères au plus.",
  },
};

/** What the reflection form remembers between two submissions. */
export type ReflectionState = {
  error: ReflectionRefusal | null;
  /** What the student typed, given back when it is refused. */
  hardest: string;
  next: string;
};
