import Link from "next/link";
import type { AttemptView, ErrorType } from "../../server/app.ts";
import { chooseErrorType, stateConfidence, submitAnswer } from "../actions.ts";
import { errorTypeLabels } from "../errors/labels.ts";
import { FlagForm } from "../flag/flag-form.tsx";
import { FocusOnArrival } from "../focus.tsx";
import { Maths } from "../maths.tsx";
import { AttemptFields } from "./attempt-fields.tsx";
import { MathsAnswer } from "./maths-answer.tsx";
import {
  confidenceLabels,
  practiceErrors,
  type AttemptOrigin,
  type PracticeRefusal,
} from "./messages.ts";

// One question as a student answers it: the confidence, the control that
// fits the item, and the feedback. Shared by the practice page and the Today
// session.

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
      <circle cx="12" cy="12" r="11" className={correct ? "verdict-right" : "verdict-wrong"} />
      <path
        d={correct ? "M6.5 12.5l3.5 3.5 7.5-8" : "M7.5 7.5l9 9m0-9l-9 9"}
        className="verdict-mark"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The tutor, opened about this attempt, with the way back to it. */
function tutorHref(attempt: string, origin: AttemptOrigin): string {
  const query = new URLSearchParams({ attempt });
  if (origin === "today") query.set("from", "today");
  else if ("code" in origin) query.set("code", origin.code);
  return `/tutor?${query}`;
}

/** Where the link under the feedback leads. */
type Next = { href: string; label: string };

/**
 * The cause the wrong answer is put down to: the one proposed, which the
 * student keeps or changes, then the one they chose.
 */
function ErrorTypeForm({
  attempt,
  origin,
  eventId,
  error,
}: {
  attempt: string;
  origin: AttemptOrigin;
  eventId: string;
  error: { type: ErrorType; chosen: boolean };
}) {
  return (
    <form action={chooseErrorType} className="error-type">
      <AttemptFields attempt={attempt} origin={origin} />
      <input type="hidden" name="event" value={eventId} />
      <p>
        {error.chosen ? "Tu as classé cette erreur : " : "Cause proposée pour cette erreur : "}
        <strong>{errorTypeLabels[error.type]}</strong>.
      </p>
      <div className="field">
        <label htmlFor="error-type">
          {error.chosen ? "Changer la cause de l'erreur" : "D'après toi, quelle est la cause ?"}
        </label>
        <select id="error-type" name="type" defaultValue={error.type}>
          {(Object.keys(errorTypeLabels) as ErrorType[]).map((type) => (
            <option key={type} value={type}>
              {errorTypeLabels[type]}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" className="secondary">
        Enregistrer la cause
      </button>
    </form>
  );
}

function Feedback({
  attempt,
  origin,
  result,
  next,
}: {
  attempt: AttemptView;
  origin: AttemptOrigin;
  result: NonNullable<AttemptView["result"]>;
  next: Next;
}) {
  const { correct, solution } = result;
  const selfGraded = attempt.answerInput === "self-grade";
  return (
    // A status region: a screen reader announces the verdict when the page
    // comes back graded.
    // It takes the focus when a page asks for it: see `FocusOnArrival`.
    <section
      role="status"
      aria-labelledby="feedback"
      className="feedback"
      id="verdict"
      tabIndex={-1}
    >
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
      {result.error && (
        <ErrorTypeForm
          attempt={attempt.id}
          origin={origin}
          eventId={result.eventId}
          error={result.error}
        />
      )}
      <p>
        <Link href={next.href} prefetch={false}>
          {next.label}
        </Link>
      </p>
    </section>
  );
}

/** The control that fits the item. Locked until confidence is stated. */
function AnswerControl({
  attempt,
  origin,
  errorId,
}: {
  attempt: AttemptView;
  origin: AttemptOrigin;
  /** The id of the error message shown above, when it is about the answer. */
  errorId?: string;
}) {
  const locked = attempt.confidence === null;
  const fields = <AttemptFields attempt={attempt.id} origin={origin} />;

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
          <fieldset disabled={locked} aria-describedby={errorId}>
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
              aria-describedby={errorId}
              aria-invalid={errorId ? true : undefined}
              required
            />
          </div>
          <button type="submit" disabled={locked}>
            Valider
          </button>
        </form>
      );
    case "maths":
      return <MathsAnswer attempt={attempt.id} origin={origin} disabled={locked} />;
  }
}

/**
 * Where the keyboard focus goes when a question's page arrives or comes
 * back: to the verdict once the answer is graded, to the page's heading
 * before. The heading carries `id="step"` and `tabIndex={-1}`.
 */
export function AttemptFocus({ attempt }: { attempt: AttemptView }) {
  const graded = attempt.result !== null;
  return (
    <FocusOnArrival
      target={graded ? "verdict" : "step"}
      when={`${attempt.id} ${attempt.confidence} ${graded}`}
    />
  );
}

/**
 * The question, the teacher's check, the confidence, and then the answer
 * control or, once graded, the feedback with the link onwards. `error` is
 * the reason an earlier submission was refused, as the query string names it.
 */
export function AttemptPanel({
  attempt,
  origin,
  next,
  error,
}: {
  attempt: AttemptView;
  origin: AttemptOrigin;
  next: Next;
  error?: string;
}) {
  const { item } = attempt;
  const prompt = (item.body as { prompt: string }).prompt;
  const message =
    attempt.result === null && error
      ? practiceErrors[error as PracticeRefusal]
      : undefined;

  return (
    <>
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
        <p className="error" role="alert" id="attempt-error">
          {message}
        </p>
      )}

      {attempt.confidence === null ? (
        <form action={stateConfidence}>
          <AttemptFields attempt={attempt.id} origin={origin} />
          <fieldset aria-describedby={message && "attempt-error"}>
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
        <AnswerControl
          attempt={attempt}
          origin={origin}
          errorId={message && attempt.confidence !== null ? "attempt-error" : undefined}
        />
      ) : (
        <Feedback attempt={attempt} origin={origin} result={attempt.result} next={next} />
      )}

      {attempt.result === null && (
        <p className="help">
          <Link href={tutorHref(attempt.id, origin)} prefetch={false}>
            Demander de l&apos;aide au tuteur
          </Link>
        </p>
      )}

      {/* A form of its own for each question served. */}
      <FlagForm key={attempt.id} item={item.id} flagged={attempt.flagged} />
    </>
  );
}
