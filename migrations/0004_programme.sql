-- One row per official programme text. A version is a draft until a reviewer
-- signs it off; whether it is then scheduled, in force, or retired follows
-- from its school years and the date.
create table programme_version (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  subject text not null,
  track text not null,
  level text not null,
  title text not null,
  bo_reference text not null,
  nor text not null,
  source_url text not null,
  -- School years are named by the calendar year they start in.
  first_school_year int not null,
  last_school_year int,
  loaded_by uuid references account (id) on delete set null,
  loaded_at timestamptz not null,
  signed_off_by uuid references account (id) on delete set null,
  -- Kept as text too: the reviewer's sign-off must outlive the account.
  signed_off_by_email text,
  signed_off_at timestamptz,
  check (last_school_year is null or last_school_year >= first_school_year)
);

-- The programme tree. Wording is the official text, stored verbatim.
create table node (
  id uuid primary key default gen_random_uuid(),
  programme_version_id uuid not null
    references programme_version (id) on delete cascade,
  parent_id uuid references node (id) on delete cascade,
  type text not null check (type in (
    'theme', 'chapter', 'introduction', 'notion', 'expected-skill',
    'demonstration', 'algorithm-example', 'extension', 'repere', 'author'
  )),
  code text not null,
  wording text not null,
  position int not null,
  -- Page of the source document where the text starts.
  page int,
  -- True when part of the wording, a formula, was transcribed by eye.
  transcribed boolean not null default false,
  unique (programme_version_id, code)
);

create index node_parent on node (parent_id);

-- What must be solid before a node is studied.
create table prerequisite (
  node_id uuid not null references node (id) on delete cascade,
  requires_node_id uuid not null references node (id) on delete cascade,
  primary key (node_id, requires_node_id),
  check (node_id <> requires_node_id)
);
