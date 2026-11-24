/** Why a flag was not recorded, as the form names it. */
export type FlagRefusal = "not-found" | "invalid-reason" | "too-many-flags";

export const flagErrors: Record<FlagRefusal, string> = {
  "not-found":
    "Ce contenu n'est plus proposé : il a peut-être déjà été retiré pour relecture. Ton signalement n'est pas nécessaire.",
  "too-many-flags":
    "Tu as déjà envoyé dix signalements aujourd'hui : c'est le maximum pour une journée. Tu pourras en envoyer d'autres demain.",
  "invalid-reason":
    "Explique en quelques mots ce qui ne va pas : 3 caractères au moins, 500 au plus.",
};

/** What the flag form remembers between two submissions. */
export type FlagState = {
  /** True once the student's flag on this version is recorded. */
  done: boolean;
  error: FlagRefusal | null;
  /** What the student typed, given back when it is refused. */
  reason: string;
};
