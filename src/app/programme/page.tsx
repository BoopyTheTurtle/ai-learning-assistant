import Link from "next/link";
import { redirect } from "next/navigation";
import type { Programme, ProgrammeNode } from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { Maths } from "../maths.tsx";
import { typeLabels } from "../review/programmes/labels.ts";
import { readSessionToken } from "../session.ts";

type Requirement = { wording: string; level: string };

/** What the tree needs beside the nodes themselves. */
type Context = {
  requires: Map<string, Requirement[]>;
  /** The codes of the nodes that have questions to practise. */
  practisable: Set<string>;
};

const levelLabels: Record<string, string> = { premiere: "Première" };

function Leaf({ node, context }: { node: ProgrammeNode; context: Context }) {
  return (
    <li className="node">
      <span className="muted">{typeLabels[node.type]}</span>
      <br />
      <Maths text={node.wording} />
      <Prerequisites of={node} requires={context.requires} />
      {node.children.length > 0 && (
        <ul className="tree">
          {node.children.map((child) => (
            <Branch key={child.code} node={child} context={context} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Prerequisites({
  of,
  requires,
}: {
  of: ProgrammeNode;
  requires: Map<string, Requirement[]>;
}) {
  const needed = requires.get(of.code);
  if (!needed) return null;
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

function Branch({ node, context }: { node: ProgrammeNode; context: Context }) {
  const container = node.type === "theme" || node.type === "chapter";
  if (!container) return <Leaf node={node} context={context} />;
  return (
    <li className="node">
      <details open={node.type === "theme"}>
        <summary>
          <strong>
            <Maths text={node.wording} />
          </strong>
        </summary>
        <Prerequisites of={node} requires={context.requires} />
        <ul className="tree">
          {node.children.map((child) => (
            <Branch key={child.code} node={child} context={context} />
          ))}
        </ul>
      </details>
      {/* Outside the details, so that it shows while the chapter is folded. */}
      {node.type === "chapter" && context.practisable.has(node.code) && (
        <p>
          <Link
            href={`/practice/${encodeURIComponent(node.code)}`}
            aria-label={`S'entraîner : ${node.wording}`}
            prefetch={false}
          >
            S&apos;entraîner
          </Link>
        </p>
      )}
    </li>
  );
}

function Subject({
  programme,
  practisable,
}: {
  programme: Programme;
  practisable: Set<string>;
}) {
  const requires = new Map<string, Requirement[]>();
  for (const link of programme.prerequisites) {
    const list = requires.get(link.node) ?? [];
    list.push({ wording: link.requiresWording, level: link.requiresLevel });
    requires.set(link.node, list);
  }
  return (
    <section>
      <h2>{programme.title}</h2>
      <p className="muted">
        Texte officiel : {programme.boReference}.{" "}
        <a href={programme.sourceUrl} target="_blank" rel="noreferrer">
          Lire le texte officiel (nouvel onglet)
        </a>
      </p>
      <ul className="tree">
        {programme.nodes.map((node) => (
          <Branch key={node.code} node={node} context={{ requires, practisable }} />
        ))}
      </ul>
    </section>
  );
}

export default async function ProgrammeMap() {
  const session = await readSessionToken();
  const [map, nodes] = await Promise.all([
    getApp().programmeMap(session),
    getApp().practiceNodes(session),
  ]);
  if (!map.ok || !nodes.ok) redirect("/");
  const practisable = new Set(nodes.codes);

  return (
    <>
      <h1>Mon programme</h1>
      {map.subjects.length === 0 ? (
        <p>
          Aucun programme n&apos;est encore disponible pour tes enseignements.
          Les matières arrivent une à une.
        </p>
      ) : (
        map.subjects.map((programme) => (
          <Subject key={programme.id} programme={programme} practisable={practisable} />
        ))
      )}
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
