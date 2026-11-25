import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import type { DashboardFigure, DashboardWeek } from "../../../server/app.ts";
import { getApp } from "../../../server/runtime.ts";
import { readSessionToken } from "../../session.ts";

export const metadata: Metadata = { title: "Tableau de bord" };

const day = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" });
const when = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Paris",
});
// Costs per student are small: up to four decimals.
const euros = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const percent = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const points = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

const NO_DATA = "aucune donnée";
const SMALL = " (petit effectif)";

const microEuros = (value: number) => euros.format(value / 1_000_000);

/**
 * A share as a percentage, marked when fewer than five students are behind
 * it; "aucune donnée" when there is nothing to divide by.
 */
const shareText = (value: DashboardFigure) =>
  value.share === null
    ? NO_DATA
    : `${percent.format(value.share)}${value.smallCohort ? SMALL : ""}`;

function Weeks({
  label,
  columns,
  weeks,
  row,
}: {
  label: string;
  columns: string[];
  weeks: DashboardWeek[];
  row: (week: DashboardWeek) => ReactNode[];
}) {
  return (
    // Focusable, so that a keyboard can scroll a table wider than the screen.
    <div className="table-scroll" role="region" aria-label={label} tabIndex={0}>
      <table>
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr>
            <th scope="col">Semaine du</th>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week.week}>
              <th scope="row">
                {day.format(new Date(week.week))}
                {week.partial && " (en cours, chiffres partiels)"}
              </th>
              {row(week).map((cell, index) => (
                <td key={index}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function Dashboard() {
  const read = await getApp().alphaDashboard(await readSessionToken());
  if (!read.ok) redirect("/");
  const { weeks, spend, retention } = read;

  return (
    <>
      <h1>Tableau de bord de l&apos;alpha</h1>
      <p className="muted">
        Ces chiffres sont calculés sur ce serveur, à partir des données de
        l&apos;application ; aucun service de mesure d&apos;audience n&apos;est utilisé.
        Ce sont des totaux et des moyennes : la page ne montre aucun élève en particulier.
        Une semaine va du lundi au dimanche, heure de Paris ; celle en cours est
        incomplète. « Élève » désigne un compte élève : les relecteurs et les
        administrateurs ne sont jamais comptés. « Petit effectif » signale un chiffre
        qui repose sur moins de cinq élèves différents.
      </p>

      <h2>Dernier passage du job de rétention</h2>
      {retention === null ? (
        <p>
          Le job de rétention n&apos;a encore jamais tourné : planifiez{" "}
          <code>npm run jobs:retention</code> une fois par jour.
        </p>
      ) : (
        <>
          <p>Dernier passage : {when.format(retention.ranAt)}.</p>
          <ul>
            <li>
              Comptes supprimés : {retention.counts.deleted} pour inactivité,{" "}
              {retention.counts.stuckDeleted} pour inscription inachevée.
            </li>
            <li>
              Avertissements d&apos;inactivité envoyés : {retention.counts.warned}, dont{" "}
              {retention.counts.warningsFailed} non partis.
            </li>
            <li>Suppressions de compte en échec : {retention.counts.failed}.</li>
            <li>
              Messages du tuteur effacés : {retention.counts.messagesRemoved} ; conversations :{" "}
              {retention.counts.conversationsRemoved} ; sorties du modèle :{" "}
              {retention.counts.outputsRemoved}.
            </li>
            <li>
              Liens de connexion effacés : {retention.counts.linksRemoved} ; sessions expirées :{" "}
              {retention.counts.sessionsRemoved} ; compteurs d&apos;e-mails :{" "}
              {retention.counts.sendLimitsRemoved}.
            </li>
            <li>
              Adresses de parent oubliées (élève devenu majeur numérique) :{" "}
              {retention.counts.parentAddressesCleared}.
            </li>
          </ul>
          {(retention.counts.failed > 0 || retention.counts.warningsFailed > 0) && (
            <p className="error" role="alert">
              Des suppressions ou des avertissements ont échoué : ils seront retentés au
              prochain passage. Vérifiez l&apos;envoi des e-mails et les journaux du job.
            </p>
          )}
        </>
      )}

      <h2>Dépense d&apos;IA du mois</h2>
      <p>
        Mois en cours ({spend.month}) : {microEuros(spend.spentMicroEur)}
        {spend.ceilingMicroEur !== null && spend.share !== null ? (
          <>
            {" "}
            sur un plafond de {microEuros(spend.ceilingMicroEur)}, soit{" "}
            {percent.format(spend.share)}.
          </>
        ) : (
          <>. Aucun plafond mensuel n&apos;est fixé.</>
        )}
      </p>
      <p className="muted">
        Somme du coût enregistré pour chaque appel au modèle depuis le début du mois, en
        euros. Les prix par modèle sont des réglages du code, à confirmer auprès du
        fournisseur. <Link href="/admin">Modifier le plafond</Link>
      </p>

      <h2>Coût et appels par élève actif</h2>
      <p className="muted">
        Élève actif : un élève qui a répondu à au moins une question ou envoyé au moins un
        message au tuteur dans la semaine. Le coût et les appels comptent tous les appels
        au modèle de la semaine, quel que soit leur objet, divisés par le nombre
        d&apos;élèves actifs. Coûts en euros, d&apos;après les prix réglés dans le code.
      </p>
      <Weeks
        label="Coût et appels par élève actif, par semaine"
        columns={[
          "Élèves actifs",
          "Appels au modèle",
          "Coût",
          "Coût par élève actif",
          "Appels par élève actif",
        ]}
        weeks={weeks}
        row={(week) => [
          `${week.activeStudents}${week.activeStudents > 0 && week.smallCohort ? SMALL : ""}`,
          week.aiCalls,
          microEuros(week.costMicroEur),
          week.costPerActiveMicroEur === null
            ? NO_DATA
            : microEuros(week.costPerActiveMicroEur),
          week.callsPerActive === null ? NO_DATA : decimal.format(week.callsPerActive),
        ]}
      />

      <h2>Progrès aux tests de la semaine, sur 4 semaines</h2>
      <p className="muted">
        Pour chaque élève qui a un test noté cette semaine et un test plus ancien à lui
        comparer : le score de cette semaine moins l&apos;ancien, en points de pourcentage.
        Le chiffre est la moyenne de ces écarts. Le test ancien est celui d&apos;il y a
        quatre semaines ; à défaut, celui d&apos;il y a cinq semaines ; à défaut, celui
        d&apos;il y a trois semaines. Un test fermé sans aucune réponse n&apos;est pas
        compté. Le test se passe sans tuteur ni indice.
      </p>
      <Weeks
        label="Progrès aux tests de la semaine sur 4 semaines, par semaine"
        columns={[
          "Élèves avec un test cette semaine",
          "Élèves comparés",
          "Progrès moyen, en points",
        ]}
        weeks={weeks}
        row={({ checkpointGain: gain }) => [
          gain.tested,
          gain.students,
          gain.meanPoints === null
            ? NO_DATA
            : `${points.format(gain.meanPoints)}${gain.smallCohort ? SMALL : ""}`,
        ]}
      />

      <h2>Séances ouvertes par un rappel</h2>
      <p className="muted">
        Parmi les séances du jour commencées dans la semaine où au moins une question a
        reçu une réponse : la part dont la première réponse portait sur une question de
        rappel. La toute première séance d&apos;un élève, qui n&apos;a encore rien à se
        rappeler, n&apos;est pas comptée.
      </p>
      <Weeks
        label="Séances ouvertes par un rappel, par semaine"
        columns={["Séances comptées", "Ouvertes par un rappel", "Part"]}
        weeks={weeks}
        row={(week) => [
          week.recallFirst.whole,
          week.recallFirst.part,
          shareText(week.recallFirst),
        ]}
      />

      <h2>Solutions révélées sans essai</h2>
      <p className="muted">
        Parmi les exercices notés ou dont le tuteur a révélé la solution, abandonnés
        compris : la part où la solution complète a été donnée avant tout essai réel de
        l&apos;élève. Chaque exercice compte une fois, dans la semaine où la solution a
        été révélée ou, sans révélation, dans celle où il a été noté. L&apos;objectif est
        de rester sous 10 %.
      </p>
      <Weeks
        label="Solutions révélées sans essai, par semaine"
        columns={["Exercices", "Solution révélée sans essai", "Part"]}
        weeks={weeks}
        row={(week) => [
          week.unattemptedReveals.whole,
          week.unattemptedReveals.part,
          shareText(week.unattemptedReveals),
        ]}
      />

      <h2>Questions signalées</h2>
      <p className="muted">
        Parmi les questions et les exercices guidés distincts ouverts par au moins un élève
        cette semaine ou la semaine précédente : la part qu&apos;au moins un élève a
        signalée cette semaine. Un signalement compte dans la semaine où il est envoyé.
      </p>
      <Weeks
        label="Questions signalées, par semaine"
        columns={["Questions ouvertes, sur deux semaines", "Signalées cette semaine", "Part"]}
        weeks={weeks}
        row={(week) => [
          week.flaggedItems.whole,
          week.flaggedItems.part,
          shareText(week.flaggedItems),
        ]}
      />

      <h2>Retour d&apos;une semaine sur l&apos;autre</h2>
      <p className="muted">
        Parmi les élèves actifs la semaine précédente : la part de ceux qui sont de nouveau
        actifs cette semaine.
      </p>
      <Weeks
        label="Retour d'une semaine sur l'autre, par semaine"
        columns={["Actifs la semaine précédente", "De retour", "Part"]}
        weeks={weeks}
        row={(week) => [
          week.returning.whole,
          week.returning.part,
          shareText(week.returning),
        ]}
      />

      <p>
        <Link href="/admin">Retour à l&apos;administration</Link>
      </p>
    </>
  );
}
