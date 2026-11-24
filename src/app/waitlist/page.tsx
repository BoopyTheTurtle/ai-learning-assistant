import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "../actions.ts";
import { requireAccount } from "../gate.ts";

export const metadata: Metadata = { title: "Liste d'attente" };

export default async function Waitlist() {
  const account = await requireAccount("waitlisted");

  return (
    <>
      <h1>Tu es sur la liste d&apos;attente</h1>
      <p>
        Cette application est gratuite : une association la finance. Son tuteur utilise
        une intelligence artificielle qui coûte de l&apos;argent à chaque réponse, et le
        budget de ce mois est presque atteint.
      </p>
      <p>
        Pour ne jamais dépenser plus que ce que l&apos;association peut payer, les
        nouvelles inscriptions attendent. Les places s&apos;ouvrent quand le financement
        le permet. Nous ne pouvons pas te promettre de date.
      </p>
      <p>
        Tu recevras un e-mail à l&apos;adresse <strong>{account.email}</strong> dès que
        ta place sera ouverte. Tu n&apos;as rien d&apos;autre à faire d&apos;ici là.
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
