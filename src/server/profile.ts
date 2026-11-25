import type { TransactionSql } from "postgres";
import { accountForSession, consentsAlone } from "./accounts.ts";
import type { App, AppDeps, ProfileInput } from "./app.ts";
import {
  isOption,
  isSpeciality,
  type Option,
  type Speciality,
} from "./catalogue.ts";
import type { EmailMessage } from "./ports.ts";
import { PLACEHOLDER_CONTACT } from "./contact.ts";
import {
  BACKUP_DAYS,
  CONVERSATION_DAYS,
  IDLE_LIMIT_MONTHS,
  SIGN_UP_DAYS,
} from "./retention-rules.ts";
import { allowSend, DAY_MS } from "./send-limit.ts";
import { canonicalEmail, hashOf, newToken, normaliseEmail } from "./tokens.ts";

type ProfileOperations = Pick<
  App,
  | "completeProfile"
  | "confirmParentalConsent"
  | "changeParentEmail"
  | "changeStudyChoices"
>;

type Choices = { specialities: Speciality[]; options: Option[] };
type ChoicesRefusal = "invalid-specialities" | "invalid-options";

/** A Terminale student keeps two distinct spécialités; options must fit them. */
function checkChoices(
  specialities: string[],
  options: string[],
): Choices | ChoicesRefusal {
  const [first, second] = specialities;
  if (
    specialities.length !== 2 ||
    first === second ||
    !specialities.every(isSpeciality)
  ) {
    return "invalid-specialities";
  }
  if (new Set(options).size !== options.length || !options.every(isOption)) {
    return "invalid-options";
  }
  // Maths expertes extends the maths spécialité; maths complémentaires is
  // for students who dropped it.
  const hasMaths = specialities.includes("maths");
  if (options.includes("maths-expertes") && !hasMaths) return "invalid-options";
  if (options.includes("maths-complementaires") && hasMaths) {
    return "invalid-options";
  }
  return { specialities, options };
}

/** The two bac sessions a student can be preparing: this school year's and the next. */
export function openSessionYears(now: Date): [number, number] {
  const year = now.getUTCFullYear();
  const first = now.getUTCMonth() >= 8 ? year + 1 : year;
  return [first, first + 1];
}

type ProfileRefusal =
  | "invalid-display-name"
  | "invalid-birth-date"
  | "invalid-session-year"
  | "consent-required"
  | ChoicesRefusal;

function checkProfile(
  input: ProfileInput,
  now: Date,
): ({ displayName: string } & Choices) | ProfileRefusal {
  const displayName = input.displayName.trim();
  if (displayName.length < 1 || displayName.length > 30) {
    return "invalid-display-name";
  }
  const { birthYear, birthMonth } = input;
  const bornInFuture =
    birthYear * 12 + (birthMonth - 1) >
    now.getUTCFullYear() * 12 + now.getUTCMonth();
  if (
    !Number.isInteger(birthYear) ||
    !Number.isInteger(birthMonth) ||
    birthMonth < 1 ||
    birthMonth > 12 ||
    birthYear < now.getUTCFullYear() - 100 ||
    bornInFuture
  ) {
    return "invalid-birth-date";
  }
  if (!openSessionYears(now).includes(input.sessionYear)) {
    return "invalid-session-year";
  }
  const choices = checkChoices(input.specialities, input.options);
  if (typeof choices === "string") return choices;
  if (!input.consent) return "consent-required";
  return { displayName, ...choices };
}

/**
 * A parent's address must be a valid one other than the student's own, in
 * any of its forms (a `+tag`, Gmail's dots), or the student could confirm
 * for themself.
 */
function parentAddress(input: string, studentEmail: string): string | null {
  const address = normaliseEmail(input);
  return address && canonicalEmail(address) !== canonicalEmail(studentEmail)
    ? address
    : null;
}

/** The instant an unfinished sign-up lapses: 30 days after its profile. */
const signUpEnd = (consentedAt: Date) => new Date(consentedAt.getTime() + SIGN_UP_DAYS * DAY_MS);

/** Emails to a parent per account while the parent has not answered, in all. */
const PARENT_EMAILS_IN_ALL = 5;

