import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type {
  ImportItemsResult,
  ItemStatus,
  ReviewItem,
  ReviewItemResult,
} from "../../../server/app.ts";
import { getApp } from "../../../server/runtime.ts";
import {
  importItems,
  reinstateItem,
  rerunItemChecks,
  reviewItem,
  setNonCommercialPool,
  withdrawItem,
} from "../../actions.ts";
import { readProblems, type Flash } from "../../flash.ts";
import { Maths } from "../../maths.tsx";
import { Problems } from "../problems.tsx";
import { currentAccount, readSessionToken } from "../../session.ts";
import { typeLabels } from "../programmes/labels.ts";
import { Body, bodyAs } from "./body.tsx";
import { CheckRules, Checks } from "./checks.tsx";
import { dateTime, itemStatusLabels, itemTypeLabels, poolLabels } from "./labels.ts";

export const metadata: Metadata = { title: "Relecture des contenus" };

type Refusal =
  | Extract<ReviewItemResult, { ok: false }>["reason"]
  | Extract<ImportItemsResult, { ok: false }>["reason"]
  | "not-approved"
  | "already-withdrawn"
  | "not-withdrawn"
  | "clearance-required";

const errors: Partial<Record<Refusal, string>> = {
  "not-found": "Ce contenu n'existe pas.",
  "invalid-decision": "Cette décision n'existe pas.",
  "stale-version":
    "Une version plus récente de ce contenu est arrivée entre-temps. Relisez-la avant de décider.",
  unchanged:
    "La modification ne change rien : pour valider le contenu tel quel, approuvez-le.",
  "not-approved": "Ce contenu n'a aucune version approuvée à retirer.",
  "already-withdrawn": "Ce contenu est déjà retiré.",
  "not-withdrawn": "Ce contenu n'est pas retiré.",
  "clearance-required":
    "Le lot non commercial reste fermé : cochez la case attestant l'accord d'un juriste.",
  "nothing-pending":
    "Ce contenu a déjà été relu : il n'y a plus de version en attente.",
  "reason-required": "Indiquez le motif du rejet.",
  "missing-attribution":
    "Impossible d'approuver : la source, la licence et l'attribution doivent toutes être renseignées.",
  "invalid-item": "La modification n'est pas valide.",
  "held-by-checks":
    "Bloqué par la vérification des réponses de maths : corrigez le contenu, ou relancez les vérifications.",
  "checks-pending":
    "Les vérifications automatiques ne sont pas terminées sur ce contenu : relancez-les, puis approuvez.",
  "checks-unavailable":
    "La modification n'est pas enregistrée : le vérificateur de maths ne répond pas. Réessayez dans un instant.",
  "duplicate-unconfirmed":
    "Ce contenu est le doublon d'un autre : cochez la case pour le garder, ou rejetez l'un des deux.",
  "invalid-document": "Le fichier n'est pas un lot de contenus valide.",
  "unknown-programme": "Le lot désigne un programme qui n'est pas chargé.",
  "programme-not-signed-off":
    "Le programme de ce lot est encore en brouillon : validez-le d'abord.",
};

const done: Record<string, string> = {
  approved: "Le contenu est approuvé.",
  rejected: "Le contenu est rejeté.",
  edited: "La modification est enregistrée et approuvée sous votre nom.",
  withdrawn: "Le contenu est retiré de la circulation.",
  reinstated: "Le contenu est remis en circulation.",
  rechecked: "Les vérifications automatiques ont été relancées.",
};

const statuses: ItemStatus[] = ["pending", "approved", "rejected"];

const percent = new Intl.NumberFormat("fr-FR", {
  style: "percent",
  maximumFractionDigits: 1,
});

type Filter = { programme: string; status: string; node: string };


/** Carries the current filter through a decision, back to the same list. */
function FilterFields({ filter }: { filter: Filter }) {
  return (
    <>
      <input type="hidden" name="programme" value={filter.programme} />
      <input type="hidden" name="status" value={filter.status} />
      <input type="hidden" name="node" value={filter.node} />
    </>
  );
}

