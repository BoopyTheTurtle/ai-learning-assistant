import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ChainStep, ChainView } from "../../../server/app.ts";
import { getApp } from "../../../server/runtime.ts";
import { advanceChain, startChain } from "../../actions.ts";
import { FlagForm } from "../../flag/flag-form.tsx";
import { FocusOnArrival } from "../../focus.tsx";
import { Maths } from "../../maths.tsx";
import { stageLabels } from "../../review/items/labels.ts";
import { readSessionToken } from "../../session.ts";
import { Proposal } from "../proposal.tsx";

export const metadata: Metadata = { title: "Exemple guidé" };

/** How a step behind the cursor was passed, in words. */
const stepLabels: Record<Exclude<ChainStep["status"], "current" | "pending">, string | null> = {
  shown: null,
  given: "Étape donnée",
  confirmed: "Étape validée",
  covered: "Étape couverte par ton raccourci",
  revealed: "Étape affichée après deux essais",
};

function Step({ step }: { step: ChainStep }) {
  if (!("text" in step)) {
    return (
      <li>
        {step.status === "current" ? (
          <strong>À toi : propose cette étape.</strong>
        ) : (
          <span className="muted">Étape à trouver ensuite.</span>
        )}
      </li>
    );
  }
  const label = stepLabels[step.status];
  return (
    <li>
      {label && (
        <>
          <span className="state">{label}</span>{" "}
        </>
      )}
      <Maths text={step.text} />
      {step.status === "revealed" && step.expected !== undefined && (
        <>
          {" "}
          <span className="muted">
            (résultat attendu : <code>{step.expected}</code>)
          </span>
        </>
      )}
    </li>
  );
}

function Stage({
  stage,
  number,
}: {
  stage: ChainView["stages"][number];
  number: number;
}) {
  const id = `stage-${stage.kind}`;
  return (
    <section aria-labelledby={id} className="chain-stage">
      <h2 id={id}>
        Partie {number} sur 3 · {stageLabels[stage.kind]}
      </h2>
      <p className="question">
        <Maths text={stage.statement} />
      </p>
      <ol>
        {stage.steps.map((step, index) => (
          <Step key={index} step={step} />
        ))}
      </ol>
    </section>
  );
}

/** What the chain pages show while a checkpoint is open. */
function ClosedForCheckpoint() {
  return (
    <>
      <h1>Exemple guidé</h1>
      <p role="status">
        Ton test de la semaine est en cours : les exemples guidés montrent des solutions,
        ils rouvrent dès qu&apos;il sera terminé. Rien n&apos;est perdu de ta progression.
      </p>
      <p>
        <Link href="/checkpoint" prefetch={false}>
          Reprendre mon test de la semaine
        </Link>
      </p>
    </>
  );
}

