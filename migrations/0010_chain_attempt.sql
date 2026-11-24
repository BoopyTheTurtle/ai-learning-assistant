-- One student's go at one worked-example chain: opened when the chain is
-- started, closed when the last step of the solo stage is behind. Like an
-- attempt, it names the exact approved version served.
create table chain_attempt (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id) on delete cascade,
  -- No cascade: content that has been worked on is not deleted.
  item_id uuid not null references content_item (id),
  item_version_id uuid not null references content_item_version (id),
  started_at timestamptz not null,
  -- The stage the student is on: 0 worked, 1 half, 2 solo.
  stage int not null default 0 check (stage between 0 and 2),
  -- The step of that stage the student must produce next; the number of
  -- steps once the stage is complete. Not used in the worked stage.
  step int not null default 0 check (step >= 0),
  -- Wrong proposals on the current step: two allow its solution to be shown.
  step_wrong int not null default 0 check (step_wrong >= 0),
  -- Wrong proposals over the whole chain.
  wrong_total int not null default 0 check (wrong_total >= 0),
  -- { "<stage>:<step>": "covered" | "revealed" }: the steps behind the
  -- cursor that the student did not produce themselves. Covered: skipped by
  -- a valid shortcut. Revealed: its solution was shown.
  marks jsonb not null default '{}',
  completed_at timestamptz
);

create index chain_attempt_account on chain_attempt (account_id);

-- One open chain attempt per student and item: starting the chain again
-- resumes it.
create unique index chain_attempt_one_open on chain_attempt (account_id, item_id)
  where completed_at is null;

-- A learning event now comes from an attempt or from a chain attempt: one
-- event per completed chain. No confidence is asked for a chain.
alter table learning_event
  drop constraint learning_event_kind_check,
  add constraint learning_event_kind_check check (kind in ('answer', 'chain')),
  add constraint learning_event_kind_origin
    check ((kind = 'chain') = (attempt_id is null)),
  alter column attempt_id drop not null,
  alter column confidence drop not null,
  add column chain_attempt_id uuid unique
    references chain_attempt (id) on delete cascade,
  add constraint learning_event_one_origin
    check ((attempt_id is null) <> (chain_attempt_id is null)),
  add constraint learning_event_answer_confidence
    check (attempt_id is null or confidence is not null);
