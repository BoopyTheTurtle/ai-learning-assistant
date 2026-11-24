-- The hint ladder: how much help the tutor has given on one exercise. It is
-- state on the attempt, moved by the server alone, one level at a time and
-- only when help is asked for: 1 nudge, 2 concept pointer, 3 next step,
-- 4 full worked solution.
alter table attempt
  add column hint_level int not null default 0 check (hint_level between 0 and 4),
  -- When the student first showed a real attempt: a step, an answer, or a
  -- plan that addresses the question.
  add column real_attempt_at timestamptz,
  -- When the student first asked outright for the solution with no attempt.
  -- That first request gets none; a second one does.
  add column solution_asked_at timestamptz,
  -- When the tutor gave the full solution, and whether a real attempt came
  -- before it. Recorded before the model is shown the solution.
  add column solution_revealed_at timestamptz,
  add column revealed_after_attempt boolean,
  add constraint attempt_reveal_recorded
    check ((solution_revealed_at is null) = (revealed_after_attempt is null)),
  add constraint attempt_reveal_is_level_four
    check (solution_revealed_at is null or hint_level = 4);

-- On a chain the ladder is per step: the level belongs to the step named in
-- hint_step ("<stage>:<step>") and starts again from nothing when the cursor
-- moves on. Level 4 reveals that one step, as the chain's own reveal does.
alter table chain_attempt
  add column hint_level int not null default 0 check (hint_level between 0 and 4),
  add column hint_step text,
  -- The highest level reached on any step: what the learning event carries.
  add column max_hint_level int not null default 0
    check (max_hint_level between 0 and 4),
  -- Also set by the first proposal the student submits on the chain.
  add column real_attempt_at timestamptz,
  -- The step on which the solution was asked outright with no attempt.
  add column solution_asked_step text,
  -- The first time the tutor revealed a step, and whether a real attempt
  -- on the chain came before it.
  add column solution_revealed_at timestamptz,
  add column revealed_after_attempt boolean,
  add constraint chain_attempt_reveal_recorded
    check ((solution_revealed_at is null) = (revealed_after_attempt is null)),
  add constraint chain_attempt_max_level check (max_hint_level >= hint_level);

alter table tutor_message
  -- The level of help a reply gave on an exercise; null outside the ladder.
  add column hint_level int check (hint_level between 0 and 4),
  -- False for a reply the server wrote itself, word for word.
  add column generated boolean not null default true;
