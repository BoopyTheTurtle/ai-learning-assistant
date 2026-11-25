import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type {
  NodeProgress,
  NodeState,
  NodeType,
  Programme,
  ProgrammeNode,
  SubjectProgress,
} from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { plainText } from "../maths-parts.ts";
import { Maths } from "../maths.tsx";
import { typeLabels } from "../review/programmes/labels.ts";
import { readSessionToken } from "../session.ts";

export const metadata: Metadata = { title: "Mon programme" };

type Requirement = { code: string; wording: string; level: string };

/** What the tree needs beside the nodes themselves. */
type Context = {
  requires: Map<string, Requirement[]>;
  /** The codes of the nodes that have questions to practise. */
  practisable: Set<string>;
  /** The codes of the nodes that have worked-example chains to start. */
  guided: Set<string>;
  /** Where the student stands on each node, by code. */
  progress: Record<string, NodeProgress>;
  /** True under a locked node: the lock above is explained there. */
  underLock: boolean;
  /** The bac session whose exam decides what is examinable. */
  sessionYear: number;
  /** The notion a tutor reply sent the student to: its chapter opens. */
  focus: string | null;
};

/** True when the node is the one sought, or holds it. */
function holds(node: ProgrammeNode, code: string): boolean {
  return node.code === code || node.children.some((child) => holds(child, code));
}

const levelLabels: Record<string, string> = { premiere: "Première" };

/** Each state has its own symbol and its own words: never colour alone. */
const states: Record<NodeState, { symbol: string; label: string; meaning: string }> = {
  solid: {
    symbol: "●",
    label: "Solide",
    meaning: "tu réussis sans aide",
  },
  shaky: {
    symbol: "◐",
    label: "Fragile",
    meaning: "déjà travaillé, pas encore acquis",
  },
  untouched: {
    symbol: "○",
    label: "Pas encore travaillé",
    meaning: "aucune réponse pour l'instant",
  },
  due: {
    symbol: "↻",
    label: "À revoir",
    meaning: "une révision est arrivée à échéance",
  },
};

/** The kinds of node that show a state even before any answer. */
const tracked: readonly NodeType[] = [
  "theme",
  "chapter",
  "notion",
  "expected-skill",
  "demonstration",
  "algorithm-example",
];

function State({
  node,
  progress,
  sessionYear,
}: {
  node: ProgrammeNode;
  progress?: NodeProgress;
  sessionYear: number;
}) {
  if (!progress) return null;
  const { symbol, label } = states[progress.state];
  return (
    <>
      {(progress.state !== "untouched" || tracked.includes(node.type)) && (
        <span className={`state state-${progress.state}`}>
          <span aria-hidden="true">{symbol}</span> {label}
        </span>
      )}
      {!progress.examinable && (
        <>
          {" "}
          <span className="state state-out">Hors épreuve {sessionYear}</span>
        </>
      )}
    </>
  );
}

/**
 * Why a node is locked. Under a locked node, the lock above is not repeated:
 * only what this node itself still waits for.
 */
function Lock({
  node,
  progress,
  context,
}: {
  node: ProgrammeNode;
  progress?: NodeProgress;
  context: Context;
}) {
  if (!progress?.locked) return null;
  const own = new Set(
    (context.requires.get(node.code) ?? []).map((requirement) => requirement.code),
  );
  const blockers = context.underLock
    ? progress.lockedBy.filter((blocker) => own.has(blocker.code))
    : progress.lockedBy;
  if (blockers.length === 0) return null;
  return (
    <p className="lock">
      <strong>Verrouillé</strong> : maîtrise d&apos;abord{" "}
      {blockers.map((blocker, index) => (
        <span key={blocker.code}>
          {index > 0 && " ; "}
          <Maths text={blocker.wording} />
        </span>
      ))}
    </p>
  );
}

