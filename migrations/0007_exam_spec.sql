-- The rules of one subject's written exam at one bac session: what the
-- countdown and the weighting of the map read. Kept as data, uploaded by an
-- admin, because coefficients and dates change from one session to the next.
create table exam_spec (
  id uuid primary key default gen_random_uuid(),
  session_year int not null check (session_year between 2000 and 2100),
  -- The same subject keys as programme_version.subject.
  subject text not null,
  coefficient numeric(5, 2) not null check (coefficient > 0),
  -- Null until the date is published.
  written_exam_date date,
  duration_minutes int not null check (duration_minutes > 0),
  format text not null,
  calculator_rule text not null,
  notes text not null default '',
  unique (session_year, subject)
);

-- The nodes the exam may bear on. No row for a spec means that the whole
-- programme is examinable.
create table exam_spec_node (
  exam_spec_id uuid not null references exam_spec (id) on delete cascade,
  node_id uuid not null references node (id) on delete cascade,
  primary key (exam_spec_id, node_id)
);
