import Link from "next/link";
import { redirect } from "next/navigation";
import { getApp } from "../../../server/runtime.ts";
import { resolveTutorFlag } from "../../actions.ts";
import { Maths } from "../../maths.tsx";
import { readSessionToken } from "../../session.ts";
import { dateTime } from "../items/labels.ts";

const kindLabels = {
  wrong: "Erreur signalée",
  harmful: "Réponse signalée comme blessante ou dangereuse",
} as const;

export default async function TutorFlags({
  searchParams,
}: {
  searchParams: Promise<{ done?: string }>;
}) {
  const queue = await getApp().tutorFlagQueue(await readSessionToken());
  if (!queue.ok) redirect("/");
  const { done } = await searchParams;

  return (
    <>
      <h1>Réponses du tuteur signalées</h1>
      <p className="muted">
        Les élèves signalent les réponses fausses ou blessantes du tuteur. Vous lisez la
        question, la réponse et le motif, sans savoir qui les a envoyés. Les réponses
        signalées comme blessantes ou dangereuses viennent en premier.
      </p>
      {done && <p role="status">Le signalement est classé.</p>}
      {queue.flags.length === 0 ? (
        <p>Aucun signalement en attente.</p>
      ) : (
        <p>
          {queue.flags.length === 1
            ? "1 signalement en attente."
            : `${queue.flags.length} signalements en attente.`}
        </p>
      )}
      {queue.flags.map((flag) => (
        <article className="item" key={flag.id}>
          <h2>
            {kindLabels[flag.kind]} · {dateTime.format(flag.at)}
          </h2>
          <h3>Motif de l&apos;élève</h3>
          <p className="content">{flag.reason}</p>
          <h3>Question de l&apos;élève</h3>
          <p className="content">{flag.question}</p>
          <h3>Réponse du tuteur (générée par une IA)</h3>
          <p className="content">
            <Maths text={flag.reply} />
          </p>
          <p>
            {flag.notion ? (
              <>
                <strong>Notion citée :</strong> <Maths text={flag.notion.wording} /> (
                {flag.notion.code})
              </>
            ) : (
              <strong>Réponse marquée hors programme.</strong>
            )}
          </p>
          <form action={resolveTutorFlag}>
            <input type="hidden" name="flag" value={flag.id} />
            <button type="submit" className="secondary">
              Classer ce signalement
            </button>
          </form>
        </article>
      ))}
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
