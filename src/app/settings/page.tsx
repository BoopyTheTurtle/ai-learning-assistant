import Link from "next/link";
import { redirect } from "next/navigation";
import type { ChangeStudyChoicesResult, DeleteAccountResult } from "../../server/app.ts";
import { changeStudyChoices, deleteAccount } from "../actions.ts";
import { ChoicesFields, choiceErrors } from "../choices-fields.tsx";
import { requireAccount } from "../gate.ts";

type Refusal =
  | Extract<ChangeStudyChoicesResult, { ok: false }>["reason"]
  | Extract<DeleteAccountResult, { ok: false }>["reason"];

const errors: Partial<Record<Refusal, string>> = {
  ...choiceErrors,
  "confirmation-required":
    "Ton compte n'est pas supprimé : pour confirmer, écris exactement l'adresse e-mail de ton compte.",
};

export default async function Settings({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const account = await requireAccount("active");
  // Staff have no student profile to edit.
  if (!account.profile) redirect("/");
  const { error, saved } = await searchParams;
  const message = error ? errors[error as Refusal] : undefined;

  return (
    <>
      <h1>Réglages</h1>
      {saved && <p role="status">Tes choix sont enregistrés.</p>}
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      <form action={changeStudyChoices}>
        <ChoicesFields
          specialities={account.profile?.specialities}
          options={account.profile?.options}
        />
        <button type="submit">Enregistrer</button>
      </form>

      <section aria-labelledby="my-data">
        <h2 id="my-data">Mes données</h2>
        <p>
          Tu peux télécharger tout ce que l&apos;application garde sur toi : ton profil,
          tes réponses, ton journal d&apos;erreurs, tes bilans de séance, tes tests de la
          semaine et tes conversations avec le tuteur. Les conversations sont effacées
          90 jours après avoir été écrites.
        </p>
        <p>
          {/* A file to save, served by a route: not a page to navigate to. */}
          <a href="/settings/export" download="mes-donnees.json">
            Télécharger mes données (fichier JSON)
          </a>
        </p>
      </section>

      <section aria-labelledby="delete-account">
        <h2 id="delete-account">Supprimer mon compte</h2>
        <p>
          La suppression est immédiate et définitive : ton profil, tes réponses, ta
          progression et tes conversations sont effacés, et personne ne peut les
          récupérer. Tu pourras recréer un compte avec la même adresse ; il repartira
          de zéro.
        </p>
        <p className="muted">
          Un compte resté 12 mois sans connexion est supprimé automatiquement, après un
          e-mail d&apos;avertissement envoyé 30 jours avant.
        </p>
        <form action={deleteAccount}>
          <div className="field">
            <label htmlFor="confirmation">
              Pour confirmer, écris l&apos;adresse e-mail de ton compte ({account.email})
            </label>
            <input
              id="confirmation"
              name="confirmation"
              type="email"
              autoComplete="off"
              required
            />
          </div>
          <button type="submit" className="secondary">
            Supprimer définitivement mon compte
          </button>
        </form>
      </section>

      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
