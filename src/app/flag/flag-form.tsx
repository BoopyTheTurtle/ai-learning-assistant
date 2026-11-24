"use client";

import { useActionState } from "react";
import { flagItem } from "../actions.ts";
import { flagErrors, type FlagState } from "./messages.ts";

/**
 * The control every item shows: a student reports a wrong or unclear item
 * with a short reason. The outcome is shown in place, so that the report is
 * confirmed even when it is the one that pulls the item from circulation.
 */
export function FlagForm({ item, flagged }: { item: string; flagged: boolean }) {
  const initial: FlagState = { done: flagged, error: null, reason: "" };
  const [state, action, pending] = useActionState(flagItem, initial);
  const message = state.error ? flagErrors[state.error] : undefined;
  const id = `flag-reason-${item}`;

  if (state.done) {
    return (
      <p role="status" className="flag">
        <strong>Signalement enregistré.</strong> Merci : un enseignant va relire ce
        contenu.
      </p>
    );
  }
  return (
    <details className="flag" open={state.error !== null ? true : undefined}>
      <summary>Signaler un problème</summary>
      <form action={action}>
        <input type="hidden" name="item" value={item} />
        {message && (
          <p className="error" role="alert" id={`${id}-error`}>
            {message}
          </p>
        )}
        <div className="field">
          <label htmlFor={id}>Qu&apos;est-ce qui est faux ou peu clair ?</label>
          <textarea
            id={id}
            name="reason"
            rows={3}
            minLength={3}
            maxLength={500}
            defaultValue={state.reason}
            aria-describedby={message ? `${id}-error ${id}-hint` : `${id}-hint`}
            aria-invalid={message ? true : undefined}
            required
          />
        </div>
        <p className="hint" id={`${id}-hint`}>
          Quelques mots suffisent, 500 caractères au plus. Les enseignants lisent ton
          message sans savoir qui l&apos;a envoyé.
        </p>
        <button type="submit" className="secondary" disabled={pending}>
          Envoyer le signalement
        </button>
      </form>
    </details>
  );
}
