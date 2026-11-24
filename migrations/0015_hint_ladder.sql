-- The hint ladder: how much help the tutor has given on one exercise. It is
-- state on the attempt, moved by the server alone, one level at a time:
-- 1 nudge, 2 concept pointer, 3 next step, 4 full worked solution.
alter table attempt
  add column hint_level int not null default 0 check (hint_level between 0 and 4),
  -- When the student first showed a real attempt: a step, an answer, or a
  -- plan that addresses the question.
  add column real_attempt_at timestamptz,
  -- When the tutor gave the full solution, and whether a real attempt came
  -- before it. Recorded before the model is shown the solution.
  add column solution_revealed_at timestamptz,
  add column revealed_after_attempt boolean,
  add constraint attempt_reveal_recorded
    check ((solution_revealed_at is null) = (revealed_after_attempt is null)),
  add constraint attempt_reveal_is_level_four
    check (solution_revealed_at is null or hint_level = 4);

alter table chain_attempt
  add column hint_level int not null default 0 check (hint_level between 0 and 4),
  -- Also set by the first proposal the student submits on the chain.
  add column real_attempt_at timestamptz,
  add column solution_revealed_at timestamptz,
  add column revealed_after_attempt boolean,
  add constraint chain_attempt_reveal_recorded
    check ((solution_revealed_at is null) = (revealed_after_attempt is null)),
  add constraint chain_attempt_reveal_is_level_four
    check (solution_revealed_at is null or hint_level = 4);

alter table tutor_message
  -- The level of help a reply gave on an exercise; null outside the ladder.
  add column hint_level int check (hint_level between 0 and 4),
  -- False for a reply the server wrote itself, word for word.
  add column generated boolean not null default true;
