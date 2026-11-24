-- A student's report that an item is wrong or unclear, on the exact version
-- they were served. One per student and version. Three on the version being
-- served pull the item from circulation.
create table item_flag (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references content_item (id) on delete cascade,
  item_version_id uuid not null references content_item_version (id) on delete cascade,
  account_id uuid not null references account (id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 500),
  created_at timestamptz not null,
  unique (account_id, item_version_id)
);

create index item_flag_version on item_flag (item_version_id);
create index item_flag_item on item_flag (item_id);
