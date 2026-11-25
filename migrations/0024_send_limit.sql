-- Limits on the emails the app sends: sign-in links and the emails to a
-- parent. One row per key and window, counted by one conditional upsert.
-- The key is a hash: no address is stored here. The retention job removes
-- the rows of windows that began more than 2 days ago.
create table send_limit (
  key text not null,
  window_start timestamptz not null,
  count int not null,
  primary key (key, window_start)
);

create index send_limit_window on send_limit (window_start);

-- How many emails have gone to a parent for this account while the parent
-- has not answered: capped in all, whatever the day.
alter table account
  add column parent_emails_sent int not null default 0
    check (parent_emails_sent >= 0);
