import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { CoverageCategory } from "../../../server/app.ts";
import { getApp } from "../../../server/runtime.ts";
import { readSessionToken } from "../../session.ts";

export const metadata: Metadata = { title: "Rapport de couverture" };

const categories: { key: CoverageCategory; label: string }[] = [
  { key: "review-questions", label: "Questions de révision" },
  { key: "chains", label: "Chaînes d'exemples résolus" },
  { key: "exam-tasks", label: "Sujets type bac" },
  { key: "summaries", label: "Fiches de synthèse" },
];

export default async function Coverage({
  searchParams,
}: {
  searchParams: Promise<{ programme?: string }>;
}) {
  const session = await readSessionToken();
  const listed = await getApp().listProgrammes(session);
  if (!listed.ok) redirect("/");
  const query = await searchParams;
  const programme =
    listed.programmes.find((entry) => entry.id === query.programme) ??
    listed.programmes.find((entry) => entry.status !== "draft") ??
    listed.programmes[0];
  const found = programme ? await getApp().coverageReport(session, programme.id) : null;
  if (found && !found.ok) redirect("/");
  const report = found?.report;

  return (
    <>
      <h1>Rapport de couverture</h1>
      <p className="muted">
        Pour chaque chapitre, les contenus approuvés et en circulation, comparés aux
        objectifs. Un chapitre est une section du programme officiel ; dans un programme
        sans section, chaque partie compte comme un chapitre. Les questions de révision
        regroupent les questions de rappel, les réponses courtes et les QCM. Un contenu
        rattaché à plusieurs chapitres compte dans chacun. Un contenu en attente,
        rejeté, retiré ou d&apos;un lot de licence fermé ne compte pas.
      </p>
      {programme && report ? (
        <>
          <form action="/review/coverage" method="get">
            <div className="field">
              <label htmlFor="programme">Programme</label>
              <select id="programme" name="programme" defaultValue={programme.id}>
                {listed.programmes.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.title}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="secondary">
              Afficher
            </button>
          </form>

          <h2>{report.programme.title}</h2>
          <p role="status">
            <strong>
              {report.gatePasses
                ? "Critère de couverture atteint : chaque chapitre du périmètre atteint chaque objectif."
                : "Critère de couverture non atteint : il manque des contenus."}
            </strong>
          </p>
          <p>
            {report.examSpec
              ? `Périmètre : les chapitres sur lesquels peut porter l'épreuve de la session ${report.examSpec.sessionYear}, d'après les règles d'épreuve chargées. Les autres sont notés « hors périmètre » et ne comptent pas dans le critère.`
              : "Aucune règle d'épreuve n'est chargée pour cette matière : tous les chapitres comptent dans le critère. Chargez-les pour limiter le périmètre aux chapitres évalués."}
          </p>
          <p>
            Objectifs par chapitre{report.depth === "light" ? " (matière allégée)" : ""} :{" "}
            {categories
              .map(({ key, label }) => `${label.toLowerCase()} : ${report.targets[key]}`)
              .join(" ; ")}
            .
          </p>
          {report.chapters.length === 0 ? (
            <p>Ce programme n&apos;a aucun chapitre.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <caption>Contenus approuvés par chapitre, sur l&apos;objectif</caption>
                <thead>
                  <tr>
                    <th scope="col">Chapitre</th>
                    {categories.map(({ key, label }) => (
                      <th scope="col" key={key}>
                        {label}
                      </th>
                    ))}
                    <th scope="col">État</th>
                  </tr>
                </thead>
                <tbody>
                  {report.chapters.map((chapter) => (
                    <tr key={chapter.code}>
                      <th scope="row">
                        {chapter.code} · {chapter.wording}
                      </th>
                      {categories.map(({ key }) => (
                        <td key={key}>
                          {chapter.counts[key]} / {report.targets[key]}
                          {chapter.missing[key] > 0 && <> (manque {chapter.missing[key]})</>}
                        </td>
                      ))}
                      <td>
                        {chapter.complete ? "complet" : "incomplet"}
                        {!chapter.inScope && ", hors périmètre"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {report.outsideChapters > 0 && (
            <p>
              {report.outsideChapters} contenu(s) approuvé(s) ne sont rattachés à aucun
              chapitre et ne comptent nulle part.
            </p>
          )}
          <p>
            <Link href={`/review/items?programme=${report.programme.id}`}>
              Relecture des contenus de ce programme
            </Link>
          </p>
        </>
      ) : (
        <p>Aucun programme n&apos;est chargé.</p>
      )}
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
