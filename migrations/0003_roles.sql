alter table account
  add column role text not null default 'student'
    check (role in ('student', 'reviewer', 'admin'));

-- One row per change, so every grant and revocation can be traced.
create table role_change (
  id bigint generated always as identity primary key,
  account_id uuid not null references account (id) on delete cascade,
  role text not null,
  -- 'admin' or 'configuration' (the first admin, seeded at deployment).
  source text not null check (source in ('admin', 'configuration')),
  -- The admin who made the change. Null for configuration, or once that
  -- admin's account is deleted.
  changed_by uuid references account (id) on delete set null,
  changed_at timestamptz not null
);
