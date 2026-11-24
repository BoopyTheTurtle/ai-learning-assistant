import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { CheckpointOverview, CheckpointView } from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { answerCheckpoint, finishCheckpoint, startCheckpoint } from "../actions.ts";
import { FocusOnArrival } from "../focus.tsx";
import { Maths } from "../maths.tsx";
import { readSessionToken } from "../session.ts";
import { MathsQuestion } from "./maths-question.tsx";
import {
  checkpointErrors,
  frenchDay,
  frenchNumber,
  pointsOf,
  type CheckpointRefusal,
} from "./messages.ts";

export const metadata: Metadata = { title: "Test de la semaine" };

const closingTime = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  minute: "2-digit",
});

type Question = CheckpointView["questions"][number];

/** The control that fits the question. No confidence is asked, and no help is offered. */
function AnswerControl({ question, errorId }: { question: Question; errorId?: string }) {
  if (question.answerInput === "maths") return <MathsQuestion position={question.position} />;
  if (question.answerInput === "choice") {
    const { choices } = question.item.body as { choices: { key: string; text: string }[] };
    return (
      <form action={answerCheckpoint}>
        <input type="hidden" name="position" value={question.position} />
        <fieldset aria-describedby={errorId}>
          <legend>Ta réponse</legend>
          {choices.map((choice) => (
            <label className="check" key={choice.key}>
              <input type="radio" name="key" value={choice.key} required />
              <span>
                <Maths text={choice.text} />
              </span>
            </label>
          ))}
        </fieldset>
        <button type="submit">Valider</button>
      </form>
    );
  }
  return (
    <form action={answerCheckpoint}>
      <input type="hidden" name="position" value={question.position} />
      <div className="field">
        <label htmlFor="text-answer">Ta réponse</label>
        <input
          id="text-answer"
          name="text"
          type="text"
          maxLength={500}
          autoComplete="off"
          aria-describedby={errorId}
          aria-invalid={errorId ? true : undefined}
          required
        />
      </div>
      <button type="submit">Valider</button>
    </form>
  );
}

/** The open checkpoint: one question at a time, and nothing on the answers given. */
function Open({ checkpoint, error }: { checkpoint: CheckpointView; error?: string }) {
  const index = checkpoint.questions.findIndex((question) => !question.answered);
  const question = checkpoint.questions[index];
  const message = error ? checkpointErrors[error as CheckpointRefusal] : undefined;
  return (
    <>
      <h1 id="step" tabIndex={-1}>
        {question
          ? `Test de la semaine · Question ${index + 1} sur ${checkpoint.questions.length}`
          : "Test de la semaine"}
      </h1>
      <FocusOnArrival target="step" when={`${checkpoint.id} ${index}`} />
      <p className="muted">
        Sans tuteur, sans indice et sans correction avant la fin. Le test se ferme à{" "}
        {closingTime.format(checkpoint.deadlineAt)} : une question sans réponse compte
        comme une erreur.
      </p>
      {message && (
        <p className="error" role="alert" id="checkpoint-error">
          {message}
        </p>
      )}
      {question && (
        <>
          <p className="question">
            <Maths text={(question.item.body as { prompt: string }).prompt} />
          </p>
          <p className="checked">
            <strong>Vérifié par un enseignant</strong>
            <br />
            <span className="muted">
              Source : {question.item.source} · Licence : {question.item.licence} ·{" "}
              {question.item.attribution}
            </span>
          </p>
          {/* A form of its own for each question. */}
          <AnswerControl
            key={question.position}
            question={question}
            errorId={message && "checkpoint-error"}
          />
        </>
      )}
      <form action={finishCheckpoint}>
        <button type="submit" className="secondary">
          Terminer le test maintenant
        </button>
      </form>
    </>
  );
}

/** The scores week by week: each with how it moved since the week before. */
function Results({ overview }: { overview: CheckpointOverview }) {
  if (overview.results.length === 0) return null;
  return (
    <section aria-labelledby="results">
      <h2 id="results">Mes résultats</h2>
      {overview.gain !== null && (
        <p>
          Depuis ton premier test, ton score est <strong>{pointsOf(overview.gain)}</strong>.
        </p>
      )}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Semaine du</th>
              <th scope="col">Score</th>
              <th scope="col">Évolution</th>
              <th scope="col">Correction</th>
            </tr>
          </thead>
          <tbody>
            {overview.results.map((result, index) => {
              const previous = overview.results[index - 1];
              const moved =
                previous && previous.percent !== null && result.percent !== null
                  ? pointsOf(Math.round((result.percent - previous.percent) * 10) / 10)
                  : "premier test";
              return (
                <tr key={result.id}>
                  <th scope="row">{frenchDay(result.week)}</th>
                  <td>
                    {result.correct} sur {result.total}
                    {result.percent !== null && ` (${frenchNumber(result.percent)} %)`}
                  </td>
                  <td>{moved}</td>
                  <td>
                    <Link href={`/checkpoint/${result.id}`} prefetch={false}>
                      Voir la correction
                      <span className="sr-only"> du test du {frenchDay(result.week)}</span>
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default async function Checkpoint({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const session = await readSessionToken();
  const app = getApp();
  const open = await app.checkpoint(session);
  if (!open.ok && open.reason === "not-signed-in") redirect("/sign-in");
  if (!open.ok && open.reason === "not-active") redirect("/");
  if (open.ok) return <Open checkpoint={open.checkpoint} error={error} />;

  const read = await app.checkpoints(session);
  if (!read.ok) redirect(read.reason === "not-signed-in" ? "/sign-in" : "/");
  const { overview } = read;
  const message = error ? checkpointErrors[error as CheckpointRefusal] : undefined;
  return (
    <>
      <h1>Test de la semaine</h1>
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      {overview.status === "available" && (
        <>
          <p>
            Une dizaine de questions sur les notions que tu as déjà travaillées, sans
            tuteur, sans indice et sans correction avant la fin. Tu as 45 minutes. C&apos;est
            la mesure honnête de ce que tu sais faire sans aide.
          </p>
          <p>
            Pendant le test, le tuteur et les corrections de tes autres exercices sont
            fermés. Une fois commencé, le test ne se refait pas avant lundi prochain.
          </p>
          <form action={startCheckpoint}>
            <button type="submit">Commencer le test</button>
          </form>
        </>
      )}
      {overview.status === "done" && (
        <p role="status">
          Tu as fait le test de cette semaine. Le prochain ouvre lundi.
        </p>
      )}
      {overview.status === "nothing-studied" && (
        <p role="status">{checkpointErrors["nothing-studied"]}</p>
      )}
      <Results overview={overview} />
      <p>
        <Link href="/">Retour à l&apos;accueil</Link>
      </p>
    </>
  );
}
