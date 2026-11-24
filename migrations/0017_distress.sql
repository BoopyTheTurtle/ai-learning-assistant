-- The fixed wording the tutor answers with when a student's message shows
-- signs of distress. Reviewed content: every edit is a new version, pending
-- until a reviewer approves it, and the approval records who and when. The
-- wording students receive is the newest approved version; while there is
-- none, the tutor answers no one.
--
-- The first draft is not seeded here: the server writes it as version 1,
-- pending, the first time the wording is read (see src/server/distress.ts).
create table distress_wording (
  version int primary key check (version >= 1),
  content text not null,
  -- `superseded`: still pending when a newer version was written.
  status text not null check (status in ('pending', 'approved', 'superseded')),
  -- The author's address; 'seed' for the draft the server writes.
  created_by_email text not null,
  created_at timestamptz not null,
  reviewed_by_email text,
  reviewed_at timestamptz,
  -- No version is live without a reviewer's name and date on it.
  check ((status = 'approved') = (reviewed_at is not null)),
  check ((reviewed_at is null) = (reviewed_by_email is null))
);

-- One pending version at a time.
create unique index distress_wording_one_pending on distress_wording (status)
  where status = 'pending';

alter table tutor_message
  -- On a student's message: the distress check flagged it. A flag and
  -- nothing more: no score, no counter, nothing kept outside the
  -- conversation, and gone with it.
  add column distress boolean not null default false,
  -- On a reply: the version of the fixed wording it is, word for word.
  add column distress_wording_version int references distress_wording (version),
  add constraint tutor_message_distress_roles check (
    (not distress or role = 'student')
    and (distress_wording_version is null or role = 'tutor')
  ),
  -- A reply names a notion, is marked hors programme, or is the fixed wording.
  drop constraint tutor_message_grounded,
  add constraint tutor_message_grounded check (
    role = 'student'
    or node_id is not null
    or hors_programme
    or distress_wording_version is not null
  );

create index tutor_message_distress on tutor_message (created_at) where distress;
