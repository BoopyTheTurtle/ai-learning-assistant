import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getApp } from "../../../../server/runtime.ts";
import { readSessionToken } from "../../../session.ts";
import { Body } from "../body.tsx";
import {
  dateTime,
  itemStatusLabels,
  itemTypeLabels,
  poolLabels,
} from "../labels.ts";

export const metadata: Metadata = { title: "Historique d'un contenu" };

export default async function ItemHistory({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await readSessionToken();
  const history = await getApp().itemHistory(session, id);
  if (!history.ok) {
    if (history.reason === "not-found") notFound();
    redirect("/");
  }
  const flagged = await getApp().itemFlags(session, id);
  const flagsOf = (version: number) =>
    (flagged.ok ? flagged.versions.find((entry) => entry.version === version) : undefined)
      ?.flags ?? [];

  return (
    <>
      <h1>
        Historique : {itemTypeLabels[history.type]} · {history.ref}
      </h1>
      {history.withdrawn && (
        <p>
          <strong>Retiré de la circulation</strong> le{" "}
          {dateTime.format(history.withdrawn.at)} par{" "}
          {history.withdrawn.by ?? "le système"}. Motif : {history.withdrawn.reason}
        </p>
      )}
      {[...history.versions].reverse().map((version) => (
        <article
          key={version.version}
          className="item"
          aria-labelledby={`version-${version.version}`}
        >
          <h2 id={`version-${version.version}`}>
            Version {version.version} : {itemStatusLabels[version.status]}
          </h2>
          <p className="muted">
            Créée le {dateTime.format(version.createdAt)}.
            {version.reviewedAt && (
              <>
                {" "}
                {version.status === "approved" ? "Approuvée" : "Rejetée"} par{" "}
                {version.reviewedBy} le {dateTime.format(version.reviewedAt)}.
              </>
            )}
            {version.rejectReason && <> Motif : {version.rejectReason}</>}
          </p>
          {flagsOf(version.version).length > 0 && (
            <>
              <h3>Signalements d&apos;élèves : {flagsOf(version.version).length}</h3>
              <ul>
                {flagsOf(version.version).map((flag, index) => (
                  <li key={index}>
                    {flag.reason}{" "}
                    <span className="muted">({dateTime.format(flag.at)})</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Body type={history.type} body={version.body} />
          <dl className="content">
            <dt>Source</dt>
            <dd>{version.source || "manquante"}</dd>
            <dt>Licence</dt>
            <dd>{version.licence || "manquante"}</dd>
            <dt>Attribution</dt>
            <dd>{version.attribution || "manquante"}</dd>
            <dt>Lot de licence</dt>
            <dd>{poolLabels[version.pool]}</dd>
          </dl>
        </article>
      ))}
      <p>
        <Link href="/review/items">Retour aux contenus</Link>
      </p>
    </>
  );
}
