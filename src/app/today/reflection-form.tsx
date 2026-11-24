"use client";

import { useActionState } from "react";
import { saveReflection } from "../actions.ts";
import { reflectionErrors, type ReflectionState } from "./messages.ts";

const initial: ReflectionState = { error: null, hardest: "", next: "" };

/**
 * The closing reflection. When it is refused, the error is tied to its field
 * and the fields keep what was typed.
 */
export function ReflectionForm() {
  const [state, action, pending] = useActionState(saveReflection, initial);
  const problem = state.error ? reflectionErrors[state.error] : undefined;
  const on = (field: "hardest" | "next") =>
    problem?.field === field ? problem.text : undefined;

  return (
    <form action={action}>
      <div className="field">
        <label htmlFor="hardest">Qu&apos;est-ce qui a été le plus difficile ?</label>
        <textarea
          id="hardest"
          name="hardest"
          rows={3}
          maxLength={500}
          defaultValue={state.hardest}
          aria-invalid={on("hardest") ? true : undefined}
          aria-describedby={on("hardest") ? "hardest-error" : undefined}
          required
        />
        {on("hardest") && (
          <p className="error" role="alert" id="hardest-error">
            {on("hardest")}
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor="next">Que vas-tu revoir ensuite ?</label>
        <textarea
          id="next"
          name="next"
          rows={3}
          maxLength={500}
          defaultValue={state.next}
          aria-invalid={on("next") ? true : undefined}
          aria-describedby={on("next") ? "next-error" : undefined}
        />
        {on("next") && (
          <p className="error" role="alert" id="next-error">
            {on("next")}
          </p>
        )}
      </div>
      <button type="submit" disabled={pending}>
        Enregistrer et terminer
      </button>
    </form>
  );
}
