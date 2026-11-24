-- The weekly checkpoint: a short test on what the student has studied, with
-- the tutor, the hints, and every correction switched off until it is over.
-- One per student and week; the week is named by its Monday, in Paris.
create table checkpoint (
  id uuid primary key default gen_random_uuid(),
  -- Checkpoints can carry the same instant: the sequence orders them.
  seq bigint generated always as identity,
  account_id uuid not null references account (id) on delete cascade,
  week date not null,
  started_at timestamptz not null,
  -- The time limit, fixed at the start. Past it the checkpoint is closed the
  -- next time it is read, as of this instant.
  deadline_at timestamptz not null,
  closed_at timestamptz,
  -- The score, written when the checkpoint closes: the answers that were
  -- right, over the questions that could still be answered. A question left
  -- unanswered counts as wrong.
  correct_count int check (correct_count >= 0),
  item_count int check (item_count >= correct_count),
  -- Of two starts sent at once, one wins.
  unique (account_id, week),
  check ((closed_at is null) = (item_count is null)),
  check ((closed_at is null) = (correct_count is null)),
  check (deadline_at > started_at)
);

create index checkpoint_open on checkpoint (account_id) where closed_at is null;

-- One question of a checkpoint. Like an attempt, it names the exact approved
-- version served.
create table checkpoint_item (
  id uuid primary key default gen_random_uuid(),
  checkpoint_id uuid not null references checkpoint (id) on delete cascade,
  position int not null check (position >= 0),
  -- No cascade: content that has been answered is not deleted.
  item_id uuid not null references content_item (id),
  item_version_id uuid not null references content_item_version (id),
  -- What the student gave, in the shape of its item type; null until then.
  answer jsonb,
  correct boolean,
  answered_at timestamptz,
  -- True when the item left circulation before it was answered: it is then
  -- left out of the score.
  dropped boolean not null default false,
  unique (checkpoint_id, position),
  unique (checkpoint_id, item_id),
  check ((answered_at is null) = (answer is null)),
  check ((answered_at is null) = (correct is null)),
  check (not dropped or answered_at is null)
);

-- A learning event now has a third origin: one per graded answer of a
-- checkpoint, of kind `checkpoint`. No confidence is asked, and no help can
-- have been given.
alter table learning_event
  add column checkpoint_item_id uuid unique
    references checkpoint_item (id) on delete cascade,
  drop constraint learning_event_kind_check,
  drop constraint learning_event_kind_origin,
  drop constraint learning_event_one_origin,
  add constraint learning_event_kind_check
    check (kind in ('answer', 'chain', 'checkpoint')),
  add constraint learning_event_one_origin
    check (num_nonnulls(attempt_id, chain_attempt_id, checkpoint_item_id) = 1),
  add constraint learning_event_kind_origin check (
    (kind = 'answer') = (attempt_id is not null)
    and (kind = 'chain') = (chain_attempt_id is not null)
    and (kind = 'checkpoint') = (checkpoint_item_id is not null)
  ),
  add constraint learning_event_checkpoint_unassisted check (
    checkpoint_item_id is null
    or (hint_level = 0 and not assisted and not solution_revealed)
  );
