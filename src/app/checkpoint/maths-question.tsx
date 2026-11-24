"use client";

import { useActionState } from "react";
import { answerCheckpointMaths } from "../actions.ts";
import { MathsField } from "../practice/maths-field.tsx";
import { checkpointErrors, type CheckpointMathsState } from "./messages.ts";

const initial: CheckpointMathsState = { error: null };

/**
 * The answer form of a maths question in a checkpoint: the maths field with
 * its keypad. The field keeps what was typed when the answer could not be
 * checked.
 */
export function MathsQuestion({ position }: { position: number }) {
  const [state, action, pending] = useActionState(answerCheckpointMaths, initial);
  const message = state.error ? checkpointErrors[state.error] : undefined;

  return (
    <form action={action}>
      <input type="hidden" name="position" value={position} />
      {message && (
        <p className="error" role="alert" id="maths-answer-error">
          {message}
        </p>
      )}
      <MathsField
        id="maths-answer"
        label="Ta réponse"
        errorId={message && "maths-answer-error"}
      />
      <button type="submit" disabled={pending}>
        Valider
      </button>
    </form>
  );
}
