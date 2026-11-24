import type { Metadata } from "next";
import { PARENT_NOTICE } from "../../../server/app.ts";
import { confirmParentalConsent } from "../../actions.ts";

export const metadata: Metadata = { title: "Accord parental" };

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
        <p>
          Ce lien n&apos;est plus valide. Votre enfant peut en demander un
          nouveau depuis son compte.
        </p>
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
      <p>{PARENT_NOTICE}</p>
      <form action={confirmParentalConsent}>
        <input type="hidden" name="token" value={token} />
        <button type="submit">Je donne mon accord</button>
      </form>
    </>
  );
}
