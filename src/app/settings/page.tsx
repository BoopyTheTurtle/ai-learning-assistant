import type { Metadata } from "next";
import Link from "next/link";
import type { ChangeStudyChoicesResult } from "../../server/app.ts";
import { getApp } from "../../server/runtime.ts";
import { changeStudyChoices, setDisplayPreference } from "../actions.ts";
import { ChoicesFields, choiceErrors } from "../choices-fields.tsx";
import { Notice } from "../focus.tsx";
import { requireAccount } from "../gate.ts";
import { readSessionToken } from "../session.ts";

export const metadata: Metadata = { title: "Réglages" };

type Refusal = Extract<ChangeStudyChoicesResult, { ok: false }>["reason"];

const errors: Partial<Record<Refusal, string>> = { ...choiceErrors };

export default async function Settings({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; display?: string }>;
}) {
  const account = await requireAccount("active");
  const { dyslexiaFriendly } = await getApp().displayPreference(await readSessionToken());
  const { error, saved, display } = await searchParams;
  const message = error ? errors[error as Refusal] : undefined;

  return (
    <>
      <h1>Réglages</h1>
      {saved && (
        <Notice kind="status" when="saved">
          Tes choix sont enregistrés.
        </Notice>
      )}
      {display === "saved" && (
        <Notice kind="status" when="display">
          L&apos;affichage est enregistré.
        </Notice>
      )}

      {/*
        Staff have no student profile to edit: the display is theirs too, so
        that section speaks to no one in particular, neither `tu` nor `vous`.
      */}
      {account.profile && (
        <section aria-labelledby="choices">
          <h2 id="choices">Mes enseignements</h2>
          {message && (
            <Notice kind="error" id="choices-error" when={error ?? ""}>
              {message}
            </Notice>
          )}
          <form action={changeStudyChoices}>
            <ChoicesFields
              specialities={account.profile.specialities}
              options={account.profile.options}
              error={message && error ? { reason: error, id: "choices-error" } : undefined}
            />
            <button type="submit">Enregistrer</button>
          </form>
        </section>
      )}

      <section aria-labelledby="display">
        <h2 id="display">Affichage</h2>
        <form action={setDisplayPreference}>
          <label className="check">
            <input
              type="checkbox"
              name="dyslexiaFriendly"
              defaultChecked={dyslexiaFriendly}
              aria-describedby="dyslexia-hint"
            />
            Affichage adapté à la dyslexie
          </label>
          <p className="hint" id="dyslexia-hint">
            Une police dessinée pour les lecteurs dyslexiques, et plus d&apos;espace entre
            les lettres, les mots, les lignes et les paragraphes. Le réglage est enregistré
            sur le compte : il s&apos;applique sur tous les appareils.
          </p>
          <button type="submit">Valider l&apos;affichage</button>
        </form>
      </section>

      {account.role === "student" && (
        <p>
          <Link href="/account">Mes données et mon compte</Link>
          <span className="muted"> · télécharger mes données, supprimer mon compte</span>
        </p>
      )}
      <p>
        <Link href="/">Retour</Link>
      </p>
    </>
  );
}
