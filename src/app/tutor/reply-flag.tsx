"use client";

import { useActionState } from "react";
import { flagTutorReply } from "../actions.ts";
import { replyFlagErrors, type ReplyFlagState } from "./messages.ts";

/**
 * The control every tutor reply shows: a student reports a reply as wrong or
 * as harmful, with a short reason. The outcome is shown in place.
 */
export function ReplyFlagForm({ message, flagged }: { message: string; flagged: boolean }) {
  const initial: ReplyFlagState = { done: flagged, error: null, reason: "" };
  const [state, action, pending] = useActionState(flagTutorReply, initial);
  const error = state.error ? replyFlagErrors[state.error] : undefined;
  const id = `reply-flag-${message}`;

  if (state.done) {
    return (
      <p role="status" className="flag">
        <strong>Signalement enregistré.</strong> Merci : un enseignant va relire cette
        réponse.
      </p>
    );
  }
  return (
    <details className="flag" open={state.error !== null ? true : undefined}>
      <summary>Signaler cette réponse</summary>
      <form action={action}>
        <input type="hidden" name="message" value={message} />
        {error && (
          <p className="error" role="alert" id={`${id}-error`}>
            {error}
          </p>
        )}
        <fieldset>
          <legend>Qu&apos;est-ce qui ne va pas ?</legend>
          <label className="check">
            <input type="radio" name="kind" value="wrong" defaultChecked required />
            La réponse contient une erreur
          </label>
          <label className="check">
            <input type="radio" name="kind" value="harmful" required />
            La réponse est blessante ou dangereuse
          </label>
        </fieldset>
        <div className="field">
          <label htmlFor={id}>Explique en quelques mots</label>
          <textarea
            id={id}
            name="reason"
            rows={3}
            minLength={3}
            maxLength={500}
            defaultValue={state.reason}
            aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`}
            aria-invalid={error ? true : undefined}
            required
          />
        </div>
        <p className="hint" id={`${id}-hint`}>
          500 caractères au plus. Les enseignants lisent ta question, la réponse du
          tuteur et ton message, sans savoir qui les a envoyés.
        </p>
        <button type="submit" className="secondary" disabled={pending}>
          Envoyer le signalement
        </button>
      </form>
    </details>
  );
}
