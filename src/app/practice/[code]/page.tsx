import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getApp } from "../../../server/runtime.ts";
import { readSessionToken } from "../../session.ts";
import { AttemptFocus, AttemptPanel } from "../attempt.tsx";

export const metadata: Metadata = { title: "Entraînement" };

export default async function Practice({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ attempt?: string; again?: string; error?: string }>;
}) {
  const { code } = await params;
  const query = await searchParams;
  const session = await readSessionToken();
  const again = query.again === "1";
  const here = `/practice/${encodeURIComponent(code)}`;
  const next = again ? `${here}?again=1` : here;

  if (!query.attempt) {
    const started = await getApp().startNextAttempt(session, code, { again });
    if (started.ok) {
      const to = new URLSearchParams({ attempt: started.attemptId });
      if (again) to.set("again", "1");
      redirect(`${here}?${to}`);
    }
    if (started.reason === "not-signed-in") redirect("/sign-in");
    if (started.reason === "not-active") redirect("/");
    if (started.reason === "unknown-node") notFound();
    return (
      <>
        <h1>Entraînement</h1>
        {started.reason === "all-answered-today" ? (
          <>
            <p>Tu as répondu à toutes les questions de cette partie aujourd&apos;hui.</p>
            <p>
              <Link href={`${here}?again=1`} prefetch={false}>
                Recommencer
              </Link>
            </p>
          </>
        ) : started.reason === "locked" ? (
          <p>
            Cette partie est verrouillée : elle s&apos;ouvre quand ce qu&apos;il faut
            maîtriser d&apos;abord est solide. Le programme indique quoi.
          </p>
        ) : (
          <p>Aucune question n&apos;est encore disponible pour cette partie.</p>
        )}
        <p>
          <Link href="/programme">Retour au programme</Link>
        </p>
      </>
    );
  }

  const found = await getApp().attempt(session, query.attempt);
  // During a checkpoint no attempt is shown: the test comes first.
  if (!found.ok && found.reason === "checkpoint-open") redirect("/checkpoint");
  if (!found.ok) redirect(found.reason === "not-found" ? here : "/");

  return (
    <>
      <h1 id="step" tabIndex={-1}>
        Entraînement
      </h1>
      <AttemptFocus attempt={found.attempt} />
      <AttemptPanel
        attempt={found.attempt}
        origin={{ code, again }}
        next={{ href: next, label: "Question suivante" }}
        error={query.error}
      />

      <p>
        <Link href="/programme">Retour au programme</Link>
      </p>
    </>
  );
}
