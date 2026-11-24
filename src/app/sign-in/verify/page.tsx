import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { confirmSignIn } from "../../actions.ts";

export const metadata: Metadata = { title: "Confirmer la connexion" };

/**
 * Landing page for the emailed link. The token is consumed only when the
 * student presses the button, so mail scanners that prefetch links cannot
 * burn it.
 */
export default async function Verify({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) redirect("/sign-in?error=invalid");

  return (
    <>
      <h1>Confirmer la connexion</h1>
      <p>Appuie sur le bouton pour te connecter.</p>
      <form action={confirmSignIn}>
        <input type="hidden" name="token" value={token} />
        <button type="submit">Continuer</button>
      </form>
    </>
  );
}
