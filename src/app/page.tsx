import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "./actions.ts";
import { requireAccount } from "./gate.ts";
import type { CheckpointOverview } from "../server/app.ts";
import { getApp } from "../server/runtime.ts";
import { currentAccount, readSessionToken } from "./session.ts";
import { Purpose } from "./purpose.tsx";

// The layout's template names the pages below it, not the one beside it.
export const metadata: Metadata = { title: { absolute: "Accueil · École Online" } };

/** Where this week's checkpoint stands, in words. */
const checkpointStatus: Record<CheckpointOverview["status"], string> = {
  available: "à faire cette semaine",
  open: "en cours",
  done: "fait cette semaine",
  "nothing-studied": "disponible dès que tu auras répondu à quelques questions",
};

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ deleted?: string }>;
}) {
  if (!(await currentAccount())) {
    const { deleted } = await searchParams;
    return (
      <>
        <h1>École Online</h1>
        {deleted && (
          <p role="status">Ton compte et toutes tes données sont supprimés.</p>
        )}
        <p>Révise le programme de Terminale générale, notion par notion.</p>
        <Purpose />
        <p>
          <Link href="/sign-in">Se connecter</Link>
        </p>
      </>
    );
  }

  const account = await requireAccount("active");
  const checkpoints = account.profile
    ? await getApp().checkpoints(await readSessionToken())
    : null;
  return (
    <>
      <h1>Bonjour {account.profile?.displayName ?? account.email}</h1>
      <p className="muted">Connecté avec l&apos;adresse {account.email}.</p>
      {account.profile && (
        <>
          <p>
            {/* The page opens the current question: never ahead of the click. */}
            <Link href="/today" prefetch={false} className="primary">
              Ma séance du jour
            </Link>
          </p>
          <p>
            <Link href="/checkpoint" prefetch={false}>
              Test de la semaine
            </Link>
            {checkpoints?.ok && (
              <span className="muted"> · {checkpointStatus[checkpoints.overview.status]}</span>
            )}
          </p>
          <p>
            <Link href="/programme">Mon programme</Link>
          </p>
          <p>
            <Link href="/errors">Mes erreurs</Link>
          </p>
          <p>
            <Link href="/tutor" prefetch={false}>
              Tuteur
            </Link>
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
          <p>
            <Link href="/review/coverage">Rapport de couverture</Link>
          </p>
          <p>
            <Link href="/review/tutor">Réponses du tuteur signalées</Link>
          </p>
          <p>
            <Link href="/review/distress">Message d&apos;aide en cas de détresse</Link>
          </p>
        </>
      )}
      {account.role === "admin" && (
        <p>
          <Link href="/admin">Administration</Link>
        </p>
      )}
      {/* For everyone: the display setting is a staff member's too. */}
      <p>
        <Link href="/settings">Réglages</Link>
      </p>
      <form action={signOut}>
        <button type="submit">Se déconnecter</button>
      </form>
    </>
  );
}