export default async function Chain({
  params,
  searchParams,
}: {
  params: Promise<{ itemId: string }>;
  searchParams: Promise<{ attempt?: string }>;
}) {
  const { itemId } = await params;
  const query = await searchParams;
  const session = await readSessionToken();
  const here = `/chain/${encodeURIComponent(itemId)}`;

  if (!query.attempt) {
    // Reading the page opens nothing: starting a chain is the student's act.
    const intro = await getApp().chainIntro(session, itemId);
    if (!intro.ok) {
      if (intro.reason === "not-signed-in") redirect("/sign-in");
      if (intro.reason === "not-active") redirect("/");
      if (intro.reason === "checkpoint-open") return <ClosedForCheckpoint />;
      if (intro.reason !== "locked") notFound();
      return (
        <>
          <h1>Exemple guidé</h1>
          <p>
            Cette partie est verrouillée : elle s&apos;ouvre quand ce qu&apos;il faut
            maîtriser d&apos;abord est solide. Le programme indique quoi.
          </p>
          <p>
            <Link href="/programme">Retour au programme</Link>
          </p>
        </>
      );
    }
    if (intro.openChainAttemptId) {
      redirect(`${here}?attempt=${encodeURIComponent(intro.openChainAttemptId)}`);
    }
    return (
      <>
        <h1>
          <Maths text={intro.title} />
        </h1>
        <p>
          Un exemple guidé en trois parties : un exemple résolu, un exemple à compléter,
          puis un exercice en autonomie.
        </p>
        {intro.completed && (
          <p>
            Tu as déjà terminé cette chaîne. La refaire entretient ta mémoire, mais ne
            compte plus dans ta maîtrise : tu en as déjà vu toutes les étapes.
          </p>
        )}
        <form action={startChain}>
          <input type="hidden" name="item" value={itemId} />
          <button type="submit">{intro.completed ? "Recommencer" : "Commencer"}</button>
        </form>
        <p>
          <Link href="/programme">Retour au programme</Link>
        </p>
      </>
    );
  }

  const found = await getApp().chain(session, query.attempt);
  if (!found.ok) {
    if (found.reason === "not-signed-in") redirect("/sign-in");
    if (found.reason === "checkpoint-open") return <ClosedForCheckpoint />;
    redirect(found.reason === "not-found" ? "/programme" : "/");
  }
  const { chain } = found;
  if (chain.item.id !== itemId) notFound();
  const stage = chain.stages.at(-1)!;
  const fields = (
    <>
      <input type="hidden" name="item" value={itemId} />
      <input type="hidden" name="chain" value={chain.id} />
    </>
  );

  return (
    <>
      <h1 id="chain-title" tabIndex={-1}>
        <Maths text={chain.item.title} />
      </h1>
      {/* After each step the reader starts again from the part in hand. */}
      <FocusOnArrival
        target={chain.completed ? "chain-done" : "chain-title"}
        when={`${chain.id} ${chain.stages.length} ${chain.completed}`}
      />
      <p className="checked">
        <strong>Vérifié par un enseignant</strong>
        <br />
        <span className="muted">
          Source : {chain.item.source} · Licence : {chain.item.licence} ·{" "}
          {chain.item.attribution}
        </span>
      </p>

      {chain.stages.map((entry, index) => (
        <Stage key={entry.kind} stage={entry} number={index + 1} />
      ))}

      {chain.completed ? (
        <section role="status" aria-labelledby="chain-done-title" id="chain-done" tabIndex={-1} className="feedback">
          <h2 id="chain-done-title">Chaîne terminée</h2>
          <p>
            {chain.wrongProposals >= 3
              ? "Tu es allé au bout, mais avec trois propositions fausses ou plus : la chaîne compte comme une erreur et reviendra bientôt."
              : chain.solutionRevealed
                ? "Tu es allé au bout en ayant vu la solution d'une étape : cette chaîne ne compte pas dans ta maîtrise."
                : chain.wrongProposals > 0
                  ? "Tu es allé au bout avec une ou deux propositions fausses : la chaîne compte comme une réussite avec aide."
                  : "Tu as mené l'exercice en autonomie jusqu'au bout, sans erreur : c'est enregistré dans ta progression."}
          </p>
          <p>
            <Link href={here} prefetch={false}>
              Refaire cette chaîne
            </Link>
          </p>
        </section>
      ) : chain.current ? (
        // A new form for each step: the field starts empty.
        <Proposal
          key={`${chain.current.stage} ${chain.current.step}`}
          item={itemId}
          chain={chain.id}
          stepNumber={chain.current.step + 1}
          canReveal={chain.current.canReveal}
        />
      ) : (
        <form action={advanceChain}>
          {fields}
          {stage.kind === "half" && (
            <p role="status">
              <strong>Exemple complété.</strong> Toutes les étapes sont justes.
            </p>
          )}
          <button type="submit">
            {stage.kind === "worked"
              ? "J'ai compris : passer à l'exemple à compléter"
              : "Passer à l'exercice en autonomie"}
          </button>
        </form>
      )}

      {!chain.completed && (
        <p className="help">
          <Link href={`/tutor?chain=${encodeURIComponent(chain.id)}`} prefetch={false}>
            Demander de l&apos;aide au tuteur
          </Link>
        </p>
      )}

      <FlagForm key={chain.id} item={itemId} flagged={chain.flagged} />

      <p>
        <Link href="/programme">Retour au programme</Link>
      </p>
    </>
  );
}
