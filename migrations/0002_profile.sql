-- The profile holds the minimum: no real name, school, photo, or location.
alter table account
  add column display_name text,
  add column birth_year int,
  add column birth_month int,
  add column session_year int,
  add column specialities text[],
  add column options text[],
  add column consented_at timestamptz,
  -- Set only for a student under 15 at sign-up; the account stays locked
  -- until parent_confirmed_at is set.
  add column parent_email text,
  add column parent_confirmed_at timestamptz;

create table parental_consent_link (
  token_hash text primary key,
  account_id uuid not null references account (id) on delete cascade,
  created_at timestamptz not null
);
