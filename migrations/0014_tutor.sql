-- Full-text search for the tutor's lookup, in French: the official wording of
-- nodes and the student-facing text of items. Answers and explanations are
-- left out of the index: the lookup never reads a solution.
--
-- SEAM FOR EMBEDDINGS: vector search would add an embedding column and its
-- index beside each `search` column here, filled when the row is written, and
-- one more ranked list in `src/server/tutor-retrieval.ts`.
alter table node
  add column search tsvector
    generated always as (to_tsvector('french'::regconfig, wording)) stored;

create index node_search on node using gin (search);

alter table content_item_version
  add column search tsvector generated always as (
    to_tsvector(
      'french'::regconfig,
      coalesce(body ->> 'prompt', '') || ' ' ||
      coalesce(body ->> 'title', '') || ' ' ||
      coalesce(body ->> 'statement', '') || ' ' ||
      coalesce(body ->> 'text', '')
    )
  ) stored;

create index content_item_version_search on content_item_version using gin (search);

-- One row per call to the AI model, written by the model gateway: what was
-- asked for, what it cost, and how it ended. Month-to-date spend is the sum
-- of `cost_micro_eur`. The row outlives the account, so that deleting an
-- account never lowers the month's spend.
create table model_call (
  id uuid primary key default gen_random_uuid(),
  -- Calls can carry the same instant: the sequence orders them.
  seq bigint generated always as identity,
  account_id uuid references account (id) on delete set null,
  purpose text not null,
  tier text not null check (tier in ('fast', 'strong')),
  -- The model that answered; empty when the call failed before any did.
  model text not null,
  -- Input tokens billed at the full price, cache writes aside.
  input_tokens int not null check (input_tokens >= 0),
  output_tokens int not null check (output_tokens >= 0),
  -- Input tokens read from the prompt cache.
  cached_input_tokens int not null check (cached_input_tokens >= 0),
  -- Input tokens written to the prompt cache.
  cache_write_tokens int not null check (cache_write_tokens >= 0),
  -- Millionths of a euro, from the gateway's price table.
  cost_micro_eur bigint not null check (cost_micro_eur >= 0),
  duration_ms int not null check (duration_ms >= 0),
  outcome text not null check (outcome in ('ok', 'unavailable', 'refused')),
  created_at timestamptz not null
);

create index model_call_created on model_call (created_at);

-- What the model wrote, whole, for every call: the log of outputs. Kept
-- apart from the cost so that it goes with the account. The purge of tutor
-- conversations after 90 days must clear these rows too.
create table model_output (
  model_call_id uuid primary key references model_call (id) on delete cascade,
  account_id uuid not null references account (id) on delete cascade,
  output text not null,
  -- Its own date: the purge of old outputs goes by it.
  created_at timestamptz not null
);

create index model_output_created on model_output (created_at);

create index model_output_account on model_output (account_id);

-- One exchange between a student and the tutor, in general or about one
-- exercise the student has open.
create table tutor_conversation (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id) on delete cascade,
  started_at timestamptz not null,
  attempt_id uuid references attempt (id) on delete cascade,
  chain_attempt_id uuid references chain_attempt (id) on delete cascade,
  check (attempt_id is null or chain_attempt_id is null)
);

create index tutor_conversation_account on tutor_conversation (account_id);

-- One conversation per exercise: asking for help again continues it.
create unique index tutor_conversation_attempt on tutor_conversation (attempt_id)
  where attempt_id is not null;
create unique index tutor_conversation_chain on tutor_conversation (chain_attempt_id)
  where chain_attempt_id is not null;

-- What the student wrote and what the tutor answered, as the student saw it.
create table tutor_message (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  conversation_id uuid not null references tutor_conversation (id) on delete cascade,
  role text not null check (role in ('student', 'tutor')),
  content text not null,
  -- The notion the reply belongs to: a node of the student's programme.
  node_id uuid references node (id),
  hors_programme boolean not null default false,
  model_call_id uuid references model_call (id) on delete set null,
  -- True for a reply that failed midway: what the student was shown of it
  -- is kept, so that it can still be reported.
  incomplete boolean not null default false,
  created_at timestamptz not null,
  -- Grounding, held by the database as well as the code: a reply names a
  -- notion or is marked hors programme.
  constraint tutor_message_grounded
    check (role = 'student' or node_id is not null or hors_programme),
  check (role = 'tutor' or (node_id is null and not hors_programme))
);

create index tutor_message_conversation on tutor_message (conversation_id, seq);

-- A student's report of a reply as wrong or harmful: one per reply. It goes
-- with the conversation, so it holds nothing the conversation does not.
create table tutor_reply_flag (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  message_id uuid not null unique references tutor_message (id) on delete cascade,
  kind text not null check (kind in ('wrong', 'harmful')),
  reason text not null,
  created_at timestamptz not null,
  -- Set when a reviewer has dealt with the report.
  resolved_at timestamptz,
  resolved_by_email text,
  check ((resolved_at is null) = (resolved_by_email is null))
);
