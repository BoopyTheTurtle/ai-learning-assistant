import Link from "next/link";
import { signOut } from "./actions.ts";
import { requireAccount } from "./gate.ts";
import { currentAccount } from "./session.ts";

export default async function Home() {
  if (!(await currentAccount())) {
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

  const account = await requireAccount("active");
  return (
    <>
      <h1>Bonjour {account.profile?.displayName ?? account.email}</h1>
      <p className="muted">Connecté avec l&apos;adresse {account.email}.</p>
      {account.profile && (
        <>
          <p>
            <Link href="/programme">Mon programme</Link>
          </p>
          <p>
            <Link href="/settings">Réglages</Link>
          </p>
        </>
      )}
      {account.role !== "student" && (
        <>
          <p>
            <Link href="/review/programmes">Programmes officiels</Link>
          </p>
          <p>
            <Link href="/review/items">Relecture des contenus</Link>
          </p>
        </>
      )}
      {account.role === "admin" && (
        <p>
          <Link href="/admin">Administration</Link>
        </p>
      )}
      <form action={signOut}>
        <button type="submit">Se déconnecter</button>
      </form>
    </>
  );
}
