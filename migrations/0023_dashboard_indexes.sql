-- The dashboard reads eight weeks of each of these tables by date, across
-- every account. The existing indexes all start with the account.
create index attempt_started on attempt (started_at);
create index attempt_revealed on attempt (solution_revealed_at)
  where solution_revealed_at is not null;
create index chain_attempt_started on chain_attempt (started_at);
create index chain_attempt_revealed on chain_attempt (solution_revealed_at)
  where solution_revealed_at is not null;
create index learning_event_created on learning_event (created_at);
create index study_session_started on study_session (started_at);
create index item_flag_created on item_flag (created_at);
create index checkpoint_week on checkpoint (week);
