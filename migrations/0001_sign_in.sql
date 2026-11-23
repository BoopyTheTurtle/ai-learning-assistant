create table account (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  created_at timestamptz not null
);

-- Tokens are stored hashed, so a database leak yields no usable link or session.
create table sign_in_link (
  token_hash text primary key,
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table session (
  token_hash text primary key,
  account_id uuid not null references account (id) on delete cascade,
  expires_at timestamptz not null
);
