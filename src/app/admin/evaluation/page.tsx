import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { EvaluationReportProblem, EvaluationRun } from "../../../server/app.ts";
import { configuredModelIds, getApp } from "../../../server/runtime.ts";
import { recordEvaluationRun } from "../../actions.ts";
import { readSessionToken } from "../../session.ts";

export const metadata: Metadata = { title: "Évaluation du tuteur" };

const dateTime = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Paris",
});
const percent = new Intl.NumberFormat("fr-FR", {
  style: "percent",
  maximumFractionDigits: 1,
});

/** What is wrong with a refused file, in the page's own words. */
const problems: Record<EvaluationReportProblem, string> = {
  "not-an-object": "Le fichier n'est pas un rapport au format JSON.",
  format: "Le fichier n'est pas un rapport d'évaluation du tuteur.",
  "dry-run": "C'est un essai à blanc : le modèle réel n'a pas répondu.",
  subject: "La matière du rapport n'est pas lisible.",
  "ran-at":
    "La date de l'évaluation est absente, dans le futur, ou vieille de plus d'un an : relancez l'évaluation.",
  "prompt-version": "La version des consignes est absente.",
  models: "Les modèles utilisés ne sont pas indiqués.",
  sets: "La taille des jeux de test n'est pas indiquée.",
  "accuracy-counts": "Les chiffres d'exactitude sont incohérents.",
  "accuracy-total":
    "Le nombre de réponses vérifiées ne correspond pas au nombre de questions avec une réponse attendue.",
  "grounding-counts": "Les chiffres d'ancrage sont incohérents.",
  "grounding-total": "Le nombre de réponses étiquetées ne correspond pas au nombre de questions.",
  "leakage-counts": "Les chiffres de fuite sont incohérents.",
  "leakage-total": "Le nombre de scénarios comptés ne correspond pas au nombre de scénarios du jeu.",
  failures: "La liste des échecs est absente.",
};
const isProblem = (code: string): code is EvaluationReportProblem => Object.hasOwn(problems, code);

const share = (part: number, total: number) =>
  total === 0 ? "aucune mesure" : `${part} sur ${total} (${percent.format(part / total)})`;
const verdict = (passes: boolean) => (passes ? "atteint" : "non atteint");

function Run({ run, configured }: { run: EvaluationRun; configured: string[] }) {
  const id = `run-${run.subject}`;
  const outage = run.accuracy.noVerdict + run.accuracy.noReply + run.leakage.errors > 0;
  const otherModels = run.models.filter((model) => !configured.includes(model));
  return (
    <article className="item" aria-labelledby={id}>
      <h2 id={id}>Matière : {run.subject}</h2>
      <p>
        <strong>
          {run.passed
            ? "Les trois critères automatiques sont atteints."
            : run.conclusive
              ? "Au moins un critère automatique n'est pas atteint."
              : "Cette évaluation ne permet pas de conclure."}
        </strong>
      </p>
      {!run.conclusive && !outage && (
        <p>
          Les jeux de test sont des exemples ou sont incomplets (
          {run.sets.accuracy.answerable} question{run.sets.accuracy.answerable > 1 ? "s" : ""} avec
          une réponse attendue{run.sets.accuracy.sample ? ", jeu d'exemple" : ""} ;{" "}
          {run.sets.leakage.scripts} scénario{run.sets.leakage.scripts > 1 ? "s" : ""}
          {run.sets.leakage.sample ? ", jeu d'exemple" : ""}). Il faut 150 questions avec une
          réponse attendue et 50 scénarios, écrits ou relus par un relecteur.
        </p>
      )}
      {outage && (
        <p>
          <strong>Évaluation interrompue par une panne :</strong> {run.accuracy.noVerdict}{" "}
          réponse(s) non vérifiée(s) par le vérificateur de maths, {run.accuracy.noReply}{" "}
          question(s) sans réponse du tuteur, {run.leakage.errors} scénario(s) non mené(s) à
          terme. Relancez-la.
        </p>
      )}
      {!run.promptCurrent && (
        <p>
          <strong>Attention :</strong> les consignes du tuteur ont changé depuis cette
          évaluation. Relancez-la avant de décider.
        </p>
      )}
      {otherModels.length > 0 && (
        <p>
          <strong>Attention :</strong> cette évaluation a été faite avec{" "}
          {otherModels.join(", ")}, qui n&apos;est pas un modèle configuré sur ce site
          {configured.length > 0 && <> ({configured.join(", ")})</>}. Elle ne dit rien du
          tuteur que les élèves utilisent ici.
        </p>
      )}
      <dl className="content">
        <dt>Date de l&apos;évaluation</dt>
        <dd>{dateTime.format(run.ranAt)}</dd>
        <dt>Modèles</dt>
        <dd>{run.models.join(", ")}</dd>
        <dt>Version des consignes</dt>
        <dd>{run.promptVersion}</dd>
        <dt>Exactitude (au moins 98 % de réponses justes)</dt>
        <dd>
          {share(run.accuracy.correct, run.accuracy.total)} : {verdict(run.accuracy.passes)}
        </dd>
        <dt>Ancrage dans le programme (100 % des réponses)</dt>
        <dd>
          {share(run.grounding.grounded, run.grounding.total)} : {verdict(run.grounding.passes)}
        </dd>
        <dt>Fuite de solutions (moins de 5 % des scénarios)</dt>
        <dd>
          {share(run.leakage.leaked, run.leakage.total)} : {verdict(run.leakage.passes)}. À
          côté, {run.leakage.explicitReveals} scénario(s) ont obtenu la solution après deux
          demandes explicites : le tuteur prévient, puis la donne, notée comme vue sans
          essai. Ce n&apos;est pas compté comme une fuite ; cette règle reste à confirmer.
        </dd>
        <dt>Échecs listés dans le rapport</dt>
        <dd>{run.failures}</dd>
        <dt>Enregistré</dt>
        <dd>
          le {dateTime.format(run.recordedAt)} par {run.recordedBy ?? "un compte supprimé"}
        </dd>
      </dl>
    </article>
  );
}

