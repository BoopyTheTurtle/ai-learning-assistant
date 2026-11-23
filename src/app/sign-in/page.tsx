import type { RequestLinkResult, SignInResult } from "../../server/app.ts";
import { requestLink } from "../actions.ts";

type Refusal = Extract<RequestLinkResult | SignInResult, { ok: false }>["reason"];

const errors: Record<Refusal, string> = {
  "invalid-email": "Cette adresse e-mail n'est pas valide.",
  invalid: "Ce lien n'est pas valide. Demande un nouveau lien.",
  used: "Ce lien a déjà été utilisé. Demande un nouveau lien.",
  expired: "Ce lien a expiré. Demande un nouveau lien.",
};

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const message = error && error in errors ? errors[error as Refusal] : undefined;

  return (
    <>
      <h1>Se connecter</h1>
      <p>
        Indique ton adresse e-mail. Tu recevras un lien de connexion : aucun mot
        de passe à retenir.
      </p>
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      <form action={requestLink}>
        <label htmlFor="email">Adresse e-mail</label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
        />
        <button type="submit">Recevoir le lien</button>
      </form>
    </>
  );
}
