import Link from "next/link";
import { signOut } from "./actions.ts";
import { currentAccount } from "./session.ts";

export default async function Home() {
  const account = await currentAccount();

  if (!account) {
    return (
      <>
        <h1>Assistant Terminale</h1>
        <p>Révise le programme de Terminale générale, notion par notion.</p>
        <p>
          <Link href="/sign-in">Se connecter</Link>
        </p>
      </>
    );
  }

  return (
    <>
      <h1>Assistant Terminale</h1>
      <p>
        Tu es connecté avec l&apos;adresse <strong>{account.email}</strong>.
      </p>
      <form action={signOut}>
        <button type="submit">Se déconnecter</button>
      </form>
    </>
  );
}
