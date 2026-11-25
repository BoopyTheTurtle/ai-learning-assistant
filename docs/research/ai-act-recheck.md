# Research: which EU AI Act obligations apply, and when

Date: 2026-11-25. Question: which obligations of the EU AI Act bind this app at the online
launch for trusted testers in December 2026 and at the closed alpha with about 30 lycée
students from 18 January 2027, and which bind it later?

Every claim links to its source. **Secondhand** marks a claim confirmed only through a
search summary or a secondary site; **unverified** marks a claim no source confirmed.
"My reading" marks an interpretation of a primary text that no authority has confirmed.
This note is research, not legal advice; the last section lists what a lawyer must
confirm.

## Summary

**The spec's fact check holds.** Regulation (EU) 2026/1744 of 8 July 2026, the Digital
Omnibus on AI, entered into force on 27 July 2026 and moved the high-risk obligations for
Annex III systems to 2 December 2027. It left the transparency duties of Article 50 on
their original date, 2 August 2026, and softened AI literacy into a duty to "take
measures".

**Three duties bind the app from the first trusted tester.** Article 4 asks for AI-literacy
measures for the people who run the system. Article 5 forbids emotion recognition in
education; the app's text-based distress check falls outside it. Article 50 requires the
association, as provider of the tutor, to tell people they talk to an AI (the app already
does) and to mark the tutor's text in a machine-readable, detectable way. That marking duty
is the one open gap: it depends on whether Mistral's API watermarks text, which no source
confirmed.

**The high-risk regime most likely never applies to Phase 1.** The mastery formula is a
hand-set statistical rule, probably outside the definition of an AI system. The LLM tutor
is an AI system, but the Commission's draft guidelines on high-risk classification place
intelligent tutoring, adaptive learning, and formative feedback that students use of their
own volition outside Annex III point 3. The derogations of Article 6(3) would help little
if the app were inside, because mastery tracking likely counts as profiling. The
conclusion therefore rests on the app staying voluntary, formative, and outside schools;
a teacher dashboard, a school mandate, or results fed into grades would reopen it before
2 December 2027.

## 1. The amending regulation

