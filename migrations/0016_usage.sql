-- Usage caps and the spend ceiling.

-- How many tutor messages a student has sent on one day, Paris time. A
-- counter and nothing else: the cap is enforced by one conditional update,
-- so that two messages sent at once cannot both be the thirtieth.
create table tutor_usage (
  account_id uuid not null references account (id) on delete cascade,
  -- The calendar day in Paris.
  day date not null,
  messages int not null check (messages >= 0),
  primary key (account_id, day)
);

-- An account created while the month's AI spend is at 80% of the ceiling or
-- more waits on a list until an admin admits it.
alter table account
  add column waitlisted_at timestamptz,
  add column admitted_at timestamptz,
  -- Kept as text: who admitted a student must outlive the admin's account.
  add column admitted_by_email text,
  add constraint account_admitted_from_waitlist
    check (admitted_at is null or waitlisted_at is not null),
  add constraint account_admission_recorded
    check ((admitted_at is null) = (admitted_by_email is null));
