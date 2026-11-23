-- A drafted content item, tagged to nodes of one signed-off programme version.
-- `ref` is the drafter's stable identifier: importing a batch twice finds the
-- same item again instead of duplicating it.
create table content_item (
  id uuid primary key default gen_random_uuid(),
  -- No cascade: a programme that carries content cannot be deleted.
  programme_version_id uuid not null references programme_version (id),
  ref text not null,
  type text not null check (type in (
    'recall', 'short-answer', 'qcm', 'chain', 'exam-task', 'summary'
  )),
  created_at timestamptz not null,
  -- A withdrawn item is served to no one until it is reinstated. The actor is
  -- null when the item was pulled automatically.
  withdrawn_at timestamptz,
  withdrawn_by uuid references account (id) on delete set null,
  withdrawn_by_email text,
  withdrawn_reason text,
  unique (programme_version_id, ref),
  check (withdrawn_at is null or withdrawn_reason is not null)
);

create table content_item_node (
  item_id uuid not null references content_item (id) on delete cascade,
  node_id uuid not null references node (id) on delete cascade,
  primary key (item_id, node_id)
);

create index content_item_node_node on content_item_node (node_id);

-- Every state an item has been in. A version's content is never rewritten: a
-- re-import or a reviewer's edit adds the next one, and a version still
-- pending then becomes superseded. The source, licence, attribution,
-- and pool are part of the version, so that changing them goes through review
-- like the body does.
create table content_item_version (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references content_item (id) on delete cascade,
  version int not null check (version >= 1),
  body jsonb not null,
  source text not null,
  licence text not null,
  attribution text not null,
  pool text not null check (pool in ('open', 'share-alike', 'non-commercial')),
  status text not null check (status in (
    'pending', 'approved', 'rejected', 'superseded'
  )),
  reject_reason text,
  reviewed_by uuid references account (id) on delete set null,
  -- Kept as text too: the reviewer's name must outlive the account.
  reviewed_by_email text,
  reviewed_at timestamptz,
  created_at timestamptz not null,
  unique (item_id, version),
  -- The review gate, held by the database as well as the code.
  check (
    status <> 'approved'
    or (source <> '' and licence <> '' and attribution <> '')
  ),
  check (
    status in ('pending', 'superseded')
    or (reviewed_at is not null and reviewed_by_email is not null)
  ),
  check (status <> 'rejected' or reject_reason is not null)
);

-- Site-wide switches. First use: `non-commercial-pool`, true once a lawyer
-- has cleared serving that pool.
create table setting (
  key text primary key,
  value jsonb not null,
  updated_by uuid references account (id) on delete set null,
  -- Kept as text too: who flipped a switch must outlive the account.
  updated_by_email text,
  updated_at timestamptz not null
);
