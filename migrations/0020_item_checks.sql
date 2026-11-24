-- What the automated draft checks found on one version of an item. Written
-- when the version is created and each time a reviewer runs the checks again.
-- A version with no row has not been checked.
create table item_check (
  item_version_id uuid primary key
    references content_item_version (id) on delete cascade,
  -- `failed` holds the version: it cannot be approved.
  maths_outcome text not null check (maths_outcome in (
    'passed', 'failed', 'not-checked', 'not-applicable'
  )),
  maths_findings jsonb not null,
  -- The terms outside the chapter's official wording: a flag, never a block.
  terms jsonb not null,
  checked_at timestamptz not null
);

-- Two versions of different items of one chapter that ask the same thing.
-- One row per pair, the smaller id first. Nothing is deleted on a match: the
-- reviewer decides. A pair counts only while both versions are the latest of
-- their items and neither is rejected.
create table item_duplicate (
  version_id uuid not null references content_item_version (id) on delete cascade,
  other_version_id uuid not null
    references content_item_version (id) on delete cascade,
  kind text not null check (kind in ('duplicate', 'near-duplicate')),
  similarity double precision not null check (similarity >= 0 and similarity <= 1),
  primary key (version_id, other_version_id),
  check (version_id < other_version_id)
);

create index item_duplicate_other on item_duplicate (other_version_id);
