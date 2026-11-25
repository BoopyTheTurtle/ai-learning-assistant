# Intended purpose of École Online

Status: draft of 25 November 2026, awaiting the lawyer's review (issue 40).

This statement fixes what École Online is for. Under the AI Act, the intended purpose is
what the provider states in its instructions, promotion, and documentation (Article 3(12)),
so every page, notice, and message about École Online uses these words or says nothing
that contradicts them. The draft Commission guidelines warn that a disclaimer cannot save a
presentation that promotes another use (`docs/research/ai-act-recheck.md`, section 3).

## What École Online is

École Online is a free revision tool for lycée students preparing the Terminale générale
bac. A student chooses to use it, on their own, outside school. It shows the official
programme, schedules review questions, offers guided exercises, and runs a weekly
checkpoint whose result only the student sees. Its AI tutor explains notions and gives hints
that reveal a little more each time. It shows a worked solution after an attempt, or when
the student asks for it a second time, and records which it was.

Everything it measures serves the student's own revision. The mastery estimate, the review
schedule, and the checkpoint tell the student what to revise next; they decide nothing
else.

## What École Online is not for

- **Grading.** No score, mastery level, or checkpoint result counts towards a mark, a
  bulletin, a conseil de classe, or a Parcoursup file.
- **Credentials.** Using it leads to no certificate, diploma, or recognised credential.
- **Admission or placement.** It admits no one to a school, a course, or a level, and it
  advises on no choice of spécialité or option.
- **Exam monitoring.** The checkpoint switches help off and detects nothing a student does:
  no tab-switch, paste, camera, or typing-rhythm detection.
- **School assignment.** No school or teacher requires a student to use it. If a lycée
  helps recruit students, joining stays voluntary, and no result reaches the school.
- **Emotion inference.** No feature infers emotion or stress from typing, camera, or
  voice. The distress check reads only the text of a message, for the student's safety.

## Who uses it

Terminale students use it, most of them minors, signing up themselves; a parent consents
for any student under 15. Before the alpha, invited adult testers try it. Reviewing teachers check the content before any student sees it, and admins of the
association run it. Teachers see no student's results.

## Where these words go

The same description appears, in French and in plain words for teenagers, at sign-up,
on the home page, and on `/confidentialite` (`src/app/purpose.tsx`), and for parents in
`parentNotice`. Any message to schools or families must use it too. A change to this statement reopens the classification memo
(`classification-memo.md`).
