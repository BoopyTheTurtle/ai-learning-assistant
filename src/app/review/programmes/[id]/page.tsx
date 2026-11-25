import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ProgrammeNode, SignOffResult } from "../../../../server/app.ts";
import { getApp } from "../../../../server/runtime.ts";
import { signOffProgramme } from "../../../actions.ts";
import { Maths } from "../../../maths.tsx";
import { currentAccount, readSessionToken } from "../../../session.ts";
import { statusLabels, typeLabels } from "../labels.ts";

export const metadata: Metadata = { title: "Programme officiel" };

type Refusal = Extract<SignOffResult, { ok: false }>["reason"];

const errors: Partial<Record<Refusal, string>> = {
  "already-signed-off": "Ce programme est déjà validé.",
  "prerequisite-on-draft":
    "Ce programme s'appuie sur un autre programme encore en brouillon. Valide d'abord celui-là.",
  "loaded-by-you":
    "Tu as chargé ce programme : la validation doit venir d'une autre personne.",
  "unreadable-wording":
    "Un passage est marqué illisible. Il faut corriger le fichier et le recharger avant de valider.",
};

function Node({ node, sourceUrl }: { node: ProgrammeNode; sourceUrl: string }) {
  const container = node.type === "theme" || node.type === "chapter";
  return (
    <li className={node.transcribed ? "node transcribed" : "node"}>
      <span className="muted">
        {node.code} · {typeLabels[node.type]}
        {node.page !== null && (
          <>
            {" · "}
            <a href={`${sourceUrl}#page=${node.page}`} target="_blank" rel="noreferrer">
              p. {node.page}
            </a>
          </>
        )}
        {node.transcribed && " · formule transcrite à la main, à vérifier"}
      </span>
      <br />
      {container ? (
        <strong>
          <Maths text={node.wording} />
        </strong>
      ) : (
        <Maths text={node.wording} />
      )}
      {node.children.length > 0 && (
        <ul className="tree">
          {node.children.map((child) => (
            <Node key={child.code} node={child} sourceUrl={sourceUrl} />
          ))}
        </ul>
      )}
    </li>
  );
}

export default async function ProgrammePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const account = await currentAccount();
  if (!account || account.role === "student") redirect("/");
  const { id } = await params;
  const found = await getApp().getProgramme(await readSessionToken(), id);
  if (!found.ok) notFound();
  const { programme } = found;
  const { error } = await searchParams;
  const message = error ? errors[error as Refusal] : undefined;

  return (
    <>
      <h1>{programme.title}</h1>
      <p>
        {programme.boReference} · NOR {programme.nor} · rentrées{" "}
        {programme.firstSchoolYear} à {programme.lastSchoolYear ?? "…"} ·{" "}
        <strong>{statusLabels[programme.status]}</strong>
      </p>
      <p>
        <a href={programme.sourceUrl} target="_blank" rel="noreferrer">
          Ouvrir le texte officiel
        </a>
      </p>
      {programme.signedOffBy && programme.signedOffAt && (
        <p>
          Validé par {programme.signedOffBy} le{" "}
          {programme.signedOffAt.toLocaleDateString("fr-FR", {
            dateStyle: "long",
            timeZone: "Europe/Paris",
          })}
          .
        </p>
      )}
      {message && (
        <p className="error" role="alert" id="sign-off-error">
          {message}
        </p>
      )}

      {programme.status === "draft" && (
        <form action={signOffProgramme}>
          <input type="hidden" name="id" value={programme.id} />
          <p>
            Compare chaque nœud au texte officiel, mot pour mot. Les formules,
            écrites en LaTeX entre signes dollar dans le fichier, sont
            affichées mises en forme. Une fois validé, le texte ne peut plus
            être modifié.
          </p>
          <label className="check">
            <input
              type="checkbox"
              name="checked"
              aria-describedby={message && "sign-off-error"}
              required
            />
            J&apos;ai comparé l&apos;arbre au texte officiel, nœud par nœud.
          </label>
          <button type="submit">Valider le programme</button>
        </form>
      )}

      <ul className="tree">
        {programme.nodes.map((node) => (
          <Node key={node.code} node={node} sourceUrl={programme.sourceUrl} />
        ))}
      </ul>

      {programme.prerequisites.length > 0 && (
        <>
          <h2>Prérequis</h2>
          <ul>
            {programme.prerequisites.map((link) => (
              <li key={`${link.node}-${link.requires}`}>
                {link.node} demande {link.requires}
              </li>
            ))}
          </ul>
        </>
      )}
      <p>
        <Link href="/review/programmes">Retour aux programmes</Link>
      </p>
    </>
  );
}