function Prerequisites({ of, context }: { of: ProgrammeNode; context: Context }) {
  const progress = context.progress[of.code];
  // What still locks the node is said in its lock; the rest stays here,
  // such as a prerequisite from Première.
  const blocking = new Set(
    progress?.locked ? progress.lockedBy.map((blocker) => blocker.code) : [],
  );
  const needed = (context.requires.get(of.code) ?? []).filter(
    (requirement) => !blocking.has(requirement.code),
  );
  if (needed.length === 0) return null;
  return (
    <p className="hint">
      À maîtriser d&apos;abord :{" "}
      {needed.map((requirement, index) => (
        <span key={index}>
          {index > 0 && " ; "}
          <Maths text={requirement.wording} />
          {levelLabels[requirement.level] && ` (${levelLabels[requirement.level]})`}
        </span>
      ))}
    </p>
  );
}

function Leaf({ node, context }: { node: ProgrammeNode; context: Context }) {
  const progress = context.progress[node.code];
  const below = { ...context, underLock: context.underLock || !!progress?.locked };
  return (
    <li
      className={context.focus === node.code ? "node focused" : "node"}
      id={`notion-${node.code}`}
    >
      {context.focus === node.code && (
        <p className="focus-mark">
          <strong>La notion que le tuteur t&apos;a indiquée</strong>
        </p>
      )}
      <span className="muted">{typeLabels[node.type]}</span>{" "}
      <State node={node} progress={progress} sessionYear={context.sessionYear} />
      <br />
      <Maths text={node.wording} />
      <Lock node={node} progress={progress} context={context} />
      <Prerequisites of={node} context={context} />
      {node.children.length > 0 && (
        <ul className="tree">
          {node.children.map((child) => (
            <Branch key={child.code} node={child} context={below} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Branch({ node, context }: { node: ProgrammeNode; context: Context }) {
  const container = node.type === "theme" || node.type === "chapter";
  if (!container) return <Leaf node={node} context={context} />;
  const progress = context.progress[node.code];
  const below = { ...context, underLock: context.underLock || !!progress?.locked };
  return (
    <li
      className={context.focus === node.code ? "node focused" : "node"}
      id={`notion-${node.code}`}
    >
      <details
        open={node.type === "theme" || (context.focus !== null && holds(node, context.focus))}
      >
        <summary>
          <strong>
            <Maths text={node.wording} />
          </strong>{" "}
          <State node={node} progress={progress} sessionYear={context.sessionYear} />
        </summary>
        <Prerequisites of={node} context={context} />
        <ul className="tree">
          {node.children.map((child) => (
            <Branch key={child.code} node={child} context={below} />
          ))}
        </ul>
      </details>
      {/* Outside the details, so that both show while the chapter is folded. */}
      <Lock node={node} progress={progress} context={context} />
      {node.type === "chapter" &&
        context.practisable.has(node.code) &&
        !progress?.locked && (
          <p>
            <Link
              href={`/practice/${encodeURIComponent(node.code)}`}
              aria-label={`S'entraîner : ${plainText(node.wording)}`}
              prefetch={false}
            >
              S&apos;entraîner
            </Link>
          </p>
        )}
      {node.type === "chapter" && context.guided.has(node.code) && !progress?.locked && (
        <p>
          <Link
            href={`/chains/${encodeURIComponent(node.code)}`}
            aria-label={`Exemples guidés : ${plainText(node.wording)}`}
          >
            Exemples guidés
          </Link>
        </p>
      )}
    </li>
  );
}

const decimal = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });

/** The days left before the written exam and what is still to be started. */
function Countdown({ progress }: { progress: SubjectProgress }) {
  const { daysToExam, writtenExamDate, coefficient, untouchedNotions } = progress;
  const exam =
    daysToExam === null ? (
      writtenExamDate !== null ? (
        "L'épreuve écrite est passée"
      ) : coefficient !== null ? (
        "Date de l'épreuve écrite pas encore connue"
      ) : (
        "Date et coefficient de l'épreuve écrite pas encore renseignés"
      )
    ) : daysToExam === 0 ? (
      <strong>Jour J : l&apos;épreuve écrite a lieu aujourd&apos;hui</strong>
    ) : (
      <>
        {/* "J-142" is read letter by letter: a screen reader gets the days. */}
        <strong aria-hidden="true">J-{daysToExam}</strong>
        <span className="sr-only">
          {daysToExam} jour{daysToExam > 1 ? "s" : ""}
        </span>{" "}
        avant l&apos;épreuve écrite
      </>
    );
  return (
    <p className="countdown">
      {exam}
      {coefficient !== null && ` · coefficient ${decimal.format(coefficient)}`}
      {" · "}
      {untouchedNotions === 0
        ? "toutes les notions ont été travaillées"
        : untouchedNotions === 1
          ? "1 notion pas encore travaillée"
          : `${untouchedNotions} notions pas encore travaillées`}
    </p>
  );
}

function Legend({ sessionYear }: { sessionYear: number }) {
  return (
    <section aria-labelledby="legend">
      <h2 id="legend">Légende</h2>
      <ul className="legend">
        {(Object.keys(states) as NodeState[]).map((state) => (
          <li key={state}>
            <span className={`state state-${state}`}>
              <span aria-hidden="true">{states[state].symbol}</span> {states[state].label}
            </span>{" "}
            : {states[state].meaning}
          </li>
        ))}
        <li>
          <strong>Verrouillé</strong> : s&apos;ouvre quand ce qu&apos;il faut maîtriser
          d&apos;abord est solide
        </li>
        <li>
          <strong>Hors épreuve {sessionYear}</strong> : pas au programme de
          l&apos;épreuve écrite de ta session
        </li>
      </ul>
    </section>
  );
}

function Subject({
  programme,
  progress,
  practisable,
  guided,
  sessionYear,
  focus,
}: {
  programme: Programme;
  progress: SubjectProgress;
  practisable: Set<string>;
  guided: Set<string>;
  sessionYear: number;
  focus: string | null;
}) {
  const requires = new Map<string, Requirement[]>();
  for (const link of programme.prerequisites) {
    const list = requires.get(link.node) ?? [];
    list.push({
      code: link.requires,
      wording: link.requiresWording,
      level: link.requiresLevel,
    });
    requires.set(link.node, list);
  }
  const context: Context = {
    requires,
    practisable,
    guided,
    progress: progress.nodes,
    underLock: false,
    sessionYear,
    focus,
  };
  return (
    <section>
      <h2>{programme.title}</h2>
      <Countdown progress={progress} />
      <p className="muted">
        Texte officiel : {programme.boReference}.{" "}
        <a href={programme.sourceUrl} target="_blank" rel="noreferrer">
          Lire le texte officiel (nouvel onglet)
        </a>
      </p>
      <ul className="tree">
        {programme.nodes.map((node) => (
          <Branch key={node.code} node={node} context={context} />
        ))}
      </ul>
    </section>
  );
}

export default async function ProgrammeMap({
  searchParams,
}: {
  searchParams: Promise<{ notion?: string | string[] }>;
}) {
  // Compared with the codes of the tree only, never shown.
  const { notion } = await searchParams;
  const focus = typeof notion === "string" && notion.length <= 40 ? notion : null;
  const session = await readSessionToken();
  const [map, nodes, chains, progress] = await Promise.all([
    getApp().programmeMap(session),
    getApp().practiceNodes(session),
    getApp().chainNodes(session),
    getApp().progress(session),
  ]);
  if (!map.ok || !nodes.ok || !chains.ok || !progress.ok) redirect("/");
  const guided = new Set(chains.codes);
  const waiting = progress.reviewsDue;
  const practisable = new Set(nodes.codes);
  const programmes = new Map(map.subjects.map((programme) => [programme.id, programme]));

  return (
    <>
      <h1>Mon programme</h1>
      <p>
        <Link href="/reviews" prefetch={false}>
          {waiting === 0
            ? "Aucune révision en attente"
            : waiting === 1
              ? "1 révision t'attend"
              : `${waiting} révisions t'attendent`}
        </Link>
      </p>
      {progress.subjects.length === 0 ? (
        <p>
          Aucun programme n&apos;est encore disponible pour tes enseignements.
          Les matières arrivent une à une.
        </p>
      ) : (
        <>
          <Legend sessionYear={progress.sessionYear} />
          {/* In the order of the progress: the heaviest coefficient first. */}
          {progress.subjects.map((subject) => {
            const programme = programmes.get(subject.programmeId);
            return (
              programme && (
                <Subject
                  key={programme.id}
                  programme={programme}
                  progress={subject}
                  practisable={practisable}
                  guided={guided}
                  sessionYear={progress.sessionYear}
                  focus={focus}
                />
              )
            );
          })}
        </>
      )}
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
