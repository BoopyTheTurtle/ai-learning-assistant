-- One Today session of one student: the plan composed when it started, and
-- how it ended. The plan never changes afterwards. Which steps are done is
-- not stored: it is read from the learning events written since the start.
create table study_session (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id) on delete cascade,
  started_at timestamptz not null,
  -- { "version": 1, "noPriorAnswers": bool, "steps": [{ "phase", "itemId",
  -- "seconds" }] }: the ordered steps, where phase is recall, review, new,
  -- or mixed, and seconds is the estimated time. noPriorAnswers is true
  -- when the student had answered nothing that could open the session. The
  -- shape is checked each time a plan is read.
  plan jsonb not null,
  -- Ended by the student: with the reflection, or early without one.
  ended_at timestamptz,
  reflection_hardest text,
  reflection_next text,
  reflected_at timestamptz,
  -- Left open until a later day: closed when the next session starts.
  abandoned_at timestamptz,
  check ((reflection_hardest is null) = (reflected_at is null)),
  check (reflected_at is null or ended_at is not null),
  check (ended_at is null or abandoned_at is null)
);

create index study_session_account on study_session (account_id, started_at);

-- At most one open session per student: of two starts sent at once, one wins.
create unique index study_session_one_open on study_session (account_id)
  where ended_at is null and abandoned_at is null;
