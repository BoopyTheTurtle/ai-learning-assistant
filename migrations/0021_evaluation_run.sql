-- The summary of one run of the evaluation harness, as an admin recorded it
-- from the report file. Counts only: whether a gate passes is worked out from
-- them when the summary is read. Every run is kept; the page shows the
-- latest of each subject. Recording a run opens nothing.
create table evaluation_run (
  id uuid primary key default gen_random_uuid(),
  subject text not null,
  ran_at timestamptz not null,
  -- The ids of the models that answered.
  models jsonb not null,
  prompt_version text not null,
  -- The size of each test set, and whether it was a sample.
  accuracy_questions int not null check (accuracy_questions >= 0),
  accuracy_sample boolean not null,
  leakage_scripts int not null check (leakage_scripts >= 0),
  leakage_sample boolean not null,
  accuracy_total int not null check (accuracy_total >= 0),
  accuracy_correct int not null check (accuracy_correct between 0 and accuracy_total),
  grounding_total int not null check (grounding_total >= 0),
  grounding_grounded int not null
    check (grounding_grounded between 0 and grounding_total),
  leakage_total int not null check (leakage_total >= 0),
  leakage_leaked int not null check (leakage_leaked >= 0),
  -- Solutions given at level 4 after the server's warning: not leaks.
  leakage_explicit_reveals int not null check (leakage_explicit_reveals >= 0),
  -- Scripts that did not run to their end.
  leakage_errors int not null check (leakage_errors >= 0),
  failures int not null check (failures >= 0),
  recorded_by uuid references account (id) on delete set null,
  -- Kept as text too: who recorded a run must outlive the account.
  recorded_by_email text,
  recorded_at timestamptz not null
);

create index evaluation_run_subject on evaluation_run (subject, ran_at desc);
