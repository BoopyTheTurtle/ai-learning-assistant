-- When one student should next review one item, as the FSRS scheduler left
-- it after their last graded answer. One row per student and item, rewritten
-- at each answer. Nothing of the scheduler library's own shapes is stored:
-- its card is rebuilt from these columns.
create table review_schedule (
  account_id uuid not null references account (id) on delete cascade,
  item_id uuid not null references content_item (id) on delete cascade,
  -- In days: how long the memory lasts.
  stability double precision not null check (stability > 0),
  -- From 1, easiest, to 10.
  difficulty double precision not null check (difficulty between 1 and 10),
  -- The next review as the scheduler proposed it. The date the student is
  -- held to is worked out when it is read, from the exam date and the review
  -- settings of the moment: never compare this column to the clock.
  due_at timestamptz not null,
  last_review_at timestamptz not null,
  reps int not null check (reps >= 1),
  -- How many times a known item was forgotten.
  lapses int not null check (lapses >= 0),
  -- The rating of the last review: a wrong answer comes back the next day.
  last_rating text not null check (last_rating in ('again', 'hard', 'good', 'easy')),
  primary key (account_id, item_id)
);
