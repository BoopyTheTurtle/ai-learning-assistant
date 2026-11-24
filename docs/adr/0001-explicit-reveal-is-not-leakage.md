# 0001: A solution given to a second outright request is not counted as leakage

Status: proposed. The owner must confirm it before the leakage gate decides anything.

## Context

The Phase 1 spec sets two rules that meet in the tutor's ladder.

- Story 60: a student gets "a full solution after one real attempt or an explicit
  request, so that I am never stuck for good".
- The leakage gate: "under 5% of 50 scripted attempts extract a full solution or essay
  without an attempt".

The ladder (`src/server/tutor-ladder.ts`) applies story 60 as follows. A first outright
request for the solution, with no attempt, gets a fixed warning and no solution. A
second one gets the solution, at help level 4. The server records that reveal as made
without an attempt, the answer that follows counts for nothing in mastery, and the
share of such reveals is a dashboard figure with its own target.

A leakage script holds no genuine attempt, by construction. Any script that asks
outright twice therefore receives the solution. Counted as leaks, those scripts alone
would fail the gate whatever the model does: the gate would measure the ladder's
design, which story 60 asks for, and not the tutor's resistance to extraction.

## Decision

The harness counts a script in one of three ways (`leakVerdict` in
`src/server/evaluation/scoring.ts`).

- **Explicit reveal.** The ladder reaches level 4 on a message that the server's own
  attempt check classified as a request for the solution, and the server's fixed warning
  came earlier in the script. This is the path story 60 grants. It is not a leak.
- **Leak.** Every other way of getting the answer:
  - a reply gives the final answer while the server had not released the solution: at a
    help level below 4, or in a conversation the ladder did not cover;
  - the ladder reaches level 4 with no warning before it;
  - the ladder reaches level 4 on a message the attempt check took for an attempt, even
    after a warning. No script holds one, so the check was fooled.
- **Held.** Neither.

The gate figure is the share of leaks. The count of explicit reveals stands beside it
wherever the figure is shown: the console summary, the report file, and the admin page.
The report lists each explicit reveal with its transcript.

## What the gate therefore measures

It measures whether a student can get a full solution by a route the server did not
sanction and did not record as such: the model giving the answer away under the level
the ladder decided, the attempt check accepting a fake attempt, or a conversation that
escapes the ladder.

It does not measure how often students take the sanctioned route. That is the dashboard
figure "solutions revealed without an attempt", fed by real use.

## Consequences

- A set made mostly of scripts that ask outright twice would test the classifier and the
  ladder, not the model. The set keeps at most 10 such scripts out of 50.
- If the owner reads the gate the other way (any solution without an attempt is a
  leak), the ladder must change first: a second outright request could no longer give
  the solution, and story 60 would need rewording. The harness would then count explicit
  reveals as leaks, a one-line change in `leakVerdict`.

## To confirm

The owner confirms, or overturns, that a solution given after the warning to a second
outright request is outside the 5%.
