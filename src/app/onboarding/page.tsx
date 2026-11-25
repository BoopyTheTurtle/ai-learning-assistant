import type { Metadata } from "next";
import Link from "next/link";
import type { CompleteProfileResult } from "../../server/app.ts";
import { openSessionYears, SIGN_UP_DAYS } from "../../server/app.ts";
import { completeProfile } from "../actions.ts";
import { ChoicesFields, choiceErrors } from "../choices-fields.tsx";
import { Notice } from "../focus.tsx";
import { requireAccount } from "../gate.ts";
import { Purpose } from "../purpose.tsx";

export const metadata: Metadata = { title: "Ton profil" };

type Refusal = Extract<CompleteProfileResult, { ok: false }>["reason"];

const errors: Partial<Record<Refusal, string>> = {
  ...choiceErrors,
  "invalid-display-name": "Choisis un pseudo de 1 à 30 caractères.",
  "invalid-birth-date": "Vérifie ton mois et ton année de naissance.",
  "invalid-session-year": "Choisis l'année de ton bac.",
  "consent-required": "Ton accord est nécessaire pour créer le compte.",
  "parent-email-required":
    "Tu as moins de 15 ans : indique l'adresse e-mail d'un parent.",
  "invalid-parent-email": "L'adresse e-mail du parent n'est pas valide.",
  "too-many-requests":
    "Trop d'e-mails sont partis vers cette adresse ou vers des parents aujourd'hui. Réessaie demain.",
};

const months = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

export default async function Onboarding({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await requireAccount("needs-profile");
  const { error } = await searchParams;
  const message = error ? errors[error as Refusal] : undefined;
  // The message is tied to the field it is about.
  const on = (...reasons: Refusal[]) =>
    message && reasons.includes(error as Refusal) ? "profile-error" : undefined;
  const described = (hint: string, ...reasons: Refusal[]) =>
    on(...reasons) ? `profile-error ${hint}` : hint;
  const now = new Date();
  const thisYear = now.getUTCFullYear();
  const birthYears = Array.from({ length: 30 }, (_, i) => thisYear - 10 - i);

  return (
    <>
      <h1>Ton profil</h1>
      <Purpose />
      <p>
        Quelques informations pour te proposer le bon programme. Nous ne
        demandons ni ton nom, ni ton lycée.
      </p>
      <p className="muted">
        Une inscription laissée inachevée pendant {SIGN_UP_DAYS} jours est supprimée ;
        tu pourras la recommencer.
      </p>
      {message && (
        <Notice kind="error" id="profile-error" when={error ?? ""}>
          {message}
        </Notice>
      )}
      <form action={completeProfile}>
        <div className="field">
          <label htmlFor="displayName">Pseudo</label>
          <p className="hint" id="displayName-hint">
            Pas ton vrai nom.
          </p>
          <input
            id="displayName"
            name="displayName"
            type="text"
            maxLength={30}
            aria-describedby={described("displayName-hint", "invalid-display-name")}
            aria-invalid={on("invalid-display-name") ? true : undefined}
            required
          />
        </div>
        <fieldset aria-describedby={on("invalid-birth-date")}>
          <legend>Mois et année de naissance</legend>
          <label htmlFor="birthMonth">Mois</label>
          <select id="birthMonth" name="birthMonth" defaultValue="" required>
            <option value="" disabled>
              Choisir
            </option>
            {months.map((name, index) => (
              <option key={name} value={index + 1}>
                {name}
              </option>
            ))}
          </select>
          <label htmlFor="birthYear">Année</label>
          <select id="birthYear" name="birthYear" defaultValue="" required>
            <option value="" disabled>
              Choisir
            </option>
            {birthYears.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </fieldset>
        <div className="field">
          <label htmlFor="sessionYear">Année du bac</label>
          <select
            id="sessionYear"
            name="sessionYear"
            aria-describedby={on("invalid-session-year")}
            aria-invalid={on("invalid-session-year") ? true : undefined}
            required
          >
            {openSessionYears(now).map((year) => (
              <option key={year} value={year}>
                Juin {year}
              </option>
            ))}
          </select>
        </div>
        <ChoicesFields
          error={message && error ? { reason: error, id: "profile-error" } : undefined}
        />
        <div className="field">
          <label htmlFor="parentEmail">Adresse e-mail d&apos;un parent</label>
          <p className="hint" id="parentEmail-hint">
            Seulement si tu as moins de 15 ans. Ton parent recevra un e-mail
            pour donner son accord.
          </p>
          <input
            id="parentEmail"
            name="parentEmail"
            type="email"
            aria-describedby={described(
              "parentEmail-hint",
              "parent-email-required",
              "invalid-parent-email",
            )}
            aria-invalid={
              on("parent-email-required", "invalid-parent-email") ? true : undefined
            }
          />
        </div>
        <label className="check">
          <input
            type="checkbox"
            name="consent"
            aria-describedby={on("consent-required")}
            required
          />
          <span>
            J&apos;accepte que ces informations et mes réponses aux exercices soient
            enregistrées pour suivre mes révisions, et que mes messages au tuteur, une
            intelligence artificielle, soient envoyés à un fournisseur d&apos;IA externe
            (<Link href="/confidentialite">ce que l&apos;application garde</Link>).
          </span>
        </label>
        <button type="submit">Créer mon profil</button>
      </form>
      <p>
        <Link href="/confidentialite">Tes données et ta vie privée</Link>
      </p>
      <p>
        <Link href="/account">Mes données et mon compte</Link>
      </p>
    </>
  );
}
