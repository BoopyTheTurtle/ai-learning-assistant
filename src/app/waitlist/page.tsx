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
        Cette application est gratuite : une association la finance. Pendant sa phase de
        test, elle s&apos;ouvre aux élèves par petits groupes, sur invitation. Son tuteur
        utilise aussi une intelligence artificielle qui coûte de l&apos;argent à chaque
        réponse : quand le budget du mois est presque atteint, les nouvelles inscriptions
        attendent.
      </p>
      <p>
        Une personne de l&apos;association ouvre les places une à une. Nous ne pouvons pas
        te promettre de date.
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
