import Link from "next/link";
import type { ItemChecks, ReviewItem } from "../../../server/app.ts";
import { rerunItemChecks } from "../../actions.ts";
import { findingText } from "./finding-text.ts";
import { dateTime } from "./labels.ts";

const mathsLabels: Record<ItemChecks["maths"]["outcome"], string> = {
  pending: "en attente, approbation bloquée",
  passed: "réussie",
  failed: "échouée, contenu bloqué",
  "not-checked": "non vérifié",
  "not-applicable": "sans objet pour ce contenu",
};

const percent = new Intl.NumberFormat("fr-FR", { style: "percent" });

/** What the automated checks found on an item, beside it in the console. */
export function Checks({
  item,
  children,
}: {
  item: ReviewItem;
  /** The hidden fields that carry the list's filter through the form. */
  children: React.ReactNode;
}) {
  const { checks } = item;
  const id = `checks-${item.id}`;
  const pending = checks.maths.outcome === "pending";
  return (
    <section aria-labelledby={id} className="checks">
      <h3 id={id}>Vérifications automatiques</h3>
      {pending && (
        <p>
          <strong>Vérifications non terminées :</strong> elles sont en cours, ou ont
          été interrompues. Le contenu ne peut pas être approuvé avant leur fin :
          relancez-les si cet état dure.
        </p>
      )}
      <ul>
        <li>
          Réponses de maths : <strong>{mathsLabels[checks.maths.outcome]}</strong>.
          {checks.maths.findings.length > 0 && (
            <ul>
              {checks.maths.findings.map((finding, index) => (
                <li key={index}>{findingText(finding)}</li>
              ))}
            </ul>
          )}
        </li>
        {/* A pair found by the other item's checks is known even while these wait. */}
        <li>
          Doublons dans le chapitre :{" "}
          {checks.duplicates.length === 0 ? (
            pending ? (
              "aucun connu pour l'instant."
            ) : (
              "aucun."
            )
          ) : (
            <>
              <strong>{checks.duplicates.length} signalé(s)</strong>.
              <ul>
                {checks.duplicates.map((other) => (
                  <li key={other.itemId}>
                    {other.kind === "duplicate"
                      ? "Même question que "
                      : `Question proche (${percent.format(other.similarity)} de mots communs) de `}
                    <Link href={`/review/items/${other.itemId}`}>{other.ref}</Link>
                    {other.withdrawn && " (contenu retiré de la circulation)"}.
                  </li>
                ))}
              </ul>
            </>
          )}
        </li>
        {!pending && (
          <li>
            Termes hors du chapitre :{" "}
            {checks.terms.length === 0 ? (
              "aucun."
            ) : (
              <>
                <strong>{checks.terms.length} signalé(s)</strong>.
                <ul>
                  {checks.terms.map((found) => (
                    <li key={found.term}>
                      « {found.term} » :{" "}
                      {found.chapter
                        ? `terme de la section ${found.chapter.code}, ${found.chapter.wording}.`
                        : "terme d'aucun programme de Terminale."}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </li>
        )}
      </ul>
      {checks.checkedAt !== null && (
        <p className="muted">Vérifié le {dateTime.format(checks.checkedAt)}.</p>
      )}
      <form action={rerunItemChecks}>
        {children}
        <input type="hidden" name="id" value={item.id} />
        <button type="submit" className="secondary">
          Relancer les vérifications
        </button>
      </form>
    </section>
  );
}

/** The rules of the checks, stated once on the page. */
export function CheckRules() {
  return (
    <details>
      <summary>Ce que font les vérifications automatiques</summary>
      <ul>
        <li>
          <strong>Réponses de maths.</strong> Pour une réponse courte corrigée comme
          expression, le vérificateur doit savoir lire l&apos;expression attendue, et une
          des formules de la réponse rédigée doit lui être égale. Un désaccord n&apos;est
          retenu que si la valeur rédigée a pu être lue. Pour un QCM, aucun autre choix
          ne doit être égal à la bonne réponse. Pour une chaîne, chaque expression
          attendue doit être lisible. Un contenu qui échoue est bloqué : corrigez-le.
          Un verdict rendu reste acquis si le vérificateur ne répond pas à une relance.
          Sans réponse du vérificateur dès la première fois, le contenu est marqué
          « non vérifié » et reste approuvable ; une modification, elle, est refusée
          tant que le vérificateur ne répond pas. Un échec constaté après
          l&apos;approbation retire le contenu de la circulation.
        </li>
        <li>
          <strong>Doublons.</strong> Les questions de rappel, les réponses courtes et
          les QCM d&apos;une même section sont comparés entre eux, les autres types
          chacun de leur côté, sans tenir compte de la casse, des accents ni de la
          ponctuation ; les signes, les crochets d&apos;intervalle et les formules
          comptent. Question identique : doublon, à confirmer pour approuver, sauf si
          l&apos;autre contenu est retiré. Mêmes formules et au moins 80 % de mots
          communs : question proche, signalée. Rien n&apos;est supprimé
          automatiquement.
        </li>
        <li>
          <strong>Termes hors du chapitre.</strong> Pour les programmes de
          mathématiques seulement. Un terme d&apos;une liste est signalé quand le
          contenu l&apos;emploie, que le texte officiel de sa section (avec les titres
          au-dessus, ses prérequis et les sections transversales : vocabulaire,
          logique, algorithmique) ne l&apos;emploie pas, et qu&apos;une autre section du
          programme l&apos;emploie ou qu&apos;il ne relève d&apos;aucun programme de
          Terminale. Les formules ne sont pas lues. C&apos;est un signalement, jamais un
          blocage. <strong>Cette liste est un brouillon : aucun relecteur ne l&apos;a
          encore relue.</strong>
        </li>
      </ul>
    </details>
  );
}
