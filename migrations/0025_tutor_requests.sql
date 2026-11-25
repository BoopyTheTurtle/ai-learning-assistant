-- Every request that reaches the model, counted per student and day, and
-- never given back: a message whose count is released (a distress verdict,
-- no attempt and so no help, a failure, a request cut short) still made
-- billed calls. Capped at three times the day's messages.
alter table tutor_usage
  add column requests int not null default 0 check (requests >= 0),
  -- Set while a request of the student's is being answered, to the instant
  -- the hold lapses on its own: a second request meanwhile is refused, and
  -- a server that stopped mid-request holds nobody for more than a minute.
  add column busy_until timestamptz;

-- Rows written before this migration counted every request as a message.
update tutor_usage set requests = messages;
