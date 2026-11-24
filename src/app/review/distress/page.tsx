import Link from "next/link";
import { redirect } from "next/navigation";
import type { DistressWordingVersion } from "../../../server/app.ts";
import { getApp } from "../../../server/runtime.ts";
import { approveDistressWording, editDistressWording } from "../../actions.ts";
import { readSessionToken } from "../../session.ts";
import { dateTime } from "../items/labels.ts";

type Refusal = "invalid-wording" | "missing-helpline" | "unchanged" | "not-found" | "not-pending";

const errors: Record<Refusal, string> = {
  "invalid-wording":
    "Rien n'a été enregistré : le texte doit compter de 50 à 2000 caractères.",
  "missing-helpline":
    "Rien n'a été enregistré : le texte doit donner les cinq numéros, 3114, 119, 3018, 15 et 112.",
  unchanged: "Rien n'a été enregistré : le texte est identique à la dernière version.",
  "not-found": "Cette version n'existe pas.",
  "not-pending":
    "Cette version n'est plus en attente : elle est déjà approuvée, ou un brouillon plus récent l'a remplacée. Relisez la version affichée.",
};

const done: Record<string, string> = {
  edited: "Le brouillon est enregistré. Il attend l'approbation d'un relecteur.",
  approved: "La formulation est approuvée : les élèves la reçoivent dès maintenant.",
};

function Wording({ version }: { version: DistressWordingVersion }) {
  return (
    <>
      <p className="content checked">{version.content}</p>
      <p className="muted">
        Version {version.version}, rédigée par{" "}
        {version.createdBy === "seed" ? "l'équipe du projet (brouillon initial)" : version.createdBy}{" "}
        le {dateTime.format(version.createdAt)}.
        {version.reviewedBy && version.reviewedAt && (
          <>
            {" "}
            Approuvée par {version.reviewedBy} le {dateTime.format(version.reviewedAt)}.
          </>
        )}
      </p>
    </>
  );
}

export default async function Distress({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; done?: string }>;
}) {
  const session = await readSessionToken();
  const [wording, events] = await Promise.all([
    getApp().distressWording(session),
    getApp().distressEvents(session),
  ]);
  if (!wording.ok || !events.ok) redirect("/");
  const query = await searchParams;
  const message = query.error ? errors[query.error as Refusal] : undefined;
  const saved = query.done ? done[query.done] : undefined;
  const { approved, pending } = wording;

  return (
    <>
      <h1>Message d&apos;aide en cas de détresse</h1>
      <p>
        Quand le message d&apos;un élève laisse penser qu&apos;il est en détresse, le
        tuteur arrête la leçon et affiche ce texte, mot pour mot. Aucune réponse
        n&apos;est générée. Le texte doit être approuvé par un relecteur avant tout
        usage.
      </p>
      {saved && <p role="status">{saved}</p>}
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}

      <h2>Formulation en vigueur</h2>
      {approved ? (
        <Wording version={approved} />
      ) : (
        <p role="status">
          <strong>Aucune formulation n&apos;est approuvée : le tuteur est fermé à tous les
          élèves.</strong>{" "}
          Relisez le brouillon ci-dessous, vérifiez chaque numéro, puis approuvez-le.
        </p>
      )}

      {pending && (
        <>
          <h2>Brouillon en attente d&apos;approbation</h2>
          <Wording version={pending} />
          <form action={approveDistressWording}>
            <input type="hidden" name="version" value={pending.version} />
            <label className="check">
              <input type="checkbox" name="checked" value="1" required />
              <span>
                J&apos;ai relu ce texte et vérifié chaque numéro sur une source officielle.
              </span>
            </label>
            <button type="submit">Approuver cette formulation</button>
          </form>
        </>
      )}

      <h2>Modifier le texte</h2>
      <form action={editDistressWording}>
        <div className="field">
          <label htmlFor="content">Nouveau texte</label>
          <textarea
            id="content"
            name="content"
            rows={14}
            minLength={50}
            maxLength={2000}
            defaultValue={(pending ?? approved)?.content ?? ""}
            aria-describedby="content-hint"
            required
          />
        </div>
        <p className="hint" id="content-hint">
          De 50 à 2000 caractères. Le texte doit donner le 3114, le 119, le 3018, le 15 et
          le 112, et aucun autre numéro. La modification crée un brouillon : la
          formulation en vigueur ne change qu&apos;après approbation.
        </p>
        <button type="submit" className="secondary">
          Enregistrer comme brouillon
        </button>
      </form>

      <h2>Messages signalés par la vérification</h2>
      <p className="muted">
        Pour le contrôle quotidien pendant la phase alpha : la date et le message, sans
        l&apos;identité de l&apos;élève. Aucun compteur par élève n&apos;est tenu.
      </p>
      {events.events.length === 0 ? (
        <p>Aucun message signalé.</p>
      ) : (
        <ul>
          {events.events.map((event, index) => (
            <li key={index} className="content">
              <strong>{dateTime.format(event.at)}</strong> : {event.message}
            </li>
          ))}
        </ul>
      )}
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
