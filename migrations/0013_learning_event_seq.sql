-- The order in which rows were written. Two rows can carry the same instant;
-- their ids are random, so "the first answer of the day" and every listing
-- break the tie on a sequence number: order by (created_at, seq). Rows that
-- exist already are numbered in the order they were read in until now, by
-- (instant, id), so that nothing already shown changes.

-- Learning events.
alter table learning_event add column seq bigint;
update learning_event event set seq = numbered.seq
from (
  select id, row_number() over (order by created_at, id) as seq
  from learning_event
) numbered
where numbered.id = event.id;
alter table learning_event alter column seq set not null;
alter table learning_event alter column seq add generated always as identity;
select setval(
  pg_get_serial_sequence('learning_event', 'seq'),
  (select coalesce(max(seq), 0) + 1 from learning_event),
  false
);
create unique index learning_event_seq on learning_event (seq);

-- Flags: their texts are listed in the order they were sent.
alter table item_flag add column seq bigint;
update item_flag flag set seq = numbered.seq
from (
  select id, row_number() over (order by created_at, id) as seq
  from item_flag
) numbered
where numbered.id = flag.id;
alter table item_flag alter column seq set not null;
alter table item_flag alter column seq add generated always as identity;
select setval(
  pg_get_serial_sequence('item_flag', 'seq'),
  (select coalesce(max(seq), 0) + 1 from item_flag),
  false
);
create unique index item_flag_seq on item_flag (seq);

-- The last flag of the item when a reviewer put it back in circulation: the
-- flags up to it no longer count, even one sent at that very instant. Until
-- now a flag sent at the instant of the reinstatement counted.
alter table content_item add column reinstated_flag_seq bigint;
update content_item item set reinstated_flag_seq = coalesce((
  select max(flag.seq) from item_flag flag
  where flag.item_id = item.id and flag.created_at < item.reinstated_at
), 0)
where item.reinstated_at is not null;
alter table content_item add constraint content_item_reinstated_mark
  check ((reinstated_at is null) = (reinstated_flag_seq is null));

-- Today sessions: listed newest first, in the order they were started.
alter table study_session add column seq bigint;
update study_session session set seq = numbered.seq
from (
  select id, row_number() over (order by started_at, id desc) as seq
  from study_session
) numbered
where numbered.id = session.id;
alter table study_session alter column seq set not null;
alter table study_session alter column seq add generated always as identity;
select setval(
  pg_get_serial_sequence('study_session', 'seq'),
  (select coalesce(max(seq), 0) + 1 from study_session),
  false
);
create unique index study_session_seq on study_session (seq);

-- Which learning events belong to a session, where an instant alone cannot
-- tell: the student's last event when the session started (0 when none),
-- and their last event when it was ended or abandoned. An answer written at
-- the instant of the start counts when its seq is greater than the first
-- mark; one written at the instant of the close, when its seq is at most
-- the second. Until now an answer at the instant of the start never
-- counted, and one at the instant of the close always did.
alter table study_session
  add column events_before bigint,
  add column events_until bigint;
update study_session session set
  events_before = coalesce((
    select max(event.seq) from learning_event event
    where event.account_id = session.account_id
      and event.created_at <= session.started_at
  ), 0),
  events_until = case
    when session.ended_at is null and session.abandoned_at is null then null
    else coalesce((
      select max(event.seq) from learning_event event
      where event.account_id = session.account_id
        and event.created_at <= coalesce(session.ended_at, session.abandoned_at)
    ), 0)
  end;
alter table study_session
  alter column events_before set not null,
  add constraint study_session_close_mark check (
    (events_until is null) = (ended_at is null and abandoned_at is null)
  );
