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
  -- On a reply: it is the fixed text given to a student in distress, not a
  -- lesson reply.
  add column safety boolean not null default false,
  -- The version of the approved wording it is, word for word. Null when no
  -- wording was approved yet and the reply was the helplines alone.
  add column distress_wording_version int references distress_wording (version),
  add constraint tutor_message_distress_roles check (
    (not distress or role = 'student')
    and (not safety or role = 'tutor')
    and (distress_wording_version is null or safety)
  ),
  -- A reply names a notion, is marked hors programme, or is the safety text.
  drop constraint tutor_message_grounded,
  add constraint tutor_message_grounded check (
    role = 'student'
    or node_id is not null
    or hors_programme
    or safety
  );

create index tutor_message_distress on tutor_message (created_at) where distress;
