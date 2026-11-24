-- The dyslexia-friendly display: a preference of the account, so that it
-- follows the student from one device to the next. The server applies it
-- when it renders a page.
alter table account
  add column dyslexia_display boolean not null default false;
