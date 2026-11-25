import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { LoadProgrammeResult } from "../../../server/app.ts";
import { getApp } from "../../../server/runtime.ts";
import { loadProgramme, saveExamSpecs } from "../../actions.ts";
import { readProblems } from "../../flash.ts";
import { Problems } from "../problems.tsx";
import { currentAccount, readSessionToken } from "../../session.ts";
import { statusLabels } from "./labels.ts";

export const metadata: Metadata = { title: "Programmes officiels" };

type Refusal =
  | Extract<LoadProgrammeResult, { ok: false }>["reason"]
  | "invalid-exam-specs";

const errors: Partial<Record<Refusal, string>> = {
  "already-signed-off":
    "Ce programme est déjà validé : son texte ne peut plus être remplacé.",
  "invalid-document": "Le fichier n'est pas un programme valide.",
  "invalid-exam-specs":
    "Le fichier n'est pas un fichier d'épreuves valide. Rien n'a été enregistré.",
};

const day = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" });
const decimal = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });

export default async function Programmes({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; exams?: string }>;
}) {
  const session = await readSessionToken();
  const [listed, exams] = await Promise.all([
    getApp().listProgrammes(session),
    getApp().listExamSpecs(session),
  ]);
  if (!listed.ok || !exams.ok) redirect("/");
  const account = await currentAccount();
  const { error, exams: examsDone } = await searchParams;
  const message = error ? errors[error as Refusal] : undefined;
  const flash =
    error === "invalid-document" || error === "invalid-exam-specs"
      ? await readProblems()
      : null;

  return (
    <>
      <h1>Programmes officiels</h1>
      {examsDone === "saved" && <p role="status">Les épreuves sont enregistrées.</p>}
      {message && (
        <div className="error" role="alert" id="document-error">
          <p>{message}</p>
          <Problems flash={flash} />
        </div>
      )}
      {listed.programmes.length === 0 ? (
        <p>Aucun programme chargé.</p>
      ) : (
        <ul>
          {listed.programmes.map((programme) => (
            <li key={programme.id}>
              <Link href={`/review/programmes/${programme.id}`}>
                {programme.title}
              </Link>{" "}
              : {statusLabels[programme.status]}, {programme.nodeCount} nœuds
              dont {programme.transcribedCount} à formule transcrite
            </li>
          ))}
        </ul>
      )}

      {account?.role === "admin" && (
        <>
          <h2>Charger un programme</h2>
          <p className="muted">
            Fichier JSON produit à partir de l&apos;annexe du Bulletin officiel.
            Il remplace le brouillon du même programme.
          </p>
          <form action={loadProgramme}>
            <label htmlFor="document">Fichier du programme</label>
            <input
              id="document"
              name="document"
              type="file"
              accept="application/json,.json"
              aria-describedby={
                message && error !== "invalid-exam-specs" ? "document-error" : undefined
              }
              aria-invalid={error === "invalid-document" && message ? true : undefined}
              required
            />
            <button type="submit">Charger en brouillon</button>
          </form>
        </>
      )}

      <h2>Épreuves écrites</h2>
      {exams.specs.length === 0 ? (
        <p>Aucune épreuve enregistrée.</p>
      ) : (
        <ul>
          {exams.specs.map((spec) => (
            <li key={`${spec.sessionYear} ${spec.subject}`}>
              Session {spec.sessionYear}, {spec.subject} : coefficient{" "}
              {decimal.format(spec.coefficient)},{" "}
              {spec.writtenExamDate
                ? `le ${day.format(new Date(`${spec.writtenExamDate}T00:00:00Z`))}`
                : "date inconnue"}
              , {spec.durationMinutes} minutes. {spec.format}. Calculatrice :{" "}
              {spec.calculatorRule}.{" "}
              {spec.examinable
                ? `${spec.examinable.nodes.length} nœud(s) évaluable(s) de ${spec.examinable.programme}.`
                : "Tout le programme est évaluable."}
              {spec.notes && (
                <>
                  <br />
                  <span className="muted">{spec.notes}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {account?.role === "admin" && (
        <>
          <h3>Enregistrer des épreuves</h3>
          <p className="muted">
            Fichier JSON des épreuves d&apos;une session : coefficient, date,
            durée. Il remplace les épreuves déjà enregistrées pour la même
            session et la même matière.
          </p>
          <form action={saveExamSpecs}>
            <label htmlFor="exam-specs">Fichier des épreuves</label>
            <input
              id="exam-specs"
              name="document"
              type="file"
              accept="application/json,.json"
              aria-describedby={error === "invalid-exam-specs" ? "document-error" : undefined}
              aria-invalid={error === "invalid-exam-specs" ? true : undefined}
              required
            />
            <button type="submit">Enregistrer les épreuves</button>
          </form>
        </>
      )}
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
