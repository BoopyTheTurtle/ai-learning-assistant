"use client";

import { useActionState } from "react";
import { proposeChainStep, revealChainStep } from "../actions.ts";
import { MathsField } from "../practice/maths-field.tsx";
import { proposalErrors, type ProposalState } from "./messages.ts";

/**
 * The form of the step to produce now: the maths field with its keypad. A
 * wrong proposal, or one the checker could not judge, comes back here with
 * what was typed. Once two proposals were wrong, the solution may be shown.
 */
export function Proposal({
  item,
  chain,
  stepNumber,
  canReveal,
}: {
  item: string;
  chain: string;
  /** The place of the step in its stage, from 1. */
  stepNumber: number;
  canReveal: boolean;
}) {
  const initial: ProposalState = { error: null, wrongStep: null, canReveal };
  const [state, action, pending] = useActionState(proposeChainStep, initial);
  const message = state.error ? proposalErrors[state.error] : undefined;
  const fields = (
    <>
      <input type="hidden" name="item" value={item} />
      <input type="hidden" name="chain" value={chain} />
    </>
  );

  return (
    <>
      <form action={action}>
        {fields}
        {message && (
          <p className="error" role="alert" id="step-proposal-error">
            {message}
          </p>
        )}
        {state.wrongStep !== null && (
          <p className="error" role="alert" id="step-proposal-wrong">
            <strong>Première erreur : l&apos;étape {state.wrongStep}.</strong> Ce
            n&apos;est pas le résultat attendu à cette étape. Reprends ton calcul et
            propose-la de nouveau : la suite n&apos;est pas vérifiée tant que cette
            étape n&apos;est pas juste.
          </p>
        )}
        <MathsField
          id="step-proposal"
          label={`Ta proposition pour l'étape ${stepNumber}`}
          errorId={
            message
              ? "step-proposal-error"
              : state.wrongStep !== null
                ? "step-proposal-wrong"
                : undefined
          }
        />
        <button type="submit" disabled={pending}>
          Vérifier cette étape
        </button>
      </form>
      {state.canReveal && (
        <form action={revealChainStep}>
          {fields}
          <p className="hint">
            Deux propositions n&apos;ont pas abouti. Tu peux afficher cette étape pour
            continuer ; la chaîne ne comptera alors pas dans ta maîtrise.
          </p>
          <button type="submit" className="secondary">
            Afficher cette étape
          </button>
        </form>
      )}
    </>
  );
}
