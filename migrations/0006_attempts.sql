-- One student's go at one item: opened when the question is served, closed
-- when the answer is graded. It names the exact approved version served, so
-- that a later edit of the item never changes what was answered.
create table attempt (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id) on delete cascade,
  -- No cascade: content that has been answered is not deleted.
  item_id uuid not null references content_item (id),
  item_version_id uuid not null references content_item_version (id),
  started_at timestamptz not null,
  -- 1 "je ne sais pas", 2 "pas sûr", 3 "assez sûr", 4 "certain". Stated once,
  -- before the answer.
  confidence int check (confidence between 1 and 4),
  confidence_at timestamptz,
  answered_at timestamptz,
  check ((confidence is null) = (confidence_at is null)),
  check (answered_at is null or confidence is not null)
);

create index attempt_account on attempt (account_id);

-- One open attempt per student and item: opening the item again returns it.
-- Otherwise a student could read a revealed answer, start afresh, and claim
-- to have known it.
create unique index attempt_one_open on attempt (account_id, item_id)
  where answered_at is null;

-- What the learner model consumes: one row per graded answer. The nodes an
-- event bears on are not copied here; they are reached through the item's
-- tags (content_item_node).
create table learning_event (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id) on delete cascade,
  item_id uuid not null references content_item (id),
  item_version_id uuid not null references content_item_version (id),
  attempt_id uuid not null unique references attempt (id) on delete cascade,
  kind text not null check (kind in ('answer')),
  correct boolean not null,
  confidence int not null check (confidence between 1 and 4),
  -- From the question being served to the answer, by the server clock.
  duration_ms int not null check (duration_ms >= 0),
  -- True when the student judged their own answer (recall).
  self_graded boolean not null,
  -- What the student gave, in the shape of its item type.
  answer jsonb not null,
  hint_level int not null default 0 check (hint_level >= 0),
  solution_revealed boolean not null default false,
  assisted boolean not null default false,
  created_at timestamptz not null
);

create index learning_event_account_created on learning_event (account_id, created_at);
create index learning_event_account_item on learning_event (account_id, item_id);
