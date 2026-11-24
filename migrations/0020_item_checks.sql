-- What the automated draft checks found on one version of an item. The row
-- is written `pending` in the transaction that creates the version, then
-- filled by the checks, and again each time a reviewer runs them. A version
-- that is `pending`, or has no row, cannot be approved.
create table item_check (
  item_version_id uuid primary key
    references content_item_version (id) on delete cascade,
  -- `failed` holds the version: it cannot be approved. A verdict once given
  -- stands: an outage on a later run never replaces `passed` or `failed`.
  maths_outcome text not null check (maths_outcome in (
    'pending', 'passed', 'failed', 'not-checked', 'not-applicable'
  )),
  maths_findings jsonb not null,
  -- The terms outside the chapter's official wording: a flag, never a block.
  terms jsonb not null,
  -- Null while the checks have not finished.
  checked_at timestamptz,
  check (maths_outcome = 'pending' or checked_at is not null)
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
