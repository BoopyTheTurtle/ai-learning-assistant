import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getApp } from "../../../server/runtime.ts";
import { FocusOnArrival } from "../../focus.tsx";
import { Maths } from "../../maths.tsx";
import { readSessionToken } from "../../session.ts";
import { frenchDay, frenchNumber } from "../messages.ts";

export const metadata: Metadata = {
  title: "Résultat du test de la semaine · Assistant Terminale",
};

/** The verdict in words: never by colour alone. */
const verdictOf = (correct: boolean | null) =>
  correct === null
    ? "Sans réponse : comptée comme une erreur"
    : correct
      ? "Bonne réponse"
      : "Ce n'est pas la bonne réponse";

export default async function CheckpointResult({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const found = await getApp().checkpointResult(await readSessionToken(), id);
  if (!found.ok) {
    if (found.reason === "not-signed-in") redirect("/sign-in");
    if (found.reason === "not-active") redirect("/");
    // Not over yet, or not this student's.
    redirect("/checkpoint");
  }
  const { result } = found;
  return (
    <>
      <h1 id="result" tabIndex={-1}>
        Résultat du test de la semaine
      </h1>
      <FocusOnArrival target="result" when={result.id} />
      <p className="muted">Semaine du {frenchDay(result.week)}</p>
      <p role="status">
        Ton score : <strong>{result.correct} sur {result.total}</strong>
        {result.percent !== null && ` (${frenchNumber(result.percent)} %)`}.
      </p>
      <ol>
        {result.questions.map((question, index) => {
          const { solution } = question;
          return (
            <li key={question.position}>
              <h2>
                Question {index + 1} · {verdictOf(question.correct)}
              </h2>
              <p className="question">
                <Maths text={(question.item.body as { prompt: string }).prompt} />
              </p>
              {question.given !== null && (
                <p>
                  <strong>Ta réponse :</strong>{" "}
                  {/* A typed answer is the student's own text: shown as it is. */}
                  {question.item.type === "qcm" ? (
                    <Maths text={question.given} />
                  ) : (
                    question.given
                  )}
                </p>
              )}
              <p>
                <strong>La bonne réponse :</strong>{" "}
                <Maths text={"answer" in solution ? solution.answer : solution.choice.text} />
              </p>
              {solution.explanation && (
                <p>
                  <strong>Explication :</strong> <Maths text={solution.explanation} />
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <p>
        <Link href="/checkpoint">Mes résultats semaine après semaine</Link>
      </p>
      <p>
        <Link href="/">Retour à l&apos;accueil</Link>
      </p>
    </>
  );
}
