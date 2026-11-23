import Link from "next/link";
import { redirect } from "next/navigation";
import type { Programme, ProgrammeNode } from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { typeLabels } from "../review/programmes/labels.ts";
import { readSessionToken } from "../session.ts";

type Requirement = { wording: string; level: string };

const levelLabels: Record<string, string> = { premiere: "Première" };

function Leaf({
  node,
  requires,
}: {
  node: ProgrammeNode;
  requires: Map<string, Requirement[]>;
}) {
  return (
    <li className="node">
      <span className="muted">{typeLabels[node.type]}</span>
      <br />
      {node.wording}
      <Prerequisites of={node} requires={requires} />
      {node.children.length > 0 && (
        <ul className="tree">
          {node.children.map((child) => (
            <Branch key={child.code} node={child} requires={requires} />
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
      {needed
        .map((requirement) =>
          levelLabels[requirement.level]
            ? `${requirement.wording} (${levelLabels[requirement.level]})`
            : requirement.wording,
        )
        .join(" ; ")}
    </p>
  );
}

function Branch({
  node,
  requires,
}: {
  node: ProgrammeNode;
  requires: Map<string, Requirement[]>;
}) {
  const container = node.type === "theme" || node.type === "chapter";
  if (!container) return <Leaf node={node} requires={requires} />;
  return (
    <li className="node">
      <details open={node.type === "theme"}>
        <summary>
          <strong>{node.wording}</strong>
        </summary>
        <Prerequisites of={node} requires={requires} />
        <ul className="tree">
          {node.children.map((child) => (
            <Branch key={child.code} node={child} requires={requires} />
          ))}
        </ul>
      </details>
    </li>
  );
}

function Subject({ programme }: { programme: Programme }) {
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
          <Branch key={node.code} node={node} requires={requires} />
        ))}
      </ul>
    </section>
  );
}

export default async function ProgrammeMap() {
  const map = await getApp().programmeMap(await readSessionToken());
  if (!map.ok) redirect("/");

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
          <Subject key={programme.id} programme={programme} />
        ))
      )}
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
