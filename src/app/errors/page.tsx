import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Programme, ProgrammeNode } from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { Maths } from "../maths.tsx";
import { confidenceLabels } from "../practice/messages.ts";
import { readSessionToken } from "../session.ts";
import { errorTypeLabels, percentOf, verdictLabels } from "./labels.ts";

export const metadata: Metadata = { title: "Mes erreurs" };

const day = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeZone: "Europe/Paris",
});

const plural = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

/** The official wording of each node of a programme, by code. */
function wordings(programme: Programme | undefined): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (nodes: ProgrammeNode[]) => {
    for (const node of nodes) {
      found.set(node.code, node.wording);
      walk(node.children);
    }
  };
  walk(programme?.nodes ?? []);
  return found;
}

export default async function Errors() {
  const session = await readSessionToken();
  const [log, calibration, map] = await Promise.all([
    getApp().errorLog(session),
    getApp().calibration(session),
    getApp().programmeMap(session),
  ]);
  if (!log.ok || !calibration.ok || !map.ok) {
    redirect(!log.ok && log.reason === "not-signed-in" ? "/sign-in" : "/");
  }
  const programmes = new Map(map.subjects.map((programme) => [programme.subject, programme]));
  const titleOf = (subject: string) => programmes.get(subject)?.title ?? subject;

  return (
    <>
      <h1>Mes erreurs</h1>
      <p>
        Chaque mauvaise réponse est rangée par cause. Les causes qui reviennent le plus
        souvent sont celles à travailler en premier.
      </p>

      {log.subjects.length === 0 ? (
        <p>Aucune erreur pour l&apos;instant : rien à travailler ici.</p>
      ) : (
        log.subjects.map((subject) => (
          <section key={subject.subject} aria-labelledby={`errors-${subject.subject}`}>
            <h2 id={`errors-${subject.subject}`}>{titleOf(subject.subject)}</h2>
            <p>{plural(subject.total, "erreur", "erreurs")}, de la cause la plus fréquente à la moins fréquente :</p>
            <ol className="ranking">
              {subject.counts.map((entry) => (
                <li key={entry.type}>
                  <strong>{errorTypeLabels[entry.type]}</strong> : {plural(entry.count, "fois", "fois")}
                  , dont {entry.confirmed} confirmée{entry.confirmed > 1 ? "s" : ""}
                </li>
              ))}
            </ol>
            <p className="hint">
              « Confirmée » : tu as choisi la cause toi-même. Les autres erreurs portent
              la cause proposée automatiquement : vérifie-la après chaque erreur pour que
              ce classement dise vrai.
            </p>
            <p>
              {/* Opening the page starts a question: never ahead of the click. */}
              <Link
                href={`/errors/set/${encodeURIComponent(subject.subject)}`}
                className="primary"
                aria-label={`Travailler mon erreur la plus fréquente : ${titleOf(subject.subject)}`}
                prefetch={false}
              >
                Travailler mon erreur la plus fréquente
              </Link>
            </p>
          </section>
        ))
      )}

      {log.recent.length > 0 && (
        <section aria-labelledby="recent-errors">
          <h2 id="recent-errors">Erreurs récentes</h2>
          <ul className="reviews">
            {log.recent.map((entry) => {
              const known = wordings(programmes.get(entry.subject));
              return (
                <li key={entry.eventId}>
                  <strong>{errorTypeLabels[entry.type]}</strong>
                  {!entry.chosen && <span className="muted"> (type proposé)</span>}
                  <br />
                  <span className="muted">{day.format(entry.at)}</span>
                  {entry.nodes.map((code) => (
                    <span key={code}>
                      <br />
                      <Maths text={known.get(code) ?? code} />
                    </span>
                  ))}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section aria-labelledby="calibration">
        <h2 id="calibration">Ma confiance face à mes résultats</h2>
        <p>
          Avant chaque réponse, tu dis à quel point tu es sûr de toi. Voici ce que cela
          donne.
        </p>
        <div className="table-scroll">
          <table>
            <caption className="sr-only">
              Pour chaque niveau de confiance : nombre de réponses, part de bonnes
              réponses, et ce que cela indique
            </caption>
            <thead>
              <tr>
                <th scope="col">Confiance</th>
                <th scope="col">Réponses</th>
                <th scope="col">Réussite</th>
                <th scope="col">Lecture</th>
              </tr>
            </thead>
            <tbody>
              {calibration.levels.map((level) => (
                <tr key={level.confidence}>
                  <th scope="row">{confidenceLabels[level.confidence]}</th>
                  <td>{level.answers}</td>
                  <td>{percentOf(level.correct, level.answers)}</td>
                  <td>{verdictLabels[level.verdict]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p>
        <Link href="/">Retour à l&apos;accueil</Link>
      </p>
    </>
  );
}
