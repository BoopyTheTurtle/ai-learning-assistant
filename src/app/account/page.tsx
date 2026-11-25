import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  BACKUP_DAYS,
  CONVERSATION_DAYS,
  IDLE_LIMIT_MONTHS,
  SIGN_UP_DAYS,
  WARNING_DAYS,
  type DeleteAccountResult,
} from "../../server/app.ts";
import { deleteAccount } from "../actions.ts";
import { Notice } from "../focus.tsx";
import { currentAccount } from "../session.ts";

export const metadata: Metadata = { title: "Mes données" };

type Refusal = Extract<DeleteAccountResult, { ok: false }>["reason"];

const errors: Partial<Record<Refusal, string>> = {
  "confirmation-required":
    "Ton compte n'est pas supprimé : pour confirmer, écris exactement l'adresse e-mail de ton compte.",
};

/**
 * A student's rights over their own data, open in every state of the
 * account: waiting for a parent, on the waitlist, or without a profile, a
 * student can still read what is held and leave.
 */
export default async function AccountData({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const account = await currentAccount();
  if (!account) redirect("/sign-in");
  // Staff accounts are not deleted from here: an admin removes the role first.
  if (account.role !== "student") redirect("/");
  const { error } = await searchParams;
  const message = error ? errors[error as Refusal] : undefined;

  return (
    <>
      <h1>Mes données et mon compte</h1>
      <p className="muted">Compte : {account.email}</p>
      {message && (
        <Notice kind="error" id="confirmation-error" when={error ?? ""}>
          {message}
        </Notice>
      )}

      <section aria-labelledby="my-data">
        <h2 id="my-data">Mes données</h2>
        <p>
          Tu peux télécharger tout ce que l&apos;application garde sur toi : ton profil,
          ton réglage d&apos;affichage, tes réponses, ton journal d&apos;erreurs, tes
          bilans de séance, tes tests de la semaine et tes conversations avec le tuteur. Les conversations sont effacées
          {CONVERSATION_DAYS} jours après avoir été écrites.{" "}
          <Link href="/confidentialite">Ce que l&apos;application garde, et pourquoi</Link>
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
          La suppression est immédiate : ton profil, tes réponses, ta
          progression et tes conversations sont effacés. Ils restent au plus{" "}
          {BACKUP_DAYS} jours dans les sauvegardes de la base, qui ne servent qu&apos;à
          réparer une panne, puis disparaissent. Tu pourras recréer un compte avec la
          même adresse ; il repartira de zéro.
        </p>
        <p className="muted">
          Un compte resté {IDLE_LIMIT_MONTHS} mois sans connexion est supprimé automatiquement, après un
          e-mail d&apos;avertissement envoyé {WARNING_DAYS} jours avant. Une inscription
          laissée inachevée pendant {SIGN_UP_DAYS} jours est supprimée elle aussi.
        </p>
        <form action={deleteAccount}>
          <div className="field">
            <label htmlFor="confirmation">
              Pour confirmer, écris l&apos;adresse e-mail de ton compte
            </label>
            <input
              id="confirmation"
              name="confirmation"
              type="email"
              autoComplete="off"
              aria-describedby={message && "confirmation-error"}
              aria-invalid={message ? true : undefined}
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
