import Link from "next/link";
import type { App } from "../../server/app.ts";
import { admitWaitlisted, setUsageSettings } from "../actions.ts";

type Usage = Extract<Awaited<ReturnType<App["usageSettings"]>>, { ok: true }>;
type Waitlist = Extract<Awaited<ReturnType<App["waitlist"]>>, { ok: true }>;

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const percent = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 1 });
const dateTime = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Paris",
});

const tutorStates: Record<Usage["spend"]["tutor"], string> = {
  on: "Le tuteur répond.",
  off: "Le tuteur est fermé : aucun plafond mensuel n'est fixé. Fixez-en un pour l'ouvrir.",
  paused:
    "Le tuteur est en pause pour tous les élèves : le plafond du mois est atteint. Les exercices, les révisions et la séance du jour continuent.",
};

/** The same, while the tutor is closed for another reason: what the budget alone says. */
const budgetStates: Record<Usage["spend"]["tutor"], string> = {
  on: "Le budget, lui, permet d'ouvrir le tuteur.",
  off: tutorStates.off,
  paused: tutorStates.paused,
};

/** The usage caps, the month's AI spend against the ceiling, and the waitlist. */
export function UsagePanel({
  usage,
  waitlist,
  wordingApproved,
  invalid,
}: {
  usage: Usage;
  waitlist: Waitlist;
  /** False until a reviewer has approved the wording for a student in distress. */
  wordingApproved: boolean;
  /** The field the page's error message, `admin-error`, is about. */
  invalid?: keyof Usage["limits"];
}) {
  const { limits, spend } = usage;
  /** The field's own hint, after the error when the error is about it. */
  const described = (field: keyof Usage["limits"], hint?: string) =>
    invalid === field ? ["admin-error", hint].filter(Boolean).join(" ") : hint;
  const wrong = (field: keyof Usage["limits"]) => (invalid === field ? true : undefined);
  return (
    <>
      <h2>Tuteur : usage et budget</h2>
      <p>
        <strong>Dépense d&apos;IA du mois ({spend.month}) :</strong>{" "}
        {euros.format(spend.spentMicroEur / 1_000_000)}
        {spend.ceilingMicroEur !== null && spend.share !== null && (
          <>
            {" "}
            sur {euros.format(spend.ceilingMicroEur / 1_000_000)}, soit{" "}
            {percent.format(spend.share)} du plafond
          </>
        )}
        .
      </p>
      {!wordingApproved && (
        <p role="status">
          <strong>
            Le tuteur est fermé à tous les élèves : le message d&apos;aide en cas de
            détresse n&apos;est pas encore approuvé par un relecteur.
          </strong>{" "}
          <Link href="/review/distress">Relire et approuver ce message</Link>
        </p>
      )}
      <p role="status">
        <strong>{wordingApproved ? tutorStates[spend.tutor] : budgetStates[spend.tutor]}</strong>
        {spend.waitlisting &&
          " Le seuil de 80 % est atteint : les nouveaux inscrits sont placés sur liste d'attente."}
      </p>
      <p className="muted">
        À 80 % du plafond, les nouvelles inscriptions passent sur liste d&apos;attente.
        À 100 %, le tuteur se met en pause jusqu&apos;au mois suivant. Les prix par
        modèle sont à confirmer auprès du fournisseur.
      </p>
      <form action={setUsageSettings}>
        <div className="field">
          <label htmlFor="tutorMessagesPerDay">
            Messages au tuteur par élève et par jour (1 à 200)
          </label>
          <input
            id="tutorMessagesPerDay"
            name="tutorMessagesPerDay"
            type="number"
            min={1}
            max={200}
            step={1}
            defaultValue={limits.tutorMessagesPerDay}
            aria-describedby={described("tutorMessagesPerDay")}
            aria-invalid={wrong("tutorMessagesPerDay")}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="essayFeedbackPerWeek">
            Retours détaillés sur un texte rédigé, par élève et par semaine (0 à 50)
          </label>
          <input
            id="essayFeedbackPerWeek"
            name="essayFeedbackPerWeek"
            type="number"
            min={0}
            max={50}
            step={1}
            defaultValue={limits.essayFeedbackPerWeek}
            aria-describedby={described("essayFeedbackPerWeek", "feedback-hint")}
            aria-invalid={wrong("essayFeedbackPerWeek")}
            required
          />
        </div>
        <p className="hint" id="feedback-hint">
          Un retour détaillé utilise le modèle le plus coûteux : il est donné quand
          l&apos;élève envoie un texte rédigé d&apos;au moins 400 caractères. Au-delà de
          la limite, la réponse vient du modèle courant, avec une note.
        </p>
        <div className="field">
          <label htmlFor="grandOralPerWeek">
            Simulations de Grand oral par élève et par semaine (0 à 50)
          </label>
          <input
            id="grandOralPerWeek"
            name="grandOralPerWeek"
            type="number"
            min={0}
            max={50}
            step={1}
            defaultValue={limits.grandOralPerWeek}
            aria-describedby={described("grandOralPerWeek", "later-hint")}
            aria-invalid={wrong("grandOralPerWeek")}
            required
          />
        </div>
        <p className="hint" id="later-hint">
          Cette limite est enregistrée dès maintenant ; elle s&apos;appliquera quand les
          simulations existeront.
        </p>
        <div className="field">
          <label htmlFor="monthlyCeilingEuros">Plafond mensuel de dépense d&apos;IA, en euros</label>
          <input
            id="monthlyCeilingEuros"
            name="monthlyCeilingEuros"
            type="number"
            min={0.01}
            max={100000}
            step={0.01}
            defaultValue={limits.monthlyCeilingEuros ?? ""}
            aria-describedby={described("monthlyCeilingEuros", "ceiling-hint")}
            aria-invalid={wrong("monthlyCeilingEuros")}
          />
        </div>
        <p className="hint" id="ceiling-hint">
          Laissez vide pour fermer le tuteur.
        </p>
        <button type="submit">Valider les limites</button>
      </form>

      <h2>Liste d&apos;attente</h2>
      {waitlist.accounts.length === 0 ? (
        <p>Personne n&apos;attend.</p>
      ) : (
        <>
          <ul>
            {waitlist.accounts.map((account) => (
              <li key={account.email}>
                {account.email}, depuis le {dateTime.format(account.since)}
                <form action={admitWaitlisted}>
                  <input type="hidden" name="email" value={account.email} />
                  <button type="submit" className="secondary">
                    Admettre {account.email}
                  </button>
                </form>
              </li>
            ))}
          </ul>
          <form action={admitWaitlisted}>
            <input type="hidden" name="all" value="1" />
            <button type="submit">Admettre tout le monde</button>
          </form>
        </>
      )}
    </>
  );
}
