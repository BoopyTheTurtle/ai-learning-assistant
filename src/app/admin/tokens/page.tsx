import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { TokenTotals } from "../../../server/app.ts";
import { getApp } from "../../../server/runtime.ts";
import { readSessionToken } from "../../session.ts";

export const metadata: Metadata = { title: "Consommation de l'IA" };

/** The periods offered; any other value in the address falls back to 30 days. */
const PERIODS = [1, 7, 30, 90] as const;
type Period = (typeof PERIODS)[number];
const periodLabels: Record<Period, string> = {
  1: "24 heures",
  7: "7 jours",
  30: "30 jours",
  90: "90 jours",
};

const euros = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const count = new Intl.NumberFormat("fr-FR");
const when = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Paris",
});
const microEuros = (value: number) => euros.format(value / 1_000_000);

const roleLabels = { student: "élève", reviewer: "relecteur", admin: "administrateur" } as const;

function Totals({ totals }: { totals: TokenTotals }) {
  return (
    <ul>
      <li>
        {count.format(totals.calls)} appels, dont {count.format(totals.failed)} sans réponse
        complète
      </li>
      <li>
        Jetons d&apos;entrée : {count.format(totals.inputTokens)} au plein tarif,{" "}
        {count.format(totals.cachedInputTokens)} lus dans le cache
      </li>
      <li>Jetons de sortie : {count.format(totals.outputTokens)}</li>
      <li>
        <strong>Coût : {microEuros(totals.costMicroEur)}</strong>
      </li>
    </ul>
  );
}

export default async function Tokens({
  searchParams,
}: {
  searchParams: Promise<{ days?: string | string[] }>;
}) {
  const { days: asked } = await searchParams;
  const days: Period = PERIODS.find((period) => String(period) === asked) ?? 30;
  const read = await getApp().tokenUsage(await readSessionToken(), { days });
  if (!read.ok) redirect("/");
  const { usage } = read;
  const attributed = usage.accountCount;

  return (
    <>
      <h1>Consommation de l&apos;IA</h1>
      <p className="muted">
        Les jetons et le coût de chaque appel au modèle, tels que le serveur les a comptés,
        au prix de la grille du fournisseur. Un appel compte même s&apos;il a échoué : il a
        pu coûter. Les vérifications de détresse ne sont rattachées à aucun compte, par
        principe ; elles comptent dans le total.
      </p>

      <nav aria-label="Période">
        <p>
          Période :{" "}
          {PERIODS.map((period, index) => (
            <span key={period}>
              {index > 0 && " · "}
              {period === days ? (
                <strong aria-current="page">{periodLabels[period]}</strong>
              ) : (
                <Link href={`/admin/tokens?days=${period}`}>{periodLabels[period]}</Link>
              )}
            </span>
          ))}
        </p>
      </nav>

      <h2>Total sur {periodLabels[days]}</h2>
      <p className="muted">
        Du {when.format(usage.from)} au {when.format(usage.to)}.
      </p>
      <Totals totals={usage.total} />

      <h2>Sans compte</h2>
      <p className="muted">Vérifications de détresse, et appels de comptes supprimés depuis.</p>
      <Totals totals={usage.unattributed} />

      <h2>Par compte</h2>
      {attributed === 0 ? (
        <p>Aucun compte n&apos;a fait appel au modèle sur cette période.</p>
      ) : (
        <>
          <p className="muted">
            {count.format(attributed)} compte{attributed > 1 ? "s" : ""} sur la période, du plus
            coûteux au moins coûteux
            {attributed > usage.accounts.length
              ? ` ; les ${usage.accounts.length} premiers sont listés`
              : ""}
            . « Messages » compte les réponses demandées au tuteur ; chaque message entraîne
            aussi des vérifications, comptées dans les appels.
          </p>
          <div className="table-scroll">
            <table>
              <caption className="sr-only">Consommation de l&apos;IA par compte</caption>
              <thead>
                <tr>
                  <th scope="col">Compte</th>
                  <th scope="col">Messages</th>
                  <th scope="col">Appels</th>
                  <th scope="col">Jetons d&apos;entrée</th>
                  <th scope="col">Jetons de sortie</th>
                  <th scope="col">Coût</th>
                  <th scope="col">Dernier appel</th>
                </tr>
              </thead>
              <tbody>
                {usage.accounts.map((account) => (
                  <tr key={account.accountId}>
                    <th scope="row">
                      {account.displayName ?? "(sans pseudo)"}
                      <br />
                      <span className="muted">
                        {account.email} · {roleLabels[account.role]}
                      </span>
                    </th>
                    <td>{count.format(account.messages)}</td>
                    <td>
                      {count.format(account.calls)}
                      {account.failed > 0 && ` (${count.format(account.failed)} échoués)`}
                    </td>
                    <td>
                      {count.format(account.inputTokens)}
                      {account.cachedInputTokens > 0 &&
                        ` + ${count.format(account.cachedInputTokens)} en cache`}
                    </td>
                    <td>{count.format(account.outputTokens)}</td>
                    <td>{microEuros(account.costMicroEur)}</td>
                    <td>{when.format(account.lastCallAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p>
        <Link href="/admin">Retour à l&apos;administration</Link>
      </p>
    </>
  );
}
