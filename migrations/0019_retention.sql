-- Retention: what the scheduled job needs to find idle accounts, and old
-- tutor messages.

alter table account
  -- The last time the account signed in or used a session. Written at each
  -- sign-in, and at most once an hour while a session is in use.
  add column last_active_at timestamptz,
  -- When the warning that precedes deletion for inactivity was sent. Cleared
  -- by any activity: an account that comes back is no longer idle, and a
  -- later idle year gets a new warning.
  add column inactivity_warned_at timestamptz;

-- Accounts that exist: the latest of their creation, their last sign-in
-- (a session ends 30 days after it), and their last graded answer.
update account set last_active_at = greatest(
  account.created_at,
  (
    select max(session.expires_at) - interval '30 days' from session
    where session.account_id = account.id
  ),
  (
    select max(event.created_at) from learning_event event
    where event.account_id = account.id
  )
);

alter table account alter column last_active_at set not null;

create index account_last_active on account (last_active_at);

-- The 90-day purge of tutor conversations goes by the date of each message.
create index tutor_message_created on tutor_message (created_at);

-- A student's flags on items now go with the account: the reason is text
-- the student wrote. `item_flag.account_id` keeps `on delete set null`, as
-- migration 0012 declared it, but account deletion removes the rows first.
