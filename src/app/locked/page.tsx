import type { Metadata } from "next";
import Link from "next/link";
import { SIGN_UP_DAYS, type ChangeParentEmailResult } from "../../server/app.ts";
import { changeParentEmail, signOut } from "../actions.ts";
import { Notice } from "../focus.tsx";
import { requireAccount } from "../gate.ts";

export const metadata: Metadata = { title: "En attente de l'accord d'un parent" };

type Refusal = Extract<ChangeParentEmailResult, { ok: false }>["reason"];

const errors: Partial<Record<Refusal, string>> = {
  "invalid-parent-email": "Cette adresse e-mail n'est pas valide.",
  "too-many-requests":
    "Trop d'e-mails envoyés pour ton inscription. Réessaie demain ; au bout de cinq e-mails sans réponse, aucun autre ne peut partir.",
};

export default async function Locked({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string }>;
}) {
  await requireAccount("awaiting-parent");
  const { error, sent } = await searchParams;
  const message = error ? errors[error as Refusal] : undefined;

  return (
    <>
      <h1>En attente de l&apos;accord d&apos;un parent</h1>
      <p>
        Tu as moins de 15 ans : un parent doit confirmer ton inscription. Nous
        lui avons envoyé un e-mail. Ton compte s&apos;ouvrira dès qu&apos;il
        aura cliqué sur le lien.
      </p>
      <p>
        Le lien est valable {SIGN_UP_DAYS} jours après ton inscription, même si tu
        corriges l&apos;adresse. Sans accord d&apos;ici là, ton inscription est
        supprimée, avec tout ce qu&apos;elle contient ; tu pourras la recommencer.
      </p>
      {sent && (
        <Notice kind="status" when="sent">
          Un nouvel e-mail vient de partir.
        </Notice>
      )}
      {message && (
        <Notice kind="error" id="parent-email-error" when={error ?? ""}>
          {message}
        </Notice>
      )}
      <form action={changeParentEmail}>
        <label htmlFor="parentEmail">Mauvaise adresse ? Indique la bonne</label>
        <input
          id="parentEmail"
          name="parentEmail"
          type="email"
          aria-describedby={message && "parent-email-error"}
          aria-invalid={message ? true : undefined}
          required
        />
        <button type="submit">Renvoyer l&apos;e-mail</button>
      </form>
      <p>
        <Link href="/confidentialite">Tes données et ta vie privée</Link>
      </p>
      <p>
        <Link href="/account">Mes données et mon compte</Link>
      </p>
      <form action={signOut}>
        <button type="submit" className="secondary">
          Se déconnecter
        </button>
      </form>
    </>
  );
}
