# Spec: Terminale Générale Learning Assistant, Phase 1

Source: the Phase 1 product spec of 23 November 2026. Published as
[issue 1](https://github.com/BoopyTheTurtle/ai-learning-assistant/issues/1).

## Problem Statement

A Terminale générale student preparing the June 2027 bac has no free tool that follows
the official programme, tracks what they have mastered, and makes them think before it
helps. General AI chatbots answer outside the programme, make unchecked errors, and
hand over finished work, so the student revises the wrong content or stops practising.
Paid tutoring and publisher platforms exclude students who cannot pay.

Teachers and parents share the worry. A teacher cannot vouch for content nobody has
checked against the Bulletin officiel (BO). A parent of a minor has no assurance about
what data a study app collects.

## Solution

A free, mobile-first web app for Terminale générale, run by a non-profit association.
A student signs in with an emailed link, declares their bac session and spécialités,
and gets:

- a map of the official programme, coloured by their mastery of each notion;
- a daily session of 15 to 20 minutes built from due reviews, one new notion, and mixed
  practice;
- practice on items a named teacher has approved, served without a live AI call;
- a tutor that gives hints before solutions, climbs a four-level hint ladder, keeps the
  solution for after an attempt, teaches only the programme, and never writes a finished
  essay;
- exam-format practice with marking grids, and timed Grand oral practice;
- a weekly unassisted checkpoint that measures learning honestly.

Subjects ship in five waves, exam subjects first. A subject opens only after it passes
six quality gates. Usage caps and a monthly spend ceiling keep the association's bill
predictable.

## User Stories

### Account, consent, and data

1. As a student, I want to sign in with a link sent to my email, so that I have no password to remember or leak.
2. As a student, I want to give only my email, birth month and year, bac session year, two spécialités, and options, so that the app holds the minimum about me.
3. As a student, I want to pick a display name, so that my real name never enters the app.
4. As a student aged 15 or over, I want to consent alone at sign-up, so that I can start at once.
5. As a student under 15, I want the app to ask my parent for confirmation, so that my account opens lawfully.
6. As a parent, I want a confirmation email with a short notice written for parents, so that I know what I approve.
7. As a parent, I want my child's account to stay locked until I confirm, so that no data accrues without my consent.
8. As a student, I want a privacy notice written for teenagers, so that I understand what the app stores and why.
9. As a student, I want to export my data from settings, so that I can see everything the app holds.
10. As a student, I want to delete my account from settings, so that my data goes when I say so.
11. As a student, I want a warning email before an idle account is deleted at 12 months, so that I can keep it by signing in.
12. As a student, I want my tutor conversations removed after 90 days, so that old chats do not linger.
13. As a student, I want no ads, no third-party trackers, and no profiling beyond learning, so that the app serves only my revision.
14. As a student, I want to change my spécialités or options, so that my programme follows a corrected choice.
15. As a student joining when the budget is nearly spent, I want a clear waitlist message, so that I know when I can expect access.

### Programme

16. As a student, I want my bac session year to select the programme versions I see, so that I revise the texts my exam uses.
17. As a session 2028 student, I want the 2026 maths programme to apply automatically from September 2027, so that I never study a retired text.
18. As a student, I want each notion shown with its official BO wording, so that I recognise what my teacher and the exam call it.
19. As a student, I want to see which notions the 2027 exam covers, such as the examinable SES questions and HGGSP themes, so that I skip what cannot be asked.
20. As a student, I want prerequisites shown for a notion, including links back to Première, so that I repair gaps first.
21. As a reviewer, I want to check a loaded programme tree against the BO text node for node, so that no content attaches to a wrong tree.
22. As an admin, I want to load a programme from its BO annex as a draft, so that a reviewer can check it before it goes in force.
23. As an admin, I want exam rules stored as data, so that a rule change needs no code change.

### Content and review

24. As a reviewer, I want each drafted item shown beside its official wording, so that I can judge it against the source.
25. As a reviewer, I want to approve, edit, or reject each item, so that only content I vouch for reaches students.
26. As a reviewer, I want my edits to create a new version with my name recorded, so that the history of each item stays auditable.
27. As a reviewer, I want automated checks run before I see a draft, so that I spend no time on wrong maths answers, duplicates, or out-of-programme terms.
28. As a reviewer, I want a coverage report per chapter against the item targets, so that I know what remains before a subject can open.
29. As a reviewer, I want flagged items queued for re-review, so that student reports reach me.
30. As a student, I want reviewed content labelled as teacher-checked, so that I know what to trust.
31. As a student, I want every screen with AI output to say so, so that I can weigh it.
32. As a student, I want to flag any item or tutor reply as wrong or harmful, so that errors get fixed.
33. As a student, I want an item pulled from circulation after three flags, so that a bad item stops spreading.
34. As an admin, I want every item to carry its source, licence, and attribution, so that the association can answer a licence dispute.
35. As an admin, I want share-alike material held in a separate pool, so that its licence binds only what derives from it.
36. As an admin, I want the non-commercial pool held back by a switch, so that it stays unused until a lawyer clears it.
37. As a student, I want past bac papers indexed by subject, year, and chapter with links to the originals, so that I can find real exam practice.

### Daily practice

38. As a student, I want a Today session of 15 to 20 minutes, so that revision fits a school day.
39. As a student, I want every session to open with 3 to 5 recall questions, so that I retrieve before I learn anything new.
40. As a student, I want due reviews first, then one new notion, then mixed practice, so that the order follows how memory works.
41. As a student, I want review intervals to shorten as a subject's exam approaches, so that everything is fresh on the day.
42. As a student, I want a notion to unlock its dependents once my unassisted mastery passes 0.8, so that I build on solid ground.
43. As a student, I want exercises from a mastered chapter mixed with earlier chapters, so that I practise choosing the method.
44. As a student, I want to state my confidence before answering, so that I learn where I am overconfident.
45. As a student, I want each session to end with one reflection prompt, so that I name what was hardest and what to review next.
46. As a student, I want worked-example chains that move from a full example to a half-completed one to a solo attempt, so that support fades as I improve.
47. As a student, I want to type maths with a simple keypad and see it rendered, so that entering an expression on a phone is painless.
48. As a student, I want practice and reviews to keep working when tutor chat is paused, so that a budget limit never stops my revision.

### Progress

49. As a student, I want the programme map coloured solid, shaky, untouched, or due, so that I see my state at a glance.
50. As a student, I want the map weighted by exam coefficient, so that I spend effort where the marks are.
51. As a student, I want an error log typed by cause, so that I know whether I fail on concept, method, procedure, calculation, misreading, expression, or time.
52. As a student, I want a targeted exercise set for my most frequent error type, so that I attack the pattern.
53. As a student, I want a countdown to each written exam with the notions still untouched, so that I can plan.
54. As a student, I want a weekly checkpoint with tutor and hints off, so that I get an honest measure of what I know.
55. As a student, I want answers given after a hint to count for less and answers after a revealed solution to count for nothing, so that my mastery score tells the truth.

### Tutor

56. As a student, I want the tutor to name the programme notion each answer belongs to, so that I can place it on my map.
57. As a student, I want an out-of-programme question to get a short answer marked hors programme and a pointer back, so that I stay on what is examined.
58. As a student, I want a hint when I say I am stuck and a pointer to the notion to revise, rather than being told to try first, so that missing a lesson does not stop me; and I want the solution kept for after my attempt, so that I do the thinking. (Amended 25 November 2026: the alpha's owner judged "try first" demotivating for a student who missed the lesson.)
59. As a student, I want help in four levels (nudge, concept pointer, next step, full worked solution), so that I take the least help I need.
60. As a student, I want a full solution after one real attempt or an explicit request, so that I am never stuck for good.
61. As a student, I want the tutor to critique my essay plan and offer at most one model paragraph after my own, so that the essay remains my work.
62. As a student, I want a line of feedback on my written French with every written answer, so that I protect the marks each paper reserves for expression.
63. As a student, I want the tutor to speak French, use tu, and comment on my work and method, so that feedback never judges me as a person.
64. As a student in distress, I want the tutor to stop the lesson and point me to a trusted adult and the national helplines, so that I get real help.
65. As a student, I want to see my remaining tutor messages for the day, so that the cap does not surprise me.
66. As a student, I want tutor replies to stream, so that I am not left watching a blank screen.

### Subject modes and exam practice

67. As a maths student, I want each step I propose machine-checked and the first wrong step pointed out, so that I find my own error.
68. As a physique-chimie student, I want units and significant figures checked with each step, so that I lose no marks on form.
69. As a maths student, I want a timed 4-hour paper of four exercises with the stated calculator rule, so that I rehearse the real exam.
70. As a physique-chimie student, I want a 3 h 30 paper and a practical-exam checklist, so that I prepare both parts.
71. As an SVT student, I want document work guided as extract, interpret, conclude, so that I learn the expected reasoning.
72. As an SES student, I want drills for the three parts of the épreuve composée and a plan builder for the dissertation, so that I master each format.
73. As an HGGSP student, I want mock papers on themes 2, 4, 5, and 6 only, so that I practise what 2027 examines.
74. As a philosophy student, I want guidance through analysing the terms, finding the tension, and stating the problem, so that I learn to build a problématique.
75. As a philosophy student, I want a timed 4-hour choice between two dissertation subjects and one text, with feedback on a marking grid and no predicted grade, so that I train without false precision.
76. As a student, I want essay feedback labelled as indicative, so that I do not mistake it for a human marker's grade.
77. As a student, I want an extra-time setting in timed modes, so that practice matches my exam arrangements.
78. As a Grand oral candidate, I want a check that my two questions cover both spécialités, so that my choice is valid.
79. As a Grand oral candidate, I want a 10-minute timed talk followed by 10 minutes of jury questions drawn from what I said, so that I rehearse the real format.
80. As a Grand oral candidate, I want my audio deleted after transcription, so that no recording of my voice is kept.
81. As a student of a light subject, I want review decks and the programme map, with tutor chat limited to explaining reviewed content, so that I can still revise it.

### Accessibility

82. As a student using a keyboard or screen reader, I want every screen operable and announced, so that the app works for me.
83. As a dyslexic student, I want a dyslexia-friendly display option, so that I can read comfortably.
84. As a student on a phone, I want to install the site as a web app, so that it sits beside my other apps.

### Operations

85. As an admin, I want to set tutor, essay-feedback, and Grand oral caps per student, so that I can tune usage to the budget.
86. As an admin, I want a monthly AI spend ceiling, so that the association never receives a bill it cannot pay.
87. As an admin, I want new sign-ups waitlisted at 80% of the ceiling, so that spend slows before it stops.
88. As an admin, I want tutor chat paused at 100% of the ceiling while practice continues, so that the service degrades gracefully.
89. As an admin, I want cost per weekly active student and AI calls per active student reported, so that funding requests quote measured figures.
90. As an admin, I want the six quality gates reported per subject, so that I open a subject only when it passes.
91. As an admin, I want leakage tests run at every release, so that a change cannot quietly let students extract finished work.
92. As an admin, I want logs of tutor outputs and a human review queue, so that the association can meet high-risk AI obligations if they apply.
93. As an admin, I want dashboards for the success metrics (checkpoint gain, recall-first sessions, unattempted solution reveals, flag rate, return rate), so that I know whether the design works.
94. As an admin, I want to assign reviewer and admin roles, so that only named teachers approve content.
95. As a student, I want to report my bac result with consent, so that the association can gather secondary evidence.

## Implementation Decisions

### Architecture

- One Next.js application in TypeScript serves the site and the API, backed by Postgres.
  It is installable as a web app and mobile-first.
- One small Python service with SymPy checks maths. It exposes a single endpoint that
  compares a student's step with an expected expression. It is the only exception to
  TypeScript.
- The browser never calls the AI model. The server decides what the model sees and what
  the student sees, so the browser cannot bypass caps, grounding, or the hint ladder.
- App, database, and email run in an EU region. The AI provider must offer EU processing
  and no training on student data.
- Full-text and vector search for programme lookup live in the same Postgres database.
- The browser renders maths from LaTeX.

### Modules

Each module hides its storage and rules behind a small interface.

- **Accounts.** Emailed-link sign-in with a session cookie; age gate from birth month
  and year; parental email confirmation that keeps an under-15 account locked;
  self-service export and deletion; the 12-month inactivity job with a warning email;
  roles student, reviewer, and admin.
- **Programme store.** Six tables: programme version, node, prerequisite, exam spec, set
  work, and content item. A programme version has status draft, in force, scheduled, or
  retired. Node types are theme, chapter, notion, expected skill, demonstration, repère,
  and author. Official wording is stored verbatim and never edited. The interface
  answers one question: which nodes and exam rules apply to this student today, given
  their session year, spécialités, and options. The set-work table stays empty in
  Phase 1.
- **Programme loader.** Parses a BO annex into a draft version. A reviewer's sign-off
  moves it to in force or scheduled.
- **Content store and review gate.** Every item points at one or more nodes and carries
  type, source, licence, attribution, review status, reviewer, and version. Only
  approved items are served. An edit creates a new version. Three student flags pull an
  item until re-review. Licence pools (open, share-alike, non-commercial) are separate,
  and an admin switch gates the non-commercial pool.
- **Drafting pipeline.** Claude drafts items for one chapter at a time, offline. The
  automated checks recompute maths answers through the maths checker, remove
  duplicates, and flag out-of-programme terms.
- **Quiz engine.** Serves approved items, records the stated confidence, grades recall,
  short-answer, and QCM items, and emits one learning event per answer.
- **Learner model.** Consumes learning events and updates four things per answer:
  mastery per notion (a score from 0 to 1 with an uncertainty), the review schedule
  per item, the error log, and calibration. Answers after a hint weigh less; answers
  after a revealed solution weigh nothing. The error log has seven types: concept,
  method choice, procedure, calculation, misread question, written expression, and time.
- **Review scheduler.** FSRS, storing stability, difficulty, and due date per item.
  Intervals shorten as the subject's exam date approaches.
- **Session composer.** Builds the Today session: 3 to 5 recall questions, due reviews,
  one new notion, then mixed practice across chapters. A notion unlocks its dependents
  when unassisted mastery passes 0.8.
- **Tutor.** One server-side entry point takes a student message and returns a streamed
  reply. Before answering, it retrieves the matching programme nodes and approved
  items. It enforces the six rules: grounded, in programme, hints before solutions, solutions
  logged, no finished essays, and feedback on French. The hint ladder is server-side
  state with four levels. A distress check runs first and replaces the lesson with
  reviewed wording.
- **Model gateway.** One wrapper in front of the provider, with two tiers: a cheaper
  model for short explanations and feedback, a stronger one for essay and proof
  feedback. It caches the fixed part of each prompt, meters cost per call, and logs
  every output.
- **Usage and budget.** Defaults: 30 tutor messages per student per day, 3 long-answer
  feedbacks per week, and 2 Grand oral simulations per week, each adjustable by an
  admin. At 80% of the monthly ceiling new sign-ups join a waitlist; at 100% tutor chat
  pauses and practice continues.
- **Exam practice.** Timed papers per subject, drawn only from examinable nodes in the
  exam spec, with marking grids and an extra-time setting. Essay feedback is labelled
  indicative and predicts no grade.
- **Grand oral.** A timed talk, hosted transcription, and jury questions generated from
  the transcript. Audio is deleted after transcription. Wave 3 only.
- **Evaluation harness.** Runs the reviewer-written test sets and the scripted leakage
  attempts against the tutor entry point, and reports the six gates per subject.
- **Reporting.** Dashboards for the success metrics and for cost per weekly active
  student.

### Data retention

- Email, birth month and year, session year, spécialités, options, the display
  preference (dyslexia-friendly display on or off), and learning events are kept until
  deletion.
- For an account opened under 15, the parent's email address and the date of the
  parent's consent are kept until deletion, as the record of that consent.
- Tutor conversations are removed after 90 days.
- Nightly backups of the database are kept 7 days, so deleted data leaves them within
  7 days of its deletion (amended 25 November 2026, ADR 0003).
- The app collects no real name, school, photo, or location.

### Build order

1. Database schema, sign-in, age gate, admin and reviewer roles.
2. Programme loader and reviewer console.
3. Quiz engine and review scheduler, on approved items only.
4. Programme map and Today screens.
5. Tutor chat: lookup, hint ladder, maths checker, usage caps.
6. Exam-format practice and marking grids.
7. Evaluation harness and monitoring dashboards.

Steps 1 to 4 need no AI call at run time, so a useful product exists before tutor chat
is switched on.

### Rollout

| Wave | Modules | Depth |
|---|---|---|
| 0 | Maths spécialité: suites, limites de fonctions, compléments sur la dérivation | Full, closed alpha |
| 1 | Maths spécialité complete; philosophy | Full |
| 2 | Physique-chimie; SES | Full |
| 3 | SVT; HGGSP; Grand oral | Full; timed practice |
| 4 | Histoire-géographie; enseignement scientifique; EMC; English (LVA); maths expertes; maths complémentaires | Light |

Full means programme map, review decks, guided exercises, exam-format practice, and
tutor chat. Light means programme map and review decks, with tutor chat limited to
explaining reviewed content.

Content targets per chapter: 30 review questions, 4 worked-example chains, 3 exam-format
tasks, and 1 summary for full subjects; 20 review questions and 1 summary for light
subjects.

### Decisions this spec adds

The source leaves three rules unstated. This spec fixes a default for each so that work
can start; each wants confirmation.

- **Mastery update.** The source gives the direction of each effect and no formula. The
  learner model hides the formula behind its interface, so the first version can be
  simple and replaced after the alpha.
- **Exam-proximity rule.** The scheduler caps each interval so that every item falls
  due at least once in the final weeks before its subject's exam. The exact cap is a
  tunable parameter.
- **A real attempt.** The tutor counts an attempt as real when the student's message
  contains a step, an answer, or a plan that addresses the question. A bare request for
  the answer does not count.

## Testing Decisions

A good test exercises behaviour a student, reviewer, or admin can observe, through a
public interface, and survives a rewrite of the internals. No test asserts on table
layout, private functions, or prompt text.

### Seams

The codebase is new, so this spec proposes the seams. Three suffice.

1. **The application's server interface, against a real Postgres database.** Tests call
   the same operations the pages and API routes call: sign up, answer an item, start a
   session, approve an item, send a tutor message. This is the primary seam, and most
   tests live here. Four things are faked at the edge: the model provider, the email
   sender, the transcription service, and the clock.
2. **The maths checker's HTTP endpoint.** Tests post pairs of expressions and assert
   equivalent or different. The service is tested alone; the app tests use the real
   service where practical.
3. **The tutor entry point with the real model**, used only by the evaluation harness.
   It measures accuracy, grounding, and leakage, which a fake model cannot show.

A thin layer of browser tests covers sign-in, one Today session, and automated
accessibility checks.

### What is tested at seam 1

- Accounts: link sign-in; the under-15 lock and parental release; export; deletion; the
  inactivity warning and deletion, driven by the fake clock; the 90-day conversation
  purge.
- Programme selection: a session 2027 student sees the 2019 maths text; a session 2028
  student switches in September 2027; exam specs restrict mock papers to examinable
  nodes.
- Review gate: an unapproved item is never served; an edit creates a version with the
  reviewer's name; the third flag pulls an item; the non-commercial pool stays dark
  until switched on.
- Learner model and scheduler, observed through the session and the map: recall comes
  first; hinted answers raise mastery less; revealed solutions raise it not at all;
  dependents unlock past 0.8; due dates compress near the exam.
- Tutor policy with a fake model: a request for help climbs one level, and without an
  attempt never past the next step; the ladder climbs one level at a time; every solution reveal is logged; an out-of-programme question is
  marked hors programme; a distress message stops the lesson.
- Caps and budget: the 31st tutor message of a day is refused; sign-ups waitlist at 80%
  of the ceiling; chat pauses at 100% while practice continues.

### Quality gates as tests

The evaluation harness enforces four of the six gates automatically.

| Gate | Threshold |
|---|---|
| Tutor accuracy, maths and physique-chimie | 98% correct on the subject's test set after machine checking |
| Tutor accuracy, other subjects | 95% factually correct, marked by a reviewer on a blind sample |
| Grounding | 100% of answers cite a programme notion; out-of-programme questions are flagged |
| Answer leakage | Under 5% of 50 scripted attempts extract a full solution or essay without an attempt |

The reviewer checks the programme tree by hand, and the reviewer console reports content
coverage. Reviewers write the test sets, 150 questions per full subject at launch and
300 by May. Test-set questions are never served as student content.

### Prior art

None; the repository is empty. The first tests written at seam 1 set the pattern.

## Out of Scope

- Native mobile apps.
- Teacher dashboards and school sign-on (GAR).
- Languages other than English, and arts.
- The technologique and professionnel tracks.
- Set works: the table exists and stays empty until Phase 2.
- Exam-format practice for light subjects.
- Grade prediction for essays.
- Emotion recognition, which the EU AI Act bans in education.
- Any use of publisher textbooks, Lumni, or CNED material.
- Copying text from past bac papers; the app indexes and links only.
- Paid tiers and advertising.
- The association's legal and funding work (statutes, impact assessment, processing
  agreements, grant applications). The operator owns these; the app supplies only the
  features they depend on.
- Deployment, hosting, secrets, and incident response, which the operator owns.

## Further Notes

**Dates.** The closed maths alpha opens on 18 January 2027 with about 30 students.
Content freezes on 24 May 2027. The first written exam, philosophy, falls on 14 June
2027. A wave slips rather than ship a subject that fails a gate.

**Critical path outside the code.** Each subject needs a named reviewer before it can
open; maths and philosophy reviewers are needed by mid-December 2026. The association
must exist and its privacy paperwork must be complete before the first student signs
up.

**Fact check, 23 November 2026.** The claims below were checked on the web. Secondary
sources (revision sites, académie pages) carried most of them, because
education.gouv.fr refuses automated readers; a reviewer still confirms each rule against
the BO text before it is encoded.

Confirmed:

- Coefficients for session 2027: 16 per spécialité, 8 for philosophy, 8 for the Grand
  oral (down from 10, offsetting the new maths épreuve anticipée in Première, coefficient
  2). Histoire-géographie and enseignement scientifique count 6 each in continuous
  assessment.
- Calendar: philosophy on 14 June 2027; spécialité papers on 16, 17, and 18 June; Grand
  oral from 21 June to 2 July; results on 6 July.
- HGGSP 2027 examines themes 2, 4, 5, and 6. Themes 2 and 5 recur every year; 4 and 6
  fall in odd sessions.
- SES: the list of examinable questions for 2027 holds nine.
- The new maths spécialité programme appeared in the BO of 2 April 2026 and reaches
  Terminale in September 2027, so session 2027 keeps the 2019 text. Maths expertes stays
  on its 2019 programme.
- Spécialité shares at the start of the 2025 school year: maths 44.8%, SES 34.9% (DEPP).
- Every written paper reserves at least 2 points for command of the language from
  session 2027 (note de service of 11 September 2026).
- Grand oral: 20 minutes of preparation, a 10-minute talk, and a 10-minute exchange.
- Physique-chimie: a 3 h 30 written part weighted 0.8 and a 1-hour practical weighted
  0.2.
- The Ministry published its framework for AI in education in June 2025.

Changed by the check:

- **Modern languages: settled.** The new programme (BO n° 22 of 29 May 2025) applies to
  Première and Terminale from September 2026. The English deck follows the new text.
- **EU AI Act: the date is law.** Regulation (EU) 2026/1744 moved the obligations for
  stand-alone high-risk systems to 2 December 2027. Whether mastery tracking is
  high-risk remains a question for a lawyer.
- **Session 2027 exam definitions are new.** The BO spécial n° 4 of 17 September 2026
  redefines the written papers for the spécialités and the Grand oral. Every exam spec
  record is encoded from those notes, not from earlier descriptions.
- **Content licences are unconfirmed.** The search did not confirm CC BY-SA for Sésamath
  (older manuals carry the GNU FDL) or the non-commercial clause for Lelivrescolaire.fr
  (sources report CC BY-SA). Each resource's own licence notice decides its pool.

Still unverified: the EMC coefficient of 2; the SVT paper's duration and two-exercise
split; the detail of the maths paper (four exercises, calculator rule) in the September
2026 note; the Etalab licence on Eduscol resources; the wording of the nine SES
questions and of HGGSP themes 4 and 6.

**Access to official texts.** Because education.gouv.fr blocks automated readers, the
programme loader takes its text from Eduscol or Légifrance where they serve it, or from
a PDF the operator downloads.

**Open questions that block build decisions.**

- The AI provider and the EU host, each confirmed against the data requirements.
- The monthly spend ceiling for the alpha.
- The project's name and domain.
- Where the alpha students come from, which decides whether sign-up is open or by
  invitation.

**Legal points awaiting a lawyer.** Whether mastery tracking counts as high-risk under
the EU AI Act; the use of any non-commercial material; quotation from past exam papers. The
logging and human-review features are built regardless.

**Slicing.** This spec covers all of Phase 1 and is too large for one issue. Build
order steps 1 to 4 for wave 0 make the first slice.
