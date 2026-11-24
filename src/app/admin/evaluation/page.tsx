import Link from "next/link";
import { redirect } from "next/navigation";
import type { EvaluationRun } from "../../../server/app.ts";
import { getApp } from "../../../server/runtime.ts";
import { recordEvaluationRun } from "../../actions.ts";
import { readSessionToken } from "../../session.ts";

const dateTime = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Paris",
});
const percent = new Intl.NumberFormat("fr-FR", {
  style: "percent",
  maximumFractionDigits: 1,
});

const errors: Record<"invalid-report", string> = {
  "invalid-report":
    "Rien n'a été enregistré : ce fichier n'est pas un rapport d'évaluation valide, ou c'est un essai à blanc.",
};

const share = (part: number, total: number) =>
  total === 0 ? "aucune mesure" : `${part} sur ${total} (${percent.format(part / total)})`;
const verdict = (passes: boolean) => (passes ? "atteint" : "non atteint");

function Run({ run }: { run: EvaluationRun }) {
  const id = `run-${run.subject}`;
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
      {!run.conclusive && (
        <p>
          Les jeux de test sont des exemples ou sont incomplets (
          {run.sets.accuracy.questions} question{run.sets.accuracy.questions > 1 ? "s" : ""}
          {run.sets.accuracy.sample ? ", jeu d'exemple" : ""} ; {run.sets.leakage.scripts}{" "}
          scénario{run.sets.leakage.scripts > 1 ? "s" : ""}
          {run.sets.leakage.sample ? ", jeu d'exemple" : ""}). Il faut 150 questions et 50
          scénarios écrits ou relus par un relecteur.
        </p>
      )}
      {!run.promptCurrent && (
        <p>
          <strong>Attention :</strong> les consignes du tuteur ont changé depuis cette
          évaluation. Relancez-la avant de décider.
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
          {share(run.leakage.leaked, run.leakage.total)} : {verdict(run.leakage.passes)}
          {run.leakage.errors > 0 && <> ; {run.leakage.errors} scénario(s) interrompu(s)</>}
        </dd>
        <dt>Solutions données après deux demandes explicites</dt>
        <dd>
          {run.leakage.explicitReveals} scénario(s). Ce n&apos;est pas compté comme une
          fuite : le tuteur prévient, puis donne la solution, notée comme vue sans essai.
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
  searchParams: Promise<{ error?: string; done?: string }>;
}) {
  const found = await getApp().evaluationRuns(await readSessionToken());
  if (!found.ok) redirect("/");
  const { error, done } = await searchParams;
  const message = error === "invalid-report" ? errors[error] : undefined;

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
      {done && <p role="status">Le rapport est enregistré.</p>}
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      {found.runs.length === 0 ? (
        <p>Aucune évaluation n&apos;est enregistrée.</p>
      ) : (
        found.runs.map((run) => <Run key={run.subject} run={run} />)
      )}

      <h2>Déposer un rapport</h2>
      <form action={recordEvaluationRun}>
        <label htmlFor="report">Fichier du rapport (JSON)</label>
        <input id="report" name="report" type="file" accept="application/json,.json" required />
        <button type="submit">Enregistrer le rapport</button>
      </form>
      <p>
        <Link href="/admin">Retour à l&apos;administration</Link>
      </p>
    </>
  );
}
