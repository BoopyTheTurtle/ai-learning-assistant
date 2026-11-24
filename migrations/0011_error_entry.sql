-- The student's error log: one typed entry per incorrect graded answer,
-- written with its learning event. The type is proposed by the app and may
-- be changed by the student.
create table error_entry (
  event_id uuid primary key references learning_event (id) on delete cascade,
  account_id uuid not null references account (id) on delete cascade,
  type text not null check (type in (
    'concept', 'method-choice', 'procedure', 'calculation',
    'misread-question', 'written-expression', 'time'
  )),
  -- True once the student has picked the type themselves.
  chosen boolean not null default false,
  created_at timestamptz not null
);

create index error_entry_account on error_entry (account_id, created_at);
