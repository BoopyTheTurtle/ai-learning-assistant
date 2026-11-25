import type { Metadata } from "next";
import Link from "next/link";
import { parentNotice, SIGN_UP_DAYS, type ParentalConsentResult } from "../../../server/app.ts";
import { contactEmailFromEnv } from "../../../server/runtime.ts";
import { confirmParentalConsent } from "../../actions.ts";

export const metadata: Metadata = { title: "Accord parental" };

type Refusal = Extract<ParentalConsentResult, { ok: false }>["reason"];

const errors: Record<Refusal, string> = {
  invalid: "Ce lien n'est plus valide. Votre enfant peut en demander un nouveau depuis son compte.",
  expired: `Ce lien a expiré : il n'est valable que ${SIGN_UP_DAYS} jours après l'inscription. Sans votre accord dans ce délai, l'inscription est supprimée ; votre enfant pourra la recommencer.`,
};

export default async function ParentConfirm({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const { token, error } = await searchParams;

  if (error || !token) {
    return (
      <>
        <h1>Lien non valide</h1>
        <p>{errors[error === "expired" ? "expired" : "invalid"]}</p>
      </>
    );
  }

  return (
    <>
      <h1>Votre accord</h1>
      <p>
        Votre enfant, âgé de moins de 15 ans, souhaite utiliser Assistant
        Terminale pour réviser le bac. La loi demande votre accord.
      </p>
      <p>{parentNotice(contactEmailFromEnv())}</p>
      <p>
        <Link href="/confidentialite">Ce que l&apos;application garde, en détail</Link>
      </p>
      <form action={confirmParentalConsent}>
        <input type="hidden" name="token" value={token} />
        <button type="submit">Je donne mon accord</button>
      </form>
    </>
  );
}