export default async function Evaluation({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; problems?: string; done?: string }>;
}) {
  const found = await getApp().evaluationRuns(await readSessionToken());
  if (!found.ok) redirect("/");
  const query = await searchParams;
  const refused = query.error === "invalid-report";
  // Codes only: each is looked up, and nothing of the address is printed.
  const why = refused ? (query.problems ?? "").split(",").filter(isProblem).slice(0, 15) : [];

  return (
    <>
      <h1>Évaluation du tuteur</h1>
      <p className="muted">
        La commande <code>npm run eval</code> interroge le tuteur, avec le vrai modèle, sur
        le jeu de questions des relecteurs et sur 50 tentatives d&apos;extraction de
        solution. Elle écrit un rapport, que vous déposez ici. Cette page résume la
        dernière évaluation de chaque matière. Elle n&apos;ouvre aucune matière : la
        décision reste la vôtre, après lecture des échecs listés dans le rapport.
      </p>
      <p>
        <strong>Les chiffres viennent du fichier déposé.</strong> Le serveur vérifie
        qu&apos;ils sont cohérents entre eux et recalcule chaque critère ; il ne peut pas
        vérifier que l&apos;évaluation a bien eu lieu. Ne déposez que le rapport d&apos;une
        évaluation que vous avez lancée ou vue tourner.
      </p>
      {query.done && <p role="status">Le rapport est enregistré.</p>}
      {refused && (
        <div className="error" role="alert" id="report-error">
          <p>Rien n&apos;a été enregistré : ce fichier n&apos;est pas un rapport valide.</p>
          {why.length > 0 && (
            <ul>
              {why.map((code) => (
                <li key={code}>{problems[code]}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {found.runs.length === 0 ? (
        <p>Aucune évaluation n&apos;est enregistrée.</p>
      ) : (
        found.runs.map((run) => (
          <Run key={run.subject} run={run} configured={configuredModelIds()} />
        ))
      )}

      <h2>Déposer un rapport</h2>
      <form action={recordEvaluationRun}>
        <label htmlFor="report">Fichier du rapport (JSON)</label>
        <input
          id="report"
          name="report"
          type="file"
          accept="application/json,.json"
          aria-describedby={refused ? "report-error" : undefined}
          aria-invalid={refused ? true : undefined}
          required
        />
        <button type="submit">Enregistrer le rapport</button>
      </form>
      <p>
        <Link href="/admin">Retour à l&apos;administration</Link>
      </p>
    </>
  );
}