function EditFields({ item }: { item: ReviewItem }) {
  const { type } = item;
  const body = item.latest.body;
  const id = (field: string) => `${field}-${item.id}`;
  const area = (field: string, label: string, value: string, rows = 4) => (
    <div className="field">
      <label htmlFor={id(field)}>{label}</label>
      <textarea id={id(field)} name={field} rows={rows} defaultValue={value} />
    </div>
  );

  switch (type) {
    case "recall": {
      const recall = bodyAs(type, body);
      return (
        <>
          {area("prompt", "Question", recall.prompt)}
          {area("answer", "Réponse", recall.answer)}
        </>
      );
    }
    case "short-answer": {
      const short = bodyAs(type, body);
      return (
        <>
          {area("prompt", "Question", short.prompt)}
          {area("answer", "Réponse", short.answer)}
          <div className="field">
            <label htmlFor={id("acceptKind")}>Correction de la réponse</label>
            <select
              id={id("acceptKind")}
              name="acceptKind"
              defaultValue={short.accept.kind}
            >
              <option value="maths">Expression mathématique</option>
              <option value="text">Texte</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor={id("expected")}>
              Expression attendue (correction mathématique)
            </label>
            <input
              id={id("expected")}
              name="expected"
              type="text"
              defaultValue={short.accept.kind === "maths" ? short.accept.expected : ""}
            />
          </div>
          {area(
            "answers",
            "Réponses acceptées, une par ligne (correction par texte)",
            short.accept.kind === "text" ? short.accept.answers.join("\n") : "",
          )}
          {area("explanation", "Explication (facultative)", short.explanation ?? "")}
        </>
      );
    }
    case "qcm": {
      const qcm = bodyAs(type, body);
      return (
        <>
          {area("prompt", "Question", qcm.prompt)}
          {area("choices", "Choix, un par ligne (2 à 6)", qcm.choices.join("\n"), 6)}
          <div className="field">
            <label htmlFor={id("correct")}>Numéro de la bonne réponse</label>
            <input
              id={id("correct")}
              name="correct"
              type="number"
              min={1}
              max={6}
              defaultValue={qcm.correct + 1}
              required
            />
          </div>
          {area("explanation", "Explication (facultative)", qcm.explanation ?? "")}
        </>
      );
    }
    case "summary":
      return area("text", "Texte de la fiche", bodyAs(type, body).text, 10);
    case "chain":
    case "exam-task":
      return area("json", "Contenu au format JSON", JSON.stringify(body, null, 2), 16);
  }
}

