import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { AttemptView, Confidence, Solution } from "../../../server/app.ts";
import { getApp } from "../../../server/runtime.ts";
import { stateConfidence, submitAnswer } from "../../actions.ts";
import { Maths } from "../../maths.tsx";
import { readSessionToken } from "../../session.ts";
import { MathsAnswer } from "../maths-answer.tsx";
import { practiceErrors, type PracticeRefusal } from "../messages.ts";

const confidenceLabels: Record<Confidence, string> = {
  1: "Je ne sais pas",
  2: "Pas sûr",
  3: "Assez sûr",
  4: "Certain",
};

/** A tick or a cross, named for those who cannot see it. */
function Verdict({ correct }: { correct: boolean }) {
  return (
    <svg
      className="verdict"
      role="img"
      aria-label={correct ? "Correct" : "Incorrect"}
      viewBox="0 0 24 24"
      width="28"
      height="28"
    >
      <circle cx="12" cy="12" r="11" fill={correct ? "#1b6e3c" : "#b00020"} />
      <path
        d={correct ? "M6.5 12.5l3.5 3.5 7.5-8" : "M7.5 7.5l9 9m0-9l-9 9"}
        fill="none"
        stroke="#fff"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Feedback({
  attempt,
  result,
  next,
}: {
  attempt: AttemptView;
  result: { correct: boolean; solution: Solution };
  next: string;
}) {
  const { correct, solution } = result;
  const selfGraded = attempt.answerInput === "self-grade";
  return (
    // A status region: a screen reader announces the verdict when the page
    // comes back graded.
    <section role="status" aria-labelledby="feedback" className="feedback">
      <h2 id="feedback">
        <Verdict correct={correct} />{" "}
        {selfGraded
          ? correct
            ? "Tu le savais"
            : "À revoir"
          : correct
            ? "Bonne réponse"
            : "Ce n'est pas la bonne réponse"}
      </h2>
      <p>
        <strong>La bonne réponse :</strong>{" "}
        <Maths text={"answer" in solution ? solution.answer : solution.choice.text} />
      </p>
      {solution.explanation && (
        <p>
          <strong>Explication :</strong> <Maths text={solution.explanation} />
        </p>
      )}
      <p>
        <Link href={next} prefetch={false}>
          Question suivante
        </Link>
      </p>
    </section>
  );
}

/** The fields every practice form carries back to its action. */
function AttemptFields({
  attempt,
  code,
  again,
}: {
  attempt: string;
  code: string;
  again: boolean;
}) {
  return (
    <>
      <input type="hidden" name="attempt" value={attempt} />
      <input type="hidden" name="code" value={code} />
      {again && <input type="hidden" name="again" value="1" />}
    </>
  );
}

/** The control that fits the item. Locked until confidence is stated. */
function AnswerControl({
  attempt,
  code,
  again,
}: {
  attempt: AttemptView;
  code: string;
  again: boolean;
}) {
  const locked = attempt.confidence === null;
  const fields = <AttemptFields attempt={attempt.id} code={code} again={again} />;

  switch (attempt.answerInput) {
    case "self-grade":
      if (attempt.revealed === null) {
        return (
          <p className="muted">
            La réponse s&apos;affichera quand tu auras indiqué ta confiance.
          </p>
        );
      }
      return (
        <form action={submitAnswer}>
          {fields}
          <p>
            <strong>Réponse :</strong> <Maths text={attempt.revealed} />
          </p>
          <button type="submit" name="knewIt" value="yes">
            Je le savais
          </button>{" "}
          <button type="submit" name="knewIt" value="no" className="secondary">
            Je ne le savais pas
          </button>
        </form>
      );
    case "choice": {
      const { choices } = attempt.item.body as {
        choices: { key: string; text: string }[];
      };
      return (
        <form action={submitAnswer}>
          {fields}
          <fieldset disabled={locked}>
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
          <button type="submit" disabled={locked}>
            Valider
          </button>
        </form>
      );
    }
    case "text":
      return (
        <form action={submitAnswer}>
          {fields}
          <div className="field">
            <label htmlFor="text-answer">Ta réponse</label>
            <input
              id="text-answer"
              name="text"
              type="text"
              maxLength={500}
              autoComplete="off"
              disabled={locked}
              required
            />
          </div>
          <button type="submit" disabled={locked}>
            Valider
          </button>
        </form>
      );
    case "maths":
      return (
        <MathsAnswer attempt={attempt.id} code={code} again={again} disabled={locked} />
      );
  }
}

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
  if (!found.ok) redirect(found.reason === "not-found" ? here : "/");
  const { attempt } = found;
  const { item } = attempt;
  const prompt = (item.body as { prompt: string }).prompt;
  const message =
    attempt.result === null && query.error
      ? practiceErrors[query.error as PracticeRefusal]
      : undefined;

  return (
    <>
      <h1>Entraînement</h1>
      <p className="question">
        <Maths text={prompt} />
      </p>
      <p className="checked">
        <strong>Vérifié par un enseignant</strong>
        <br />
        <span className="muted">
          Source : {item.source} · Licence : {item.licence} · {item.attribution}
        </span>
      </p>

      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}

      {attempt.confidence === null ? (
        <form action={stateConfidence}>
          <AttemptFields attempt={attempt.id} code={code} again={again} />
          <fieldset>
            <legend>Avant de répondre : es-tu sûr de toi ?</legend>
            {([1, 2, 3, 4] as const).map((level) => (
              <label className="check" key={level}>
                <input type="radio" name="confidence" value={level} required />
                {confidenceLabels[level]}
              </label>
            ))}
          </fieldset>
          <button type="submit">Valider ma confiance</button>
        </form>
      ) : (
        <p>
          Ta confiance : <strong>{confidenceLabels[attempt.confidence]}</strong>
        </p>
      )}

      {attempt.result === null ? (
        <AnswerControl attempt={attempt} code={code} again={again} />
      ) : (
        <Feedback attempt={attempt} result={attempt.result} next={next} />
      )}

      <p>
        <Link href="/programme">Retour au programme</Link>
      </p>
    </>
  );
}