export function profileOperations({
  sql,
  email,
  clock,
  baseUrl,
  sendLimits,
  contactEmail,
}: AppDeps): ProfileOperations {
  /**
   * Counts one email to a parent against the windows: three a day per
   * account, three a day per parent address across accounts, and a hundred
   * a day for the whole site. False when one is full. The total per account
   * is counted with the link, in its transaction.
   */
  async function parentSendAllowed(accountId: string, parentEmail: string): Promise<boolean> {
    if (sendLimits === "off") return true;
    const now = clock.now();
    return (
      (await allowSend(sql, now, `parent-account:${accountId}`, DAY_MS, 3)) &&
      (await allowSend(sql, now, `parent-address:${canonicalEmail(parentEmail)}`, DAY_MS, 3)) &&
      (await allowSend(sql, now, "parent", DAY_MS, 100))
    );
  }

  /**
   * Replaces any earlier consent link for the account. Returns the message
   * to send once the transaction has committed.
   */
  async function newParentLink(
    tx: TransactionSql,
    account: { id: string; email: string },
    parentEmail: string,
    consentedAt: Date,
  ): Promise<EmailMessage> {
    const token = newToken();
    await tx`
      delete from parental_consent_link where account_id = ${account.id}
    `;
    await tx`
      insert into parental_consent_link (token_hash, account_id, created_at)
      values (${hashOf(token)}, ${account.id}, ${clock.now()})
    `;
    return parentMessage(
      parentEmail,
      account.email,
      `${baseUrl}/parent/confirm?token=${token}`,
      signUpEnd(consentedAt),
      contactEmail ?? PLACEHOLDER_CONTACT,
    );
  }

  return {
    async completeProfile(sessionToken, input) {
      const account = await accountForSession(sql, clock, sessionToken);
      if (!account) return { ok: false, reason: "not-signed-in" };
      if (account.status === "waitlisted") return { ok: false, reason: "waitlisted" };
      if (account.status !== "needs-profile") {
        return { ok: false, reason: "already-complete" };
      }

      const now = clock.now();
      const checked = checkProfile(input, now);
      if (typeof checked === "string") return { ok: false, reason: checked };

      let parentEmail: string | null = null;
      if (!consentsAlone(input.birthYear, input.birthMonth, now)) {
        if (!input.parentEmail?.trim()) {
          return { ok: false, reason: "parent-email-required" };
        }
        parentEmail = parentAddress(input.parentEmail, account.email);
        if (!parentEmail) return { ok: false, reason: "invalid-parent-email" };
        if (!(await parentSendAllowed(account.id, parentEmail))) {
          return { ok: false, reason: "too-many-requests" };
        }
      }

      const toParent = await sql.begin(async (tx) => {
        // The guard makes a profile write-once even under concurrent submits.
        const written = await tx`
          update account set
            display_name = ${checked.displayName},
            birth_year = ${input.birthYear},
            birth_month = ${input.birthMonth},
            session_year = ${input.sessionYear},
            specialities = ${checked.specialities},
            options = ${checked.options},
            consented_at = ${now},
            parent_email = ${parentEmail},
            parent_emails_sent = ${parentEmail ? 1 : 0}
          where id = ${account.id} and display_name is null
          returning id
        `;
        if (written.length === 0) return "already-complete" as const;
        return parentEmail ? newParentLink(tx, account, parentEmail, now) : null;
      });

      if (toParent === "already-complete") {
        return { ok: false, reason: "already-complete" };
      }
      if (!toParent) return { ok: true, status: "active" };
      await email.send(toParent);
      return { ok: true, status: "awaiting-parent" };
    },

    async confirmParentalConsent(token) {
      const now = clock.now();
      // A link lapses 30 days after it was sent, and with the sign-up, 30
      // days after the profile: whichever comes first. Confirmed once, it
      // stays confirmed.
      const lapsed = new Date(now.getTime() - SIGN_UP_DAYS * DAY_MS);
      const [link] = await sql<{ id: string }[]>`
        update account set
          parent_confirmed_at = coalesce(parent_confirmed_at, ${now})
        from parental_consent_link link
        where link.account_id = account.id
          and link.token_hash = ${hashOf(token)}
          and (account.parent_confirmed_at is not null
            or (link.created_at > ${lapsed} and account.consented_at > ${lapsed}))
        returning account.id
      `;
      if (link) return { ok: true };
      const [known] = await sql`
        select 1 from parental_consent_link where token_hash = ${hashOf(token)}
      `;
      return { ok: false, reason: known ? "expired" : "invalid" };
    },

    async changeParentEmail(sessionToken, newAddress) {
      const account = await accountForSession(sql, clock, sessionToken);
      if (!account) return { ok: false, reason: "not-signed-in" };
      if (account.status !== "awaiting-parent") {
        return { ok: false, reason: "not-awaiting-parent" };
      }
      const parentEmail = parentAddress(newAddress, account.email);
      if (!parentEmail) return { ok: false, reason: "invalid-parent-email" };
      if (!(await parentSendAllowed(account.id, parentEmail))) {
        return { ok: false, reason: "too-many-requests" };
      }

      const toParent = await sql.begin(async (tx) => {
        // Refused if the earlier parent confirmed in the meantime, or once
        // the account has had its emails in all.
        const [changed] = await tx<{ id: string; consented_at: Date }[]>`
          update account set
            parent_email = ${parentEmail},
            parent_emails_sent = parent_emails_sent + 1
          where id = ${account.id} and parent_confirmed_at is null
            and (${sendLimits === "off"} or parent_emails_sent < ${PARENT_EMAILS_IN_ALL})
          returning id, consented_at
        `;
        if (!changed) {
          const [still] = await tx`
            select 1 from account where id = ${account.id} and parent_confirmed_at is null
          `;
          return still ? ("too-many-requests" as const) : ("not-awaiting-parent" as const);
        }
        return newParentLink(tx, account, parentEmail, changed.consented_at);
      });

      if (typeof toParent === "string") return { ok: false, reason: toParent };
      await email.send(toParent);
      return { ok: true };
    },

    async changeStudyChoices(sessionToken, input) {
      const account = await accountForSession(sql, clock, sessionToken);
      if (!account) return { ok: false, reason: "not-signed-in" };
      // Staff are active without a profile; only a student has choices.
      if (account.status !== "active" || !account.profile) {
        return { ok: false, reason: "not-active" };
      }
      const choices = checkChoices(input.specialities, input.options);
      if (typeof choices === "string") return { ok: false, reason: choices };

      await sql`
        update account set
          specialities = ${choices.specialities},
          options = ${choices.options}
        where id = ${account.id}
      `;
      return { ok: true };
    },
  };
}

