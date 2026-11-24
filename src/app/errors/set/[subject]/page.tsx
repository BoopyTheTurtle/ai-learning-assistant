import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getApp } from "../../../../server/runtime.ts";
import { AttemptFocus, AttemptPanel } from "../../../practice/attempt.tsx";
import { readSessionToken } from "../../../session.ts";
import { errorTypeLabels } from "../../labels.ts";

export const metadata: Metadata = { title: "Série ciblée" };

/**
 * The targeted set of one subject, one question at a time: the first of the
 * set that the student has not answered today.
 */
export default async function TargetedSet({
  params,
  searchParams,
}: {
  params: Promise<{ subject: string }>;
  searchParams: Promise<{ attempt?: string; error?: string }>;
}) {
  const { subject } = await params;
  const query = await searchParams;
  const session = await readSessionToken();
  const here = `/errors/set/${encodeURIComponent(subject)}`;
  const back = (
    <p>
      <Link href="/errors">Retour à mes erreurs</Link>
    </p>
  );

  if (query.attempt) {
    const found = await getApp().attempt(session, query.attempt);
    // During a checkpoint no attempt is shown: the test comes first.
    if (!found.ok && found.reason === "checkpoint-open") redirect("/checkpoint");
    if (!found.ok) redirect(found.reason === "not-found" ? here : "/");
    return (
      <>
        <h1 id="step" tabIndex={-1}>
          Série ciblée
        </h1>
        <AttemptFocus attempt={found.attempt} />
        <AttemptPanel
          attempt={found.attempt}
          origin={{ set: subject }}
          next={{ href: here, label: "Question suivante" }}
          error={query.error}
        />
        {back}
      </>
    );
  }

  const set = await getApp().targetedSet(session, subject);
  if (!set.ok) {
    if (set.reason === "not-signed-in") redirect("/sign-in");
    if (set.reason === "not-active") redirect("/");
    if (set.reason === "unknown-subject") notFound();
    return (
      <>
        <h1>Série ciblée</h1>
        <p>
          Tu n&apos;as encore aucune erreur dans cette matière : il n&apos;y a pas de série à
          travailler.
        </p>
        {back}
      </>
    );
  }
  const next = set.items.find((item) => !item.answeredToday);
  if (next) {
    const started = await getApp().startAttempt(session, next.itemId);
    if (started.ok) {
      redirect(`${here}?attempt=${encodeURIComponent(started.attemptId)}`);
    }
  }
  return (
    <>
      <h1>Série ciblée</h1>
      <p>
        Ton erreur la plus fréquente dans cette matière :{" "}
        <strong>{errorTypeLabels[set.type]}</strong>.
      </p>
      {set.items.length === 0 || next ? (
        <p>Aucune question n&apos;est disponible pour cette série en ce moment.</p>
      ) : (
        <p>
          Tu as travaillé aujourd&apos;hui toutes les questions de cette série. Reviens
          demain.
        </p>
      )}
      {back}
    </>
  );
}
