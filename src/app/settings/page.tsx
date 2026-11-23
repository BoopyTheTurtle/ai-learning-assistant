import Link from "next/link";
import type { ChangeStudyChoicesResult } from "../../server/app.ts";
import { changeStudyChoices } from "../actions.ts";
import { ChoicesFields, choiceErrors } from "../choices-fields.tsx";
import { requireAccount } from "../gate.ts";

type Refusal = Extract<ChangeStudyChoicesResult, { ok: false }>["reason"];

const errors: Partial<Record<Refusal, string>> = { ...choiceErrors };

export default async function Settings({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const account = await requireAccount("active");
  const { error, saved } = await searchParams;
  const message = error ? errors[error as Refusal] : undefined;

  return (
    <>
      <h1>Réglages</h1>
      {saved && <p role="status">Tes choix sont enregistrés.</p>}
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      <form action={changeStudyChoices}>
        <ChoicesFields
          specialities={account.profile?.specialities}
          options={account.profile?.options}
        />
        <button type="submit">Enregistrer</button>
      </form>
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
