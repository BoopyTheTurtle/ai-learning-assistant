import Link from "next/link";
import { redirect } from "next/navigation";
import type { Role, SetRoleResult } from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { setReviewSettings, setRole } from "../actions.ts";
import { readSessionToken } from "../session.ts";

type Refusal = Extract<SetRoleResult, { ok: false }>["reason"] | "invalid-window";

const errors: Partial<Record<Refusal, string>> = {
  "unknown-account":
    "Aucun compte avec cette adresse. La personne doit d'abord se connecter une fois.",
  "last-admin": "Impossible : c'est le dernier administrateur.",
  "invalid-role": "Ce rôle n'existe pas.",
  "invalid-window": "La fenêtre finale doit compter de 1 à 120 jours entiers.",
};

const roleLabels: Record<Role, string> = {
  student: "Élève",
  reviewer: "Relecteur",
  admin: "Administrateur",
};

const dateTime = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Paris",
});

export default async function Admin({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; done?: string; window?: string }>;
}) {
  const session = await readSessionToken();
  const [staff, history, reviews] = await Promise.all([
    getApp().listStaff(session),
    getApp().roleHistory(session),
    getApp().reviewSettings(session),
  ]);
  if (!staff.ok || !history.ok || !reviews.ok) redirect("/");

  const { error, done, window: windowSaved } = await searchParams;
  const message = error ? errors[error as Refusal] : undefined;

  return (
    <>
      <h1>Administration</h1>
      {done && <p role="status">Le rôle est enregistré.</p>}
      {windowSaved === "saved" && <p role="status">La fenêtre finale est enregistrée.</p>}
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}

      <h2>Relecteurs et administrateurs</h2>
      <ul>
        {staff.staff.map((member) => (
          <li key={member.email}>
            {member.email} : {roleLabels[member.role]}
          </li>
        ))}
      </ul>

      <h2>Attribuer un rôle</h2>
      <form action={setRole}>
        <div className="field">
          <label htmlFor="email">Adresse e-mail du compte</label>
          <input id="email" name="email" type="email" required />
        </div>
        <div className="field">
          <label htmlFor="role">Rôle</label>
          <select id="role" name="role" defaultValue="reviewer">
            {Object.entries(roleLabels).map(([role, label]) => (
              <option key={role} value={role}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <button type="submit">Enregistrer</button>
      </form>

      <h2>Révisions avant l&apos;épreuve</h2>
      <p className="muted">
        Dans les derniers jours avant l&apos;épreuve écrite d&apos;une matière,
        chaque question revient au moins une fois. Le changement vaut pour les
        réponses à venir.
      </p>
      <form action={setReviewSettings}>
        <div className="field">
          <label htmlFor="finalWindowDays">Fenêtre finale, en jours (1 à 120)</label>
          <input
            id="finalWindowDays"
            name="finalWindowDays"
            type="number"
            min={1}
            max={120}
            step={1}
            defaultValue={reviews.finalWindowDays}
            required
          />
        </div>
        <button type="submit">Modifier la fenêtre</button>
      </form>

      <h2>Historique</h2>
      <ul>
        {history.changes.map((change, index) => (
          <li key={index}>
            {dateTime.format(change.at)} : {change.email} devient{" "}
            {roleLabels[change.role]} (par{" "}
            {change.source === "configuration"
              ? "la configuration"
              : (change.changedBy ?? "un compte supprimé")}
            )
          </li>
        ))}
      </ul>
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
