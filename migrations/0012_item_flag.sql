-- A student's report that an item is wrong or unclear, on the exact version
-- they were served. One per student and version. Three on the version being
-- served pull the item from circulation.
create table item_flag (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references content_item (id) on delete cascade,
  item_version_id uuid not null references content_item_version (id) on delete cascade,
  -- Null once the student's account is deleted: the reason stays, so that
  -- why an item was pulled is not lost with the account.
  account_id uuid references account (id) on delete set null,
  reason text not null check (char_length(reason) between 3 and 500),
  created_at timestamptz not null,
  -- One flag per live account and version; rows without an account are
  -- distinct from one another.
  unique (account_id, item_version_id)
);

create index item_flag_version on item_flag (item_version_id);
create index item_flag_item on item_flag (item_id);
create index item_flag_account_day on item_flag (account_id, created_at);

-- When a reviewer last put the item back in circulation as it was. Flags
-- sent before that no longer count towards pulling it.
alter table content_item add column reinstated_at timestamptz;