**The number, date, and entry into force are as the spec says.** Regulation (EU) 2026/1744
of 8 July 2026 amends Regulations (EU) 2024/1689, 2018/1139, and 2023/1230; the Official
Journal published it on 24 July 2026, and it entered into force on the third day after
publication, 27 July 2026 (title and Article 4,
[Regulation (EU) 2026/1744](http://data.europa.eu/eli/reg/2026/1744/oj)). The CNIL gives
the same date ([CNIL, questions-réponses, updated 17 August 2026](https://www.cnil.fr/fr/entree-en-vigueur-du-reglement-europeen-sur-lia-les-premieres-questions-reponses-de-la-cnil)).
The Commission's AI-literacy Q&A says "mid-July", which contradicts the Official Journal
([Commission Q&A](https://digital-strategy.ec.europa.eu/en/faqs/ai-literacy-questions-answers)).

**What changed for this app.** Article 1 of the omnibus amends the AI Act as follows
([Regulation (EU) 2026/1744](http://data.europa.eu/eli/reg/2026/1744/oj)):

| Provision | Change | Point of Article 1 |
|---|---|---|
| Article 113, third paragraph (c) | Chapter III, Sections 1 to 3 (classification, requirements, provider and deployer duties) apply from **2 December 2027** for Annex III systems and from 2 August 2028 for Annex I systems | (40)(b) |
| Article 113, third paragraph (a) | New prohibitions on sexual deepfakes and child-abuse material, Article 5(1)(ba) and (bb), apply from 2 December 2026; the rest of Chapters I and II has applied since 2 February 2025 | (7), (40)(a) |
| Article 4 | Replaced: providers and deployers "shall take measures to support the development of AI literacy"; no specific level is guaranteed | (5) |
| Article 50(7) | Replaced: codes of practice for marking and labelling, with a Commission adequacy assessment | (20) |
| Article 111(4) | Added: generative systems placed on the market before 2 August 2026 have until 2 December 2026 to meet Article 50(2) | (39)(b) |
| Article 111(2) | Grandfathering now keyed to the date Chapter III applies, not to 2 August 2026 | (39)(a) |
| Article 57(1) | Each Member State's national sandbox must operate by 2 August 2027 | (22)(a) |
| Annex VIII, Section B | Points 7 and 9 deleted, simplifying registration of systems that claim the Article 6(3) derogation | (42) |

**Article 50(1) to (5) kept its date.** The omnibus amends only paragraph 7, so the
original rule stands: the regulation "shall apply from 2 August 2026" (Article 113, second
paragraph, [Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)). The
Commission's Article 50 guidelines confirm the date and add that the omnibus grace period
covers only the marking duty of Article 50(2), never the disclosure duty of Article 50(1)
(paragraph 153, [Guidelines C(2026) 7702](https://ec.europa.eu/newsroom/dae/redirection/document/131215)).
The app reaches its first user after 2 August 2026, so the grace period of Article 111(4)
never applies to it (my reading).

**The spec and the Latvia note need no correction.** "Stand-alone high-risk systems" in the
spec means Annex III systems, and their date is 2 December 2027. The spec could add that
Article 50 already applies and that Article 4 changed.

## 2. What is an AI system here, and who answers for it

**The test.** Article 3(1) defines an AI system as one that "infers, from the input it
receives, how to generate outputs"; recital 12 excludes "systems that are based on the
rules defined solely by natural persons to automatically execute operations"
([Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)). The Commission's
guidelines exclude basic data processing that follows "fixed human-programmed rules"
(paragraph 46) and simple prediction systems "whose performance can be achieved via a basic
statistical learning rule" (paragraphs 49 to 51), and stress that no system is classified
automatically (paragraph 62) ([Guidelines C(2025) 5053](https://ai-act-service-desk.ec.europa.eu/sites/default/files/2025-08/commission_guidelines_on_the_definition_of_an_artificial_intelligence_system_established_by_regulation_eu_20241689_ai_actenglish_nf2skcqfrtjdfggjavcodopcwz4_112455.PDF)).

**The mastery formula is probably not an AI system.** `estimate` in
`src/server/learner.ts` is a Beta estimate with a uniform prior, a forgetting factor of
0.9, and weights the developers chose: a correct answer adds 1, a hinted one 0.5, one after
a revealed solution 0. No parameter is learnt from data. That matches the guidelines'
basic data processing and static estimation (paragraphs 46 and 51); the unlock at 0.8 and
the session composer are fixed rules too (my reading).

**The scheduler is a closer call.** `src/server/scheduler.ts` runs FSRS through the
`ts-fsrs` library with its default parameters and no per-student optimiser. The FSRS
project fitted those defaults by optimisation on large sets of Anki reviews (**secondhand**,
[RemNote help](https://help.remnote.com/en/articles/9124137-the-fsrs-spaced-repetition-algorithm)).
The guidelines count learning in the "building phase" as inference (paragraph 31), which
argues for an AI system; they also exclude machine-learnt approximations of established
methods (paragraph 42), which argues against. The question matters little, because a
review schedule is formative either way (section 3).

**The LLM tutor is an AI system.** It sends each request to a general-purpose model
(Mistral by default, `src/server/adapters/`) that generates explanations, hints, worked
solutions, and essay feedback, and classifies messages for the attempt check, the distress
check, and the exercise match (`ModelPurpose`, `src/server/ports.ts`). That is inference
of content and decisions from input under Article 3(1).

**The association is the provider of the tutor; Mistral is the provider of the model.**
A provider "develops an AI system ... and places it on the market or puts the AI system
into service under its own name or trademark, whether for payment or free of charge"
(Article 3(3)); a "downstream provider" integrates an AI model "provided by another
entity" (Article 3(68)) ([Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)).
The Article 50 guidelines give the matching example: an organisation that develops a
chatbot in-house and "puts it into service in the Union for its own use and under its
name" is its provider (paragraph 11, [Guidelines C(2026) 7702](https://ec.europa.eu/newsroom/dae/redirection/document/131215)).
The association also deploys the system under its own authority (Article 3(4)). Students
use it for personal, non-professional study, so they are affected persons, not deployers
(Article 2(10)). Mistral keeps the duties of a general-purpose model provider in
Chapter V; the association neither trains nor fine-tunes the model, so it takes on none of
them (my reading).

## 3. Annex III point 3: education

**The text.** Annex III point 3 lists systems intended to (a) determine access, admission,
or assignment to institutions; (b) "evaluate learning outcomes, including when those
outcomes are used to steer the learning process of natural persons in educational and
vocational training institutions at all levels"; (c) assess "the appropriate level of
education that an individual will receive or will be able to access, in the context of or
within educational and vocational training institutions"; and (d) monitor and detect
"prohibited behaviour of students during tests"
([Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)). Recital 56
grounds the list in systems that "may determine the educational and professional course of
a person's life".

**On the words alone, point 3(b) could catch the app.** The mastery model and the weekly
checkpoint evaluate what a student has learnt, and the scheduler and the 0.8 unlock steer
what comes next. Two limits narrow it: the evaluation must happen in or for an institution,
and the guidelines read "evaluate" as summative.

**The Commission's draft guidelines put this app outside point 3(b).** The draft of
19 May 2026 holds that "only AI systems that make an evaluation towards a final decision
affecting educational and professional pathways based on a summative assessment fall under
point 3(b)" (paragraph 223). It excludes "adaptive learning systems that adjust the
difficulty level ... intelligent tutoring systems that provide personalised feedback and
guidance ... and learning analytics platforms" (paragraph 224). It also excludes systems
"used by students on their own volition ... without specifically being required to do so
by the educational or vocational training institution", unless they lead to a recognised
credential (paragraph 225)
([draft Annex III guidelines](https://ec.europa.eu/newsroom/dae/redirection/document/128561);
[Commission page](https://digital-strategy.ec.europa.eu/en/library/draft-commission-guidelines-classification-high-risk-ai-systems)).
The app fits each exclusion: students join on their own, the checkpoint measures progress
for the student alone, no grade or certificate follows, and no school sees the results.

**Points 3(a), 3(c), and 3(d) miss the app.** It admits no one to an institution. Its
notion unlock orders self-study; the draft's 3(c) examples are placement tools an
institution uses to set a course level (paragraphs 226 to 229). The checkpoint switches the
tutor and hints off but detects nothing a student does, while 3(d) covers systems that
"monitor and identify prohibited behaviours of students during tests" (paragraph 231, same
source).

**The Article 6(3) derogations would help little.** Article 6(3) exempts an Annex III
system that performs a narrow procedural task, improves a finished human activity, detects
patterns in prior decisions, or prepares an assessment, but "an AI system referred to in
Annex III shall always be considered to be high-risk where the AI system performs
profiling" ([Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)).
Profiling takes the GDPR meaning (Article 3(52)). The draft guidelines say point 3 systems
"will often perform profiling" and "should always be classified as high-risk, even if the
system fulfils the conditions of the filter mechanism" (paragraph 215,
[draft Annex III guidelines](https://ec.europa.eu/newsroom/dae/redirection/document/128561)).
Per-notion mastery is an automated evaluation of a person's knowledge, so the profiling
override would likely bite (my reading). The app's safety therefore lies in staying outside
Annex III, not in a derogation.

**What would reopen the question.** Each of these moves the app toward point 3 (my
reading, from paragraphs 223 to 225 of the draft):

- a school or teacher requires students to use it, including for the alpha if a lycée
  recruits the students as a class activity;
- results (checkpoint scores, mastery, the map) reach a teacher, a conseil de classe, a
  bulletin, or a Parcoursup file;
- teacher dashboards or GAR sign-on, which the spec defers to a later phase;
- advice on which spécialité, option, or level to take;
- cheat detection in the checkpoint (tab switches, paste detection), which edges toward 3(d).

**How the app describes itself counts.** The intended purpose is what the provider states
in instructions, promotion, and documentation (Article 3(12)). The draft guidelines warn
that a disclaimer is "insufficient" when the overall presentation promotes a high-risk use
(paragraph 12, [draft general principles](https://ec.europa.eu/newsroom/dae/redirection/document/128559)).
The privacy page, the parent notice, the sign-up page, and any outreach to schools should
all describe the same voluntary, formative revision tool.

**Status of the guidance.** The guidelines are a draft for consultation; the Commission
page, last updated 23 July 2026, shows no final version
([Commission page](https://digital-strategy.ec.europa.eu/en/library/draft-commission-guidelines-classification-high-risk-ai-systems)).
Law-firm summaries expect adoption by the end of 2026 (**secondhand**,
[Jones Day](https://www.jonesday.com/en/insights/2026/06/draft-eu-guidelines-clarify-when-ai-systems-are-highrisk-under-the-ai-act)).
Paragraphs 223 to 225 may change, and the Court of Justice has the last word.

## 4. Obligations that apply now

### 4.1 AI literacy (Article 4)

**The duty is real but light.** Since 27 July 2026, providers and deployers "shall take
measures to support the development of AI literacy of their staff and other persons
dealing with the operation and use of AI systems on their behalf", and the duty "does not
require ... any specific level of AI literacy of any individual" (Article 1(5),
[Regulation (EU) 2026/1744](http://data.europa.eu/eli/reg/2026/1744/oj)). The Commission
requires no certificate, accepts an internal record, and names national market
surveillance authorities as enforcers from 2 August 2026
([Commission Q&A](https://digital-strategy.ec.europa.eu/en/faqs/ai-literacy-questions-answers)).

**What the association does.** It gives admins, developers, and reviewing teachers a short
written briefing (what the tutor is, its known failure modes, how flags, logs, and the
quality gates work, and that its output must never grade a student) and records who read
it. Students are affected persons, not people acting on the association's behalf, so
Article 4 does not reach them.

### 4.2 Prohibited practices (Article 5)

**Emotion recognition needs biometric data, and the app has none.** Article 5(1)(f)
forbids systems "to infer emotions of a natural person in the areas of workplace and
education institutions, except ... for medical or safety reasons"; an emotion recognition
system works "on the basis of their biometric data" (Article 3(39),
[Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)). The Commission
places "an AI system inferring emotions from written text" outside the prohibition and
"key stroke (way of typing), facial expressions, body postures" inside it
([Guidelines C(2025) 5052](https://ec.europa.eu/newsroom/dae/redirection/document/112367),
section 7.2.1). The distress check reads only the text of a message and serves safety, so it
clears both tests. The same guidelines treat an online language app used "outside an
education institution" as outside the prohibition (paragraph 255).

**Design limits that follow.** No feature may infer emotion or stress from typing rhythm,
camera, or voice. Wave 3 deserves care: Grand oral audio is voice, a biometric
characteristic, so the jury simulation must give no feedback on confidence, nerves, or
tone. Article 5(1)(b) also forbids exploiting vulnerabilities due to age to distort
behaviour in a way that causes significant harm, which rules out pressure mechanics aimed
at minors.

### 4.3 Telling people they talk to an AI (Article 50(1) and (5))

**The duty.** Providers "shall ensure that AI systems intended to interact directly with
natural persons are designed and developed in such a way that the natural persons concerned
are informed that they are interacting with an AI system", unless it is obvious; the
information must be "clear and distinguishable" by the first interaction and meet
accessibility requirements ([Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)).
The guidelines narrow the "obvious" exception when children may be among the users and ask
for notices that are "child-friendly, age-appropriate, easy-to-understand", placed near
the input field, with persistent labels where proportionate (paragraphs 34, 37, and 45,
[Guidelines C(2026) 7702](https://ec.europa.eu/newsroom/dae/redirection/document/131215)).

**The app already complies on the tutor screen.** `/tutor` opens with "Le tuteur est une
intelligence artificielle" (`src/app/tutor/page.tsx`). Every model reply carries the text
label "Réponse générée par une IA", and server-written messages carry "Message
automatique" instead (`src/app/tutor/chat.tsx`, `src/app/tutor/reply-view.tsx`). The hint
under the input repeats that the tutor is an AI and can be wrong, and onboarding names the
external AI provider. The labels are text, so screen readers announce them. Every future AI
surface (essay feedback on another page, Grand oral jury questions) needs the same label.

### 4.4 Marking the tutor's text (Article 50(2))

**The duty.** Providers of systems "generating synthetic audio, image, video or text
content, shall ensure that the outputs of the AI system are marked in a machine-readable
format and detectable as artificially generated", as far as technically feasible, given
"the costs of implementation and the generally acknowledged state of the art"
([Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)). The tutor's
hints, explanations, worked solutions, and essay feedback are synthetic text. Classifier
outputs no person sees (the attempt check, distress check, and exercise match) and approved
items served verbatim fall outside, since the guidelines exclude content "not intended to be
interpreted ... by natural persons" and output that "merely reproduces existing content"
(paragraphs 65, 67, and 68, [Guidelines C(2026) 7702](https://ec.europa.eu/newsroom/dae/redirection/document/131215)).

**The association may rely on Mistral, but stays answerable.** Providers "may rely on the
marking solution implemented by an upstream model provider ... to the extent that the
marking solution is compliant", without prejudice to their own responsibility, and must also
make detection available (paragraphs 74 and 75, same source). The Code of Practice, which
the Commission and the Board judged adequate, accepts one layer for free-form text: an
imperceptible watermark, except for "very short text" under 200 tokens
([Code of Practice](https://ec.europa.eu/newsroom/dae/redirection/document/129555), Measure
1.1 and glossary; [Commission page](https://digital-strategy.ec.europa.eu/en/policies/code-practice-ai-generated-content)).
Mistral signed Section 1 of the code, the providers' section
([Commission news, updated 18 November 2026](https://digital-strategy.ec.europa.eu/en/news/strong-backing-code-practice-transparency-ai-generated-content)).
Whether Mistral watermarks text returned through its API is **unverified**. Press reports
say practice varies by provider, with some leaving API marking opt-in (**secondhand**,
[ActuIA](https://www.actuia.com/en/news/openai-will-watermark-chatgpt-in-the-eu-but-leaves-the-api-opt-in/)).

**What the association does.** It asks Mistral in writing whether its API marks text, how
detection works, and whether a request parameter turns marking on; it asks the same of
Anthropic if `TUTOR_PROVIDER=anthropic` is ever used. It checks that the app passes the
text through unaltered, since a watermark lives in token choice and post-processing can
erase it. If no upstream marking exists, it records a feasibility assessment under the
second sentence of Article 50(2) and puts the question to the lawyer.

**Drafted items are a separate case.** Claude drafts practice items offline, and a named
teacher reviews and approves each one. The marking duty for those drafts falls on the
drafting system's provider; Article 50(4) covers only text "published with the purpose of
informing the public on matters of public interest" and exempts text under human editorial
control (my reading of [Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)).

### 4.5 What applies later or never

High-risk requirements (Articles 8 to 17), conformity assessment (Article 43),
registration (Article 49), and deployer duties (Article 26) apply only to high-risk
systems, and for Annex III from 2 December 2027. Article 50(3) and (4) bind deployers of
emotion recognition, biometric categorisation, deepfakes, and public-interest text, none
of which the app uses. The GDPR applies throughout and separately: the CNIL expects a data
protection impact assessment in most cases where an AI system processes pupils' data,
because minors are vulnerable ([CNIL, éducation, 20 June 2025](https://www.cnil.fr/fr/education-mise-en-place-systeme-ia)).
That CNIL page predates the omnibus and still gives 2 August 2027 as the date of full
application.

## 5. Trusted testers, the alpha, sandboxes, and real-world testing

**The December launch most likely counts as putting into service.** "Putting into service"
means "the supply of an AI system for first use directly to the deployer or for own use in
the Union for its intended purpose" (Article 3(11),
[Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)); it needs no
payment and no commercial activity. Article 2(8) excludes "testing or development activity
... prior to their being placed on the market or put into service", but adds that "testing
in real world conditions shall not be covered by that exclusion". The Commission applies
that limit strictly (paragraph 32, [Guidelines C(2025) 5052](https://ec.europa.eu/newsroom/dae/redirection/document/112367)).
Invited adults using the live tutor on real exercises test it in real conditions. The
cautious reading treats the December launch as putting into service, so Articles 4, 5, and
50 apply from the first tester. The cost is small, because the app already labels its AI.
The January alpha is putting into service on any reading.

**Article 60 real-world testing offers no useful route.** It covers only high-risk systems
and requires a plan approved by the national market surveillance authority, registration,
informed consent under Article 61, protection of minors, and a limit of six months
extendable by six (Article 60(4),
[Regulation (EU) 2024/1689](http://data.europa.eu/eli/reg/2024/1689/oj)). The app is
likely not high-risk, and France's designation of its authorities is still "pending final
adoption", with the DGCCRF listed as market surveillance authority and single point of
contact ([Commission, authorities page, updated 25 November 2026](https://digital-strategy.ec.europa.eu/en/policies/market-surveillance-authorities-under-ai-act)).

**No AI sandbox is open yet.** France must run a national sandbox by 2 August 2027
(Article 57(1) as amended, [Regulation (EU) 2026/1744](http://data.europa.eu/eli/reg/2026/1744/oj)).
The CNIL runs separate GDPR sandboxes by themed call; it ran one on EdTech in 2022, and a
search found no 2026 call on education (**secondhand**,
[CNIL, EdTech sandbox](https://www.cnil.fr/fr/bac-sable-edtech-la-cnil-accompagne-10-projets-innovants)).

**The grandfathering clause is no plan.** If the app were high-risk after all, amended
Article 111(2) would spare a system put into service before 2 December 2027 until a
"significant change" in its design ([Regulation (EU) 2026/1744](http://data.europa.eu/eli/reg/2026/1744/oj)).
Recital 39 of the omnibus ties the grace to the type and model, and recital 177 of the AI
Act equates a significant change with a substantial modification. The app will add
subjects and revise the tutor through Phase 1, so any grace would likely end early (my
reading).

## 6. Checklist

**Before trusted testers (December 2026).**

- [x] AI notice before the first tutor message and a text label on every AI reply
  (Article 50(1) and (5)); already in `/tutor`.
- [ ] Written answer from Mistral on text watermarking and detection through its API;
  confirm the app passes the text unaltered; otherwise a recorded feasibility assessment
  (Article 50(2)).
- [ ] AI-literacy briefing for admins, developers, and reviewers, with a record of who read
  it (Article 4).
- [ ] A one-page intended-purpose statement: voluntary, formative, self-directed revision;
  never for grading, placement, admission, or exam monitoring; never required by a school.
  Use the same wording on `/confidentialite`, in the parent notice, at sign-up, and in any
  outreach (Article 3(12)).
- [ ] A classification memo kept beside the spec: why the mastery formula is no AI system,
  why the tutor sits outside Annex III point 3, and which changes reopen the question.
- [ ] No emotion inference from typing, camera, or voice anywhere (Article 5(1)(f)).

**Before students (18 January 2027).**

- [ ] A lawyer confirms the classification memo and the Article 50(2) position.
- [ ] If a lycée helps recruit, participation stays voluntary, no teacher assigns the app,
  and no result reaches the school (Annex III point 3; draft paragraph 225).
- [ ] The checkpoint stays formative, with no cheat detection (points 3(b) and 3(d)).
- [ ] AI notices worded for 15- to 17-year-olds, and the parent notice names the AI tutor
  (guidelines paragraph 34).
- [ ] Outside the AI Act: the GDPR impact assessment the CNIL expects for pupils' data.

**Before 2 December 2027.**

- [ ] Re-read the final Article 6 guidelines once adopted and update the memo.
- [ ] Before any feature that brings the app into a school (GAR, teacher dashboards,
  results to teachers), reassess. If the app becomes high-risk, Articles 8 to 17, 43, and
  49 apply from 2 December 2027; user story 92's logs and review queue cover only part of
  Articles 12 and 14.
- [ ] Follow France's designation of authorities and its national sandbox, due by
  2 August 2027.

## What a lawyer must confirm

- That a free tool which lycée students use of their own volition is not used "in
  educational and vocational training institutions" under Annex III point 3, and how far
  the draft guidelines can be relied on before their adoption.
- Whether recruiting the alpha through a lycée or a teacher changes that answer.
- Whether the mastery formula and the FSRS scheduler are AI systems under Article 3(1).
- Whether per-notion mastery tracking is profiling under GDPR Article 4(4), which matters
  for Article 6(3) and for the GDPR itself.
- Whether the December trusted-tester phase is putting into service.
- How the association meets Article 50(2) for text from Mistral's API, and whether a
  feasibility assessment suffices if Mistral offers no marking.
- Whether Article 111(2) could ever apply, should the classification change.
