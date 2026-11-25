import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Role, SetRoleResult } from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { setReviewSettings, setRole, setSignUpMode } from "../actions.ts";
import { readSessionToken } from "../session.ts";
import { UsagePanel } from "./usage.tsx";

export const metadata: Metadata = { title: "Administration" };

type Refusal =
  | Extract<SetRoleResult, { ok: false }>["reason"]
  | "invalid-window"
  | "invalid-tutor-cap"
  | "invalid-essay-cap"
  | "invalid-grand-oral-cap"
  | "invalid-ceiling"
  | "nothing-to-change"
  | "not-waiting"
  | "invalid-sign-up-mode";

const errors: Partial<Record<Refusal, string>> = {
  "unknown-account":
    "Aucun compte avec cette adresse. La personne doit d'abord se connecter une fois.",
  "last-admin": "Impossible : c'est le dernier administrateur.",
  "invalid-role": "Ce rôle n'existe pas.",
  "invalid-window": "La fenêtre finale doit compter de 1 à 120 jours entiers.",
  "invalid-tutor-cap":
    "Rien n'a été enregistré : le nombre de messages au tuteur par jour doit être un entier de 1 à 200.",
  "invalid-essay-cap":
    "Rien n'a été enregistré : le nombre de corrections par semaine doit être un entier de 0 à 50.",
  "invalid-grand-oral-cap":
    "Rien n'a été enregistré : le nombre de simulations par semaine doit être un entier de 0 à 50.",
  "invalid-ceiling":
    "Rien n'a été enregistré : le plafond mensuel doit aller de 0,01 à 100 000 euros, avec deux décimales au plus.",
  "nothing-to-change": "Rien n'a été enregistré : aucune limite n'a été indiquée.",
  "not-waiting": "Ce compte n'est pas sur la liste d'attente.",
  "invalid-sign-up-mode": "Rien n'a été enregistré : choisissez un mode d'inscription.",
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
  searchParams: Promise<{
    error?: string;
    done?: string;
    window?: string;
    usage?: string;
    admitted?: string;
    unsent?: string;
    signUp?: string;
  }>;
}) {
  const session = await readSessionToken();
  const [staff, history, reviews, usage, waitlist, wording, signUp] = await Promise.all([
    getApp().listStaff(session),
    getApp().roleHistory(session),
    getApp().reviewSettings(session),
    getApp().usageSettings(session),
    getApp().waitlist(session),
    getApp().distressWording(session),
    getApp().signUpMode(session),
  ]);
  if (
    !staff.ok ||
    !history.ok ||
    !reviews.ok ||
    !usage.ok ||
    !waitlist.ok ||
    !wording.ok ||
    !signUp.ok
  ) {
    redirect("/");
  }

  const {
    error,
    done,
    window: windowSaved,
    usage: usageSaved,
    admitted,
    unsent,
    signUp: signUpSaved,
  } = await searchParams;
  const unsentCount = unsent !== undefined && /^[0-9]{1,6}$/.test(unsent) ? Number(unsent) : 0;
  // A count, never text from the address.
  const admittedCount = admitted !== undefined && /^[0-9]{1,6}$/.test(admitted) ? Number(admitted) : null;
  const message = error ? errors[error as Refusal] : undefined;
  // The refusal is tied to the field it is about.
  const on = (...reasons: Refusal[]) =>
    message && reasons.includes(error as Refusal) ? "admin-error" : undefined;

  return (
    <>
      <h1>Administration</h1>
      {done && <p role="status">Le rôle est enregistré.</p>}
      {windowSaved === "saved" && <p role="status">La fenêtre finale est enregistrée.</p>}
      {usageSaved === "saved" && <p role="status">Les limites du tuteur sont enregistrées.</p>}
      {signUpSaved === "saved" && (
        <p role="status">
          {signUp.mode === "open"
            ? "Les inscriptions sont ouvertes à tous."
            : "Les inscriptions se font sur invitation."}
        </p>
      )}
      {admittedCount !== null && (
        <p role="status">
          {admittedCount === 0
            ? "Personne n'attendait."
            : admittedCount === 1
              ? "1 compte admis : l'élève est prévenu par e-mail."
              : `${admittedCount} comptes admis : les élèves sont prévenus par e-mail.`}
        </p>
      )}
      {unsentCount > 0 && (
        <p className="error" role="alert">
          {unsentCount === 1
            ? "Un e-mail d'admission n'a pas pu partir : l'élève est admis, mais n'est pas prévenu."
            : `${unsentCount} e-mails d'admission n'ont pas pu partir : ces élèves sont admis, mais ne sont pas prévenus.`}{" "}
          Vérifiez l&apos;envoi des e-mails et prévenez-les autrement.
        </p>
      )}
      {message && (
        <p className="error" role="alert" id="admin-error">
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
          <input
            id="email"
            name="email"
            type="email"
            aria-describedby={on("unknown-account", "last-admin")}
            aria-invalid={on("unknown-account", "last-admin") ? true : undefined}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="role">Rôle</label>
          <select
            id="role"
            name="role"
            defaultValue="reviewer"
            aria-describedby={on("invalid-role")}
            aria-invalid={on("invalid-role") ? true : undefined}
          >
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
            aria-describedby={on("invalid-window")}
            aria-invalid={on("invalid-window") ? true : undefined}
            required
          />
        </div>
        <button type="submit">Modifier la fenêtre</button>
      </form>

      <h2>Inscriptions</h2>
      <p className="muted">
        Sur invitation, chaque nouveau compte attend sur la liste d&apos;attente
        qu&apos;un administrateur l&apos;admette ; l&apos;élève reçoit alors un e-mail.
        Ouvertes à tous, un nouveau compte s&apos;inscrit tout de suite, sauf quand la
        dépense du mois atteint 80 % du plafond. Le changement ne touche pas les comptes
        qui existent déjà.
      </p>
      <form action={setSignUpMode}>
        <fieldset aria-describedby={on("invalid-sign-up-mode")}>
          <legend>Mode d&apos;inscription</legend>
          <label className="check">
            <input
              type="radio"
              name="mode"
              value="invite"
              defaultChecked={signUp.mode === "invite"}
            />
            Sur invitation (alpha fermée)
          </label>
          <label className="check">
            <input type="radio" name="mode" value="open" defaultChecked={signUp.mode === "open"} />
            Ouvertes à tous
          </label>
        </fieldset>
        <button type="submit">Valider le mode d&apos;inscription</button>
      </form>

      <UsagePanel
        usage={usage}
        waitlist={waitlist}
        wordingApproved={wording.approved !== null}
        invalid={
          on("invalid-tutor-cap")
            ? "tutorMessagesPerDay"
            : on("invalid-essay-cap")
              ? "essayFeedbackPerWeek"
              : on("invalid-grand-oral-cap")
                ? "grandOralPerWeek"
                : on("invalid-ceiling")
                  ? "monthlyCeilingEuros"
                  : undefined
        }
      />

      <h2>Tableau de bord</h2>
      <p>
        <Link href="/admin/dashboard">
          Chiffres de l&apos;alpha : coût par élève actif et mesures de réussite
        </Link>
      </p>

      <h2>Consommation de l&apos;IA</h2>
      <p>
        <Link href="/admin/tokens">
          Jetons et coût du modèle : le total, et compte par compte
        </Link>
      </p>

      <h2>Évaluation du tuteur</h2>
      <p>
        <Link href="/admin/evaluation">
          Dernière évaluation de chaque matière : exactitude, ancrage, fuite de solutions
        </Link>
      </p>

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
