import Link from "next/link";
import type { ItemChecks, ReviewItem } from "../../../server/app.ts";
import { rerunItemChecks } from "../../actions.ts";
import { findingText } from "./finding-text.ts";
import { dateTime } from "./labels.ts";

const mathsLabels: Record<ItemChecks["maths"]["outcome"], string> = {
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
  return (
    <section aria-labelledby={id} className="checks">
      <h3 id={id}>Vérifications automatiques</h3>
      {checks.checkedAt === null ? (
        <p>
          <strong>Non vérifié :</strong> aucune vérification n&apos;a tourné sur cette
          version.
        </p>
      ) : (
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
          <li>
            Doublons dans le chapitre :{" "}
            {checks.duplicates.length === 0 ? (
              "aucun."
            ) : (
              <>
                <strong>{checks.duplicates.length} signalé(s)</strong>.
                <ul>
                  {checks.duplicates.map((other) => (
                    <li key={other.itemId}>
                      {other.kind === "duplicate"
                        ? "Même question que "
                        : `Question proche (${percent.format(other.similarity)} de mots communs) de `}
                      <Link href={`/review/items/${other.itemId}`}>{other.ref}</Link>.
                    </li>
                  ))}
                </ul>
              </>
            )}
          </li>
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
        </ul>
      )}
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
          des formules de la réponse rédigée doit lui être égale. Pour un QCM, aucun
          autre choix ne doit être égal à la bonne réponse. Pour une chaîne, chaque
          expression attendue doit être lisible. Un contenu qui échoue est bloqué :
          corrigez-le, ou relancez les vérifications. Sans réponse du vérificateur, le
          contenu est marqué « non vérifié » et reste approuvable.
        </li>
        <li>
          <strong>Doublons.</strong> Deux contenus du même type et de la même section
          sont comparés sans tenir compte de la casse, des accents, de la ponctuation ni
          des espaces dans les formules. Question identique : doublon, à confirmer pour
          approuver. Au moins 80 % de mots communs : question proche, signalée. Rien
          n&apos;est supprimé automatiquement.
        </li>
        <li>
          <strong>Termes hors du chapitre.</strong> Un terme d&apos;une liste de termes de
          maths est signalé quand le contenu l&apos;emploie, que le texte officiel de sa
          section (avec les titres au-dessus et ses prérequis) ne l&apos;emploie pas, et
          qu&apos;une autre section du programme l&apos;emploie ou qu&apos;il ne relève
          d&apos;aucun programme de Terminale. Les formules ne sont pas lues. C&apos;est
          un signalement, jamais un blocage.
        </li>
      </ul>
    </details>
  );
}
