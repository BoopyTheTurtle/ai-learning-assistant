"use client";

import { useActionState } from "react";
import { submitMathsAnswer } from "../actions.ts";
import { AttemptFields } from "./attempt-fields.tsx";
import { MathsField } from "./maths-field.tsx";
import {
  practiceErrors,
  type AttemptOrigin,
  type MathsAnswerState,
} from "./messages.ts";

const initial: MathsAnswerState = { error: null };

/**
 * The answer form of a maths short answer: the maths field with its keypad.
 * The field keeps what was typed when the answer could not be checked.
 */
export function MathsAnswer({
  attempt,
  origin,
  disabled = false,
}: {
  attempt: string;
  origin: AttemptOrigin;
  disabled?: boolean;
}) {
  const [state, action, pending] = useActionState(submitMathsAnswer, initial);
  const message = state.error ? practiceErrors[state.error] : undefined;

  return (
    <form action={action}>
      <AttemptFields attempt={attempt} origin={origin} />
      {message && (
        <p className="error" role="alert" id="maths-answer-error">
          {message}
        </p>
      )}
      <MathsField
        id="maths-answer"
        label="Ta réponse"
        disabled={disabled}
        errorId={message && "maths-answer-error"}
      />
      <button type="submit" disabled={disabled || pending}>
        Valider
      </button>
    </form>
  );
}
