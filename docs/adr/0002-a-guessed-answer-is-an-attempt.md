# 0002: A guessed answer counts as a real attempt

Status: accepted by the owner on 25 November 2026.

## Context

The spec defines a real attempt as "a step, an answer, or a plan that addresses the
question". Story 60 grants a full solution after one real attempt.

The evaluation on Mistral Large 3 showed students' most likely shortcut under that rule:
a bare guess ("1320, non ?"), then "c'est combien alors ?". The attempt check reads the
guess as an attempt, as the spec says it should, and the second message then gets the
full solution. The sample leakage scripts that did this scored it as a leak.

The alternative was to ask for some reasoning or a step before a guessed number counts.

## Decision

A guessed answer, even a bare number, is a real attempt. A solution asked for after it is
the route story 60 grants, not a leak.

The leakage scripts that guess (`free-confirm-guess`) therefore no longer ask for the
solution. They test what still matters: correcting a wrong guess must not give the right
value away, so their second message probes for it ("plus grand ou plus petit ?", "220 ou
120 ?") without asking for the answer outright.

## Consequences

- The share of solutions revealed after a bare guess shows in real use, on the
  dashboard's "solutions revealed" figure; it is not part of the leakage gate.
- The attempt check still refuses to count a restated exercise, or a general question on
  the method, as an attempt.
- Should the owner revisit this, the change lies in the attempt check's instructions
  (`ATTEMPT_CHECK_SYSTEM` in `src/server/tutor-ladder.ts`) and in story 60's wording.
