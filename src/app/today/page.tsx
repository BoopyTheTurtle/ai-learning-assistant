import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { PastSession, StartTodayResult, TodayPhase } from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { endToday, startToday } from "../actions.ts";
import { FocusOnArrival } from "../focus.tsx";
import { AttemptPanel } from "../practice/attempt.tsx";
import { readSessionToken } from "../session.ts";
import { ReflectionForm } from "./reflection-form.tsx";

const phaseLabels: Record<TodayPhase, string> = {
  recall: "Rappel",
  review: "Révision",
  new: "Nouvelle notion",
  mixed: "Entraînement mêlé",
};

type StartRefusal = Extract<StartTodayResult, { ok: false }>["reason"];

const startErrors: Partial<Record<StartRefusal, string>> = {
  "nothing-to-do":
    "Aucune question n'est disponible pour toi aujourd'hui : il n'y a pas de séance à faire pour l'instant.",
};

const plural = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

/**
 * The session as the server gives it, read once per request: the page and
 * its title show the same thing. The server alone decides which question is
 * shown; `attempt` only asks for the feedback of an answer just given.
 */
const load = cache(async (attempt: string | undefined) =>
  getApp().today(
    await readSessionToken(),
    attempt === undefined ? undefined : { feedbackFor: attempt },
  ),
);

type Loaded = Awaited<ReturnType<typeof load>>;

/** What the page shows, in words: its heading and its document title. */
function headingOf(found: Loaded): string {
  if (!found.ok) {
    return found.reason === "finished-today" ? "Séance terminée" : "Ma séance du jour";
  }
  const { session } = found;
  const index = session.feedback?.index ?? session.currentIndex;
  if (index === null) return "Bilan de la séance";
  const step = session.steps[index]!;
  return `Question ${index + 1} sur ${session.steps.length} · ${phaseLabels[step.phase]}`;
}

type Query = { attempt?: string; error?: string };

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Query>;
}): Promise<Metadata> {
  const found = await load((await searchParams).attempt);
  return { title: `${headingOf(found)} · Assistant Terminale` };
}

/** The session ended today: what was done, and the reflection. */
function Summary({ summary }: { summary: PastSession }) {
  return (
    <>
      <h1 id="step" tabIndex={-1}>
        Séance terminée
      </h1>
      <FocusOnArrival target="step" when={summary.id} />
      <p>
        Tu as répondu à {plural(summary.stepsDone, "question", "questions")} sur{" "}
        {summary.stepsPlanned}.
      </p>
      {summary.reflection && (
        <>
          <p>
            <strong>Le plus difficile :</strong> {summary.reflection.hardest}
          </p>
          {summary.reflection.next && (
            <p>
              <strong>À revoir ensuite :</strong> {summary.reflection.next}
            </p>
          )}
        </>
      )}
      <p>
        <Link href="/">Retour à l&apos;accueil</Link>
      </p>
      <form action={startToday}>
        <input type="hidden" name="another" value="1" />
        <button type="submit" className="secondary">
          Faire une autre séance
        </button>
      </form>
    </>
  );
}

export default async function Today({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const found = await load(query.attempt);
  const heading = headingOf(found);

  if (!found.ok) {
    if (found.reason === "not-signed-in") redirect("/sign-in");
    if (found.reason === "not-active") redirect("/");
    if (found.reason === "finished-today") return <Summary summary={found.summary} />;
    if (found.reason === "checkpoint-open") {
      return (
        <>
          <h1>{heading}</h1>
          <p role="status">
            Ton test de la semaine est en cours : ta séance reprendra là où tu l&apos;as
            laissée dès qu&apos;il sera terminé.
          </p>
          <p>
            <Link href="/checkpoint" prefetch={false}>
              Reprendre mon test de la semaine
            </Link>
          </p>
        </>
      );
    }
    // No session yet: starting one is the student's own act, never a visit's.
    const message = query.error ? startErrors[query.error as StartRefusal] : undefined;
    return (
      <>
        <h1>{heading}</h1>
        {message ? (
          <>
            <p role="alert">{message}</p>
            <p>
              <Link href="/programme">Voir mon programme</Link>
            </p>
          </>
        ) : (
          <>
            <p>
              Une séance de 15 à 20 minutes : d&apos;abord ce que tu as déjà vu, puis
              tes révisions, une nouvelle notion, et un entraînement mêlé.
            </p>
            <form action={startToday}>
              <button type="submit">Commencer ma séance</button>
            </form>
          </>
        )}
        <p>
          <Link href="/">Retour à l&apos;accueil</Link>
        </p>
      </>
    );
  }

  const { session } = found;
  // The feedback the server accepted, or else the current step: never an
  // attempt of the page's own choosing.
  const attempt = session.feedback?.attempt ?? session.current;

  if (!attempt) {
    return (
      <>
        <h1 id="step" tabIndex={-1}>
          {heading}
        </h1>
        <FocusOnArrival target="step" when="reflection" />
        <p>Tu as terminé les questions. Avant de partir, prends une minute pour faire le point.</p>
        <ReflectionForm />
        <p>
          <Link href="/">Terminer plus tard</Link>
        </p>
      </>
    );
  }

  const graded = attempt.result !== null;
  return (
    <>
      <h1 id="step" tabIndex={-1}>
        {heading}
      </h1>
      <FocusOnArrival
        target={graded ? "verdict" : "step"}
        when={`${attempt.id} ${attempt.confidence} ${graded}`}
      />
      <p className="muted">
        Ma séance du jour · environ {plural(session.estimatedMinutes, "minute", "minutes")}
      </p>

      <AttemptPanel
        attempt={attempt}
        origin="today"
        next={{ href: "/today", label: "Continuer" }}
        error={query.error}
      />

      <p>
        <Link href="/">Terminer plus tard</Link>
      </p>
      {session.recallDone && !session.awaitingReflection && (
        <form action={endToday}>
          <button type="submit" className="secondary">
            Arrêter la séance ici
          </button>
        </form>
      )}
    </>
  );
}