function Item({
  item,
  filter,
  message,
  rejectReasonMissing,
  flash,
}: {
  item: ReviewItem;
  filter: Filter;
  message?: string;
  /** True when the message says the reason of the rejection is missing. */
  rejectReasonMissing: boolean;
  flash: Flash | null;
}) {
  const id = (field: string) => `${field}-${item.id}`;
  const credit = (value: string) =>
    value === "" ? <strong>manquante</strong> : value;

  return (
    <article className="item" aria-labelledby={id("title")}>
      <h2 id={id("title")}>
        {itemTypeLabels[item.type]} · {item.ref}
      </h2>
      <p className="muted">
        Version {item.latest.version}, {itemStatusLabels[item.latest.status]}
        {item.latest.rejectReason && <> (motif : {item.latest.rejectReason})</>} ·{" "}
        <Link href={`/review/items/${item.id}`}>Historique</Link>
      </p>
      {message && (
        <div className="error" role="alert" id={id("error")}>
          <p>{message}</p>
          <Problems flash={flash} />
        </div>
      )}
      {item.approvedVersion !== null && !item.withdrawn && (
        <p className="muted">
          Version servie aux élèves : {item.approvedVersion}.
        </p>
      )}
      {item.withdrawn && (
        <>
          <p>
            <strong>Retiré de la circulation</strong> le{" "}
            {dateTime.format(item.withdrawn.at)} par{" "}
            {item.withdrawn.by ?? "le système"}. Motif : {item.withdrawn.reason}
          </p>
          <form action={reinstateItem}>
            <FilterFields filter={filter} />
            <input type="hidden" name="id" value={item.id} />
            <button type="submit" className="secondary">
              Remettre en circulation
            </button>
          </form>
        </>
      )}

      {item.flagCount > 0 && (
        <section aria-labelledby={id("flags")} className="flags">
          <h3 id={id("flags")}>
            Signalements d&apos;élèves sur la version {item.approvedVersion} :{" "}
            {item.flagCount}
          </h3>
          <ul>
            {item.flags.map((flag, index) => (
              <li key={index}>
                {flag.reason} <span className="muted">({dateTime.format(flag.at)})</span>
              </li>
            ))}
          </ul>
          <p className="hint">
            Trois signalements d&apos;élèves différents retirent le contenu. Une
            modification crée une nouvelle version, dont le compte repart de zéro.
          </p>
        </section>
      )}

      <h3>Texte officiel</h3>
      <ul className="official">
        {item.nodes.map((node) => (
          <li key={node.code}>
            <span className="muted">
              {node.code} · {typeLabels[node.type]}
            </span>
            <br />
            <Maths text={node.wording} />
          </li>
        ))}
      </ul>

      <h3>Contenu proposé</h3>
      <Body type={item.type} body={item.latest.body} />
      <dl className="content">
        <dt>Source</dt>
        <dd>{credit(item.source)}</dd>
        <dt>Licence</dt>
        <dd>{credit(item.licence)}</dd>
        <dt>Attribution</dt>
        <dd>{credit(item.attribution)}</dd>
        <dt>Lot de licence</dt>
        <dd>{poolLabels[item.pool]}</dd>
      </dl>

      <Checks item={item}>
        <FilterFields filter={filter} />
      </Checks>

      {item.latest.status === "pending" && (
        <>
          {item.checks.maths.outcome === "pending" ? (
            <p>
              <strong>Approbation bloquée :</strong> les vérifications automatiques ne
              sont pas terminées. Relancez-les si cet état dure.
            </p>
          ) : item.checks.held ? (
            <p>
              <strong>Approbation bloquée :</strong> la vérification des réponses de
              maths a échoué. Corrigez le contenu par une modification, ou relancez les
              vérifications.
            </p>
          ) : (
            <form action={reviewItem}>
              <FilterFields filter={filter} />
              <input type="hidden" name="id" value={item.id} />
              <input type="hidden" name="version" value={item.latest.version} />
              {item.checks.duplicates.some(
                (other) => other.kind === "duplicate" && !other.withdrawn,
              ) && (
                <label className="check">
                  <input type="checkbox" name="confirmDuplicate" required />
                  J&apos;ai comparé ce contenu avec son doublon et je garde celui-ci.
                </label>
              )}
              <button type="submit" name="decision" value="approve">
                Approuver
              </button>
            </form>
          )}
          <form action={reviewItem}>
            <FilterFields filter={filter} />
            <input type="hidden" name="id" value={item.id} />
            <input type="hidden" name="version" value={item.latest.version} />
            <div className="field">
              <label htmlFor={id("reason")}>Motif du rejet</label>
              <input
                id={id("reason")}
                name="reason"
                type="text"
                maxLength={1000}
                aria-describedby={message && rejectReasonMissing ? id("error") : undefined}
                aria-invalid={message && rejectReasonMissing ? true : undefined}
                required
              />
            </div>
            <button type="submit" name="decision" value="reject" className="secondary">
              Rejeter
            </button>
          </form>
        </>
      )}

      <details>
        <summary>Modifier</summary>
        <form action={reviewItem}>
          <FilterFields filter={filter} />
          <input type="hidden" name="id" value={item.id} />
          <input type="hidden" name="version" value={item.latest.version} />
          <input type="hidden" name="type" value={item.type} />
          <p className="hint">
            La modification crée une nouvelle version, approuvée sous votre nom.
            Les formules s&apos;écrivent en LaTeX entre signes dollar.
          </p>
          <EditFields item={item} />
          <div className="field">
            <label htmlFor={id("source")}>Source</label>
            <input id={id("source")} name="source" type="text" maxLength={500} defaultValue={item.source} />
          </div>
          <div className="field">
            <label htmlFor={id("licence")}>Licence</label>
            <input id={id("licence")} name="licence" type="text" maxLength={500} defaultValue={item.licence} />
          </div>
          <div className="field">
            <label htmlFor={id("attribution")}>Attribution</label>
            <input
              id={id("attribution")}
              name="attribution"
              type="text"
              maxLength={500}
              defaultValue={item.attribution}
            />
          </div>
          <div className="field">
            <label htmlFor={id("pool")}>Lot de licence</label>
            <select id={id("pool")} name="pool" defaultValue={item.pool}>
              {Object.entries(poolLabels).map(([pool, label]) => (
                <option key={pool} value={pool}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <label className="check">
            <input type="checkbox" name="confirmDuplicate" />
            Si la modification fait de ce contenu le doublon d&apos;un autre, je le garde
            quand même.
          </label>
          <button type="submit" name="decision" value="edit">
            Enregistrer et approuver
          </button>
        </form>
      </details>

      {item.approvedVersion !== null && !item.withdrawn && (
        <details>
          <summary>Retirer de la circulation</summary>
          <form action={withdrawItem}>
            <FilterFields filter={filter} />
            <input type="hidden" name="id" value={item.id} />
            <p className="hint">
              Le contenu n&apos;est plus proposé aux élèves tant qu&apos;il n&apos;est pas
              remis en circulation ou qu&apos;une nouvelle version n&apos;est pas approuvée.
            </p>
            <div className="field">
              <label htmlFor={id("withdrawal")}>Motif du retrait</label>
              <input id={id("withdrawal")} name="reason" type="text" maxLength={1000} required />
            </div>
            <button type="submit" className="secondary">
              Retirer
            </button>
          </form>
        </details>
      )}
    </article>
  );
}

export default async function Items({
  searchParams,
}: {
  searchParams: Promise<{
    programme?: string;
    status?: string;
    node?: string;
    error?: string;
    item?: string;
    done?: string;
    imported?: string;
    pool?: string;
  }>;
}) {
  const session = await readSessionToken();
  const [listed, pool, stats, queue, account] = await Promise.all([
    getApp().listProgrammes(session),
    getApp().nonCommercialPool(session),
    getApp().flagStats(session),
    getApp().flagQueue(session),
    currentAccount(),
  ]);
  if (!listed.ok || !pool.ok || !stats.ok || !queue.ok || !account) redirect("/");

  const query = await searchParams;
  // A draft programme carries no content.
  const programmes = listed.programmes.filter(
    (programme) => programme.status !== "draft",
  );
  const programme =
    programmes.find((entry) => entry.id === query.programme) ?? programmes[0];
  const status = statuses.find((entry) => entry === query.status);
  const all = query.status === "all";
  const withdrawn = query.status === "withdrawn";
  const flagged = query.status === "flagged";
  const filter: Filter = {
    programme: programme?.id ?? "",
    status: all
      ? "all"
      : withdrawn
        ? "withdrawn"
        : flagged
          ? "flagged"
          : (status ?? "pending"),
    node: (query.node ?? "").trim().slice(0, 64),
  };

  const found = programme
    ? await getApp().listItems(session, {
        programmeId: programme.id,
        status: all || withdrawn || flagged ? undefined : (status ?? "pending"),
        withdrawn: withdrawn ? true : undefined,
        flagged: flagged ? true : undefined,
        node: filter.node || undefined,
      })
    : null;
  if (found && !found.ok) redirect("/");
  const items = found?.items ?? [];

  const message = query.error ? errors[query.error as Refusal] : undefined;
  // Problems come from a short-lived cookie, never from the address.
  const flash =
    query.error === "invalid-document" ||
    query.error === "invalid-item" ||
    query.error === "held-by-checks"
      ? await readProblems()
      : null;
  const counts = /^\d+-\d+-\d+$/.test(query.imported ?? "")
    ? query.imported!.split("-")
    : null;
  // An error about one item is shown on that item when it is still listed.
  const onItem = message !== undefined && items.some((item) => item.id === query.item);

  return (
    <>
      <h1>Relecture des contenus</h1>
      {query.done && done[query.done] && <p role="status">{done[query.done]}</p>}
      {counts && (
        <p role="status">
          Lot importé : {counts[0]} nouveau(x), {counts[1]} révisé(s), {counts[2]}{" "}
          inchangé(s).
        </p>
      )}
      {query.pool && <p role="status">Le réglage du lot non commercial est enregistré.</p>}
      {message && !onItem && (
        <div className="error" role="alert" id="import-error">
          <p>{message}</p>
          <Problems flash={flash} />
        </div>
      )}

      {queue.items.length > 0 && (
        <section aria-labelledby="queue" className="queue">
          <h2 id="queue">
            À traiter : {queue.items.length} élément{queue.items.length > 1 ? "s" : ""}{" "}
            retiré{queue.items.length > 1 ? "s" : ""} après signalements
          </h2>
          <ul>
            {queue.items.map((pulled) => (
              <li key={pulled.itemId}>
                <strong>
                  {itemTypeLabels[pulled.type]} · {pulled.ref}
                </strong>{" "}
                <span className="muted">
                  ({pulled.programmeTitle}, version {pulled.version}, retiré le{" "}
                  {dateTime.format(pulled.pulledAt)})
                </span>
                <ul>
                  {pulled.flags.map((flag, index) => (
                    <li key={index}>
                      {flag.reason}{" "}
                      <span className="muted">({dateTime.format(flag.at)})</span>
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/review/items?programme=${pulled.programmeId}&status=withdrawn`}
                  aria-label={`Relire ${pulled.ref}`}
                >
                  Relire ce contenu
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="muted">
        Contenus auxquels des élèves ont répondu : {stats.itemsServed}. Signalés au moins une fois :{" "}
        {stats.itemsFlagged}
        {stats.share !== null && <> ({percent.format(stats.share)} des contenus servis)</>}.
      </p>

      {programme ? (
        <>
          <form action="/review/items" method="get">
            <div className="field">
              <label htmlFor="programme">Programme</label>
              <select id="programme" name="programme" defaultValue={programme.id}>
                {programmes.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="status">État</label>
              <select id="status" name="status" defaultValue={filter.status}>
                {statuses.map((entry) => (
                  <option key={entry} value={entry}>
                    {itemStatusLabels[entry]}
                  </option>
                ))}
                <option value="withdrawn">retirés de la circulation</option>
                <option value="flagged">signalés par des élèves</option>
                <option value="all">tous</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="node">Code du chapitre ou du nœud (facultatif)</label>
              <input id="node" name="node" type="text" maxLength={64} defaultValue={filter.node} />
            </div>
            <button type="submit" className="secondary">
              Filtrer
            </button>
          </form>

          <p>
            <Link href={`/review/coverage?programme=${programme.id}`}>
              Rapport de couverture de ce programme
            </Link>
          </p>
          <CheckRules />
          <form action={rerunItemChecks}>
            <FilterFields filter={filter} />
            <button type="submit" className="secondary">
              Relancer les vérifications des contenus en attente non vérifiés
            </button>
          </form>

          <p>
            {items.length === 0
              ? "Aucun contenu ne correspond."
              : `${items.length} contenu${items.length > 1 ? "s" : ""}.`}
          </p>
          {items.map((item) => (
            <Item
              key={item.id}
              item={item}
              filter={filter}
              message={onItem && item.id === query.item ? message : undefined}
              rejectReasonMissing={query.error === "reason-required"}
              flash={flash}
            />
          ))}
        </>
      ) : (
        <p>Aucun programme validé : les contenus s&apos;importent sur un programme validé.</p>
      )}

      {account.role === "admin" && (
        <>
          <h2>Importer un lot de contenus</h2>
          <p className="muted">
            Fichier JSON produit par la rédaction, pour un programme validé. Un
            contenu déjà importé et modifié reçoit une nouvelle version en
            attente ; un contenu identique est ignoré.
          </p>
          <form action={importItems}>
            <label htmlFor="document">Fichier du lot</label>
            <input
              id="document"
              name="document"
              type="file"
              accept="application/json,.json"
              aria-describedby={
                message && !onItem && query.error === "invalid-document"
                  ? "import-error"
                  : undefined
              }
              aria-invalid={
                message && !onItem && query.error === "invalid-document" ? true : undefined
              }
              required
            />
            <button type="submit">Importer le lot</button>
          </form>

          <h2>Lot non commercial</h2>
          <p>
            Le lot non commercial est actuellement{" "}
            <strong>{pool.enabled ? "ouvert aux élèves" : "fermé aux élèves"}</strong>.
            {pool.changedAt && (
              <>
                {" "}
                Dernier changement : {pool.changedBy ?? "un compte supprimé"}, le{" "}
                {dateTime.format(pool.changedAt)}.
              </>
            )}
          </p>
          <p>
            <strong>Attention :</strong> ces contenus sont sous licence interdisant
            l&apos;usage commercial. Ils ne doivent être ouverts qu&apos;après
            l&apos;accord écrit d&apos;un juriste.
          </p>
          <form action={setNonCommercialPool}>
            <input type="hidden" name="enabled" value={pool.enabled ? "false" : "true"} />
            {!pool.enabled && (
              <label className="check">
                <input type="checkbox" name="cleared" required />
                Un juriste a validé l&apos;usage de ce lot.
              </label>
            )}
            <button type="submit" className={pool.enabled ? undefined : "secondary"}>
              {pool.enabled
                ? "Refermer le lot non commercial"
                : "Ouvrir le lot non commercial aux élèves"}
            </button>
          </form>
        </>
      )}
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
