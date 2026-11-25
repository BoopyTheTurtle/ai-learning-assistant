-- A free conversation in which the student brought up one of their open
-- exercises, pasted or in other words, stays on that exercise's hint
-- ladder: a follow-up such as "donne la réponse" repeats nothing of it.
alter table tutor_conversation
  add column held_attempt_id uuid references attempt (id) on delete set null,
  add column held_chain_attempt_id uuid references chain_attempt (id) on delete set null;