/**
 * What the app records about a student, as told to a parent, and whom to
 * write to. Keep it in step with the privacy notice, `/confidentialite`.
 *
 * AWAITING LEGAL REVIEW, like the privacy notice.
 */
export const parentNotice = (contactEmail: string) =>
  [
    "École Online est un outil gratuit de révision du bac, que votre enfant utilise de sa propre initiative, en dehors du lycée. Ses résultats ne servent qu'à ses révisions : ils ne comptent ni dans ses notes, ni pour le bac, ni dans son dossier Parcoursup, et ni son lycée ni ses enseignants ne les voient.",
    "Nous enregistrons son adresse e-mail, son mois et son année de naissance, son année de bac, ses spécialités et options, un pseudonyme, son réglage d'affichage (police adaptée à la dyslexie), puis ses réponses aux exercices, ainsi que votre adresse e-mail pour garder la trace de votre accord. Nous ne demandons ni nom, ni établissement, ni photo, ni localisation. Le service est gratuit, sans publicité ni traceur tiers.",
    "Les données sont hébergées en Allemagne par Hetzner Online GmbH. Pour envoyer les messages du service, son adresse e-mail et la vôtre sont transmises à Brevo, un prestataire d'envoi d'e-mails établi en France.",
    "Le tuteur est une intelligence artificielle : les messages que votre enfant lui écrit sont envoyés à un fournisseur d'IA externe, sans son nom, son adresse e-mail ni sa date de naissance.",
    `Ses conversations avec le tuteur sont effacées ${CONVERSATION_DAYS} jours après avoir été écrites, et un compte resté ${IDLE_LIMIT_MONTHS} mois sans connexion est supprimé. Les sauvegardes de la base sont gardées ${BACKUP_DAYS} jours : une donnée supprimée en disparaît au plus tard ${BACKUP_DAYS} jours après.`,
    `Pour retirer votre accord ou demander la suppression du compte et de ses données, à tout moment, écrivez à ${contactEmail}.`,
  ].join(" ");

const frenchDate = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "numeric",
  month: "long",
  year: "numeric",
});

function parentMessage(
  to: string,
  studentEmail: string,
  link: string,
  lapsesAt: Date,
  contactEmail: string,
): EmailMessage {
  return {
    to,
    subject: "Votre accord pour le compte de votre enfant",
    text: [
      "Bonjour,",
      "",
      `Un élève de moins de 15 ans a créé un compte sur École Online avec l'adresse ${studentEmail} et vous a désigné comme parent ou responsable légal. La loi demande votre accord avant qu'il utilise le service.`,
      "",
      parentNotice(contactEmail),
      "",
      "Pour donner votre accord, ouvrez ce lien :",
      link,
      "",
      `Ce lien est valable jusqu'au ${frenchDate.format(lapsesAt)}, ${SIGN_UP_DAYS} jours après l'inscription. Sans accord de votre part d'ici là, le compte et ce qu'il contient sont supprimés.`,
      "",
      "Si vous n'êtes pas concerné, ignorez ce message : le compte restera bloqué.",
      "",
    ].join("\n"),
  };
}
