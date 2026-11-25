import type { AskTutorResult, TutorOutcome } from "../../server/app.ts";

/** Why a message to the tutor got no reply, as the pages name it. */
export type TutorRefusal =
  | Extract<AskTutorResult, { ok: false }>["reason"]
  | Extract<TutorOutcome, { ok: false }>["reason"];

export const tutorErrors: Record<TutorRefusal, string> = {
  "not-signed-in": "Ta session a expiré : reconnecte-toi pour écrire au tuteur.",
  "not-active": "Ton compte ne permet pas encore d'écrire au tuteur.",
  "invalid-message": "Écris ton message : 1 caractère au moins, 2000 au plus.",
  "checkpoint-open":
    "Le tuteur est fermé pendant ton test de la semaine : il mesure ce que tu sais faire sans aide. Il rouvre dès que le test est terminé.",
  "not-found":
    "Cette conversation ou cet exercice n'est plus disponible. Recommence depuis ton exercice.",
  "tutor-not-ready":
    "Le tuteur n'est pas encore ouvert : son équipe termine une vérification. Tes exercices, tes révisions et ta séance du jour fonctionnent normalement.",
  "tutor-off":
    "Le tuteur n'est pas encore ouvert. Tes exercices, tes révisions et ta séance du jour fonctionnent normalement.",
  "tutor-paused":
    "Le tuteur est en pause jusqu'au mois prochain : le budget du mois est atteint. Tes exercices, tes révisions et ta séance du jour fonctionnent normalement.",
  "daily-cap":
    "Tu as envoyé tous tes messages au tuteur pour aujourd'hui. Le compteur repart à minuit. Tes exercices et tes révisions restent ouverts.",
  busy: "Le tuteur répond encore à ton message précédent. Attends sa réponse, puis écris le suivant.",
  "tutor-unavailable":
    "Le tuteur ne répond pas pour le moment. Ton message n'est pas enregistré : réessaie dans un instant. Tes exercices et tes révisions fonctionnent normalement.",
};

export const isTutorRefusal = (value: unknown): value is TutorRefusal =>
  typeof value === "string" && Object.hasOwn(tutorErrors, value);

/** Why a report on a reply was not recorded. */
export type ReplyFlagRefusal = "not-found" | "invalid-kind" | "invalid-reason";

export const replyFlagErrors: Record<ReplyFlagRefusal, string> = {
  "not-found": "Cette réponse n'existe plus.",
  "invalid-kind": "Choisis ce qui ne va pas : une erreur, ou une réponse blessante ou dangereuse.",
  "invalid-reason":
    "Explique en quelques mots ce qui ne va pas : 3 caractères au moins, 500 au plus.",
};

/** What the report form remembers between two submissions. */
export type ReplyFlagState = {
  done: boolean;
  error: ReplyFlagRefusal | null;
  reason: string;
};
