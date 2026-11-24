import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getApp } from "../../../server/runtime.ts";
import { plainText } from "../../maths-parts.ts";
import { Maths } from "../../maths.tsx";
import { readSessionToken } from "../../session.ts";

export const metadata: Metadata = { title: "Exemples guidés" };

/** The worked-example chains of one chapter, and where the student stands on each. */
export default async function Chains({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const found = await getApp().chains(await readSessionToken(), code);
  if (!found.ok) {
    if (found.reason === "not-signed-in") redirect("/sign-in");
    if (found.reason === "not-active") redirect("/");
    notFound();
  }

  return (
    <>
      <h1>Exemples guidés</h1>
      <p>
        Chaque chaîne suit une méthode en trois parties : un exemple résolu, un exemple
        à compléter, puis un exercice en autonomie.
      </p>
      {found.chains.length === 0 ? (
        <p>Aucun exemple guidé n&apos;est disponible pour cette partie.</p>
      ) : (
        <ul className="reviews">
          {found.chains.map((chain) => (
            <li key={chain.itemId}>
              <strong>
                <Maths text={chain.title} />
              </strong>
              <br />
              {chain.inProgress ? "En cours" : chain.completed ? "Terminée" : "Pas encore commencée"}
              <br />
              <Link
                href={`/chain/${encodeURIComponent(chain.itemId)}`}
                aria-label={`${
                  chain.inProgress ? "Reprendre" : chain.completed ? "Refaire" : "Commencer"
                } : ${plainText(chain.title)}`}
              >
                {chain.inProgress ? "Reprendre" : chain.completed ? "Refaire" : "Commencer"}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p>
        <Link href="/programme">Retour au programme</Link>
      </p>
    </>
  );
}
