# Classification memo: École Online under the AI Act

Status: draft of 25 November 2026, for the lawyer (issue 40). Not legal advice. Sources and
quotations: `docs/research/ai-act-recheck.md`, cited below by section.

## Conclusion

Phase 1 of École Online is most likely **not a high-risk AI system**. The association is the
**provider** of the AI tutor and must meet four duties from the first tester: AI literacy
(Article 4), the prohibitions (Article 5), and the two transparency duties of Article 50,
disclosure and marking. The conclusion
holds only while École Online stays voluntary, formative, and outside schools, as
`intended-purpose.md` states.

## Which parts are AI systems

| Part | AI system under Article 3(1)? | Why |
|---|---|---|
| Mastery estimate (`src/server/learner.ts`) | Probably not | Fixed rules and weights chosen by the developers; nothing is learnt from data (guidelines C(2025) 5053, paragraphs 46 and 51; research section 2) |
| Review scheduler (`src/server/scheduler.ts`, FSRS) | Uncertain | Default parameters fitted by optimisation elsewhere, none learnt per student; the guidelines point both ways (paragraphs 31 and 42) |
| AI tutor (Mistral through `src/server/adapters/`) | Yes | It infers explanations, hints, and classifications from the student's input |

The scheduler's status matters little, because a review schedule is formative either way.
The classification below therefore turns on the tutor and on what the app measures.

## Who answers for what

The association develops the tutor and puts it into service under its own name, free of
charge, so it is the tutor's **provider** (Article 3(3)) and also deploys it (Article 3(4)).
Mistral provides the general-purpose model and keeps the Chapter V duties; the association
neither trains nor fine-tunes it. Students use the tutor for their own study, so they are
affected persons, not deployers (research section 2).

## Why École Online sits outside Annex III point 3

Point 3(b) covers systems that "evaluate learning outcomes, including when those outcomes
are used to steer the learning process" in education institutions. On its words alone,
the mastery estimate and the checkpoint could fall inside. The Commission's draft
guidelines of 19 May 2026 narrow it to summative evaluation towards a decision on a
person's educational path (paragraph 223), and exclude intelligent tutoring, adaptive
learning, and tools that students use of their own volition unless they lead to a
recognised credential (paragraphs 224 and 225).
École Online fits each exclusion, and no credential follows from it. Points 3(a), 3(c), and 3(d) miss it: it admits no one,
places no one, and detects no behaviour during tests (research section 3).

The Article 6(3) derogations offer no fallback. Per-notion mastery likely counts as
profiling, and an Annex III system that profiles is always high-risk. Safety therefore lies
in staying outside Annex III.

## What reopens this memo

- A school or teacher requirement to use École Online, including through recruitment for
  the alpha.
- Results sent to a teacher, a conseil de classe, a bulletin, or a Parcoursup file.
- Teacher dashboards or GAR sign-on (deferred beyond Phase 1).
- Advice on spécialités, options, or levels.
- Cheat detection in the checkpoint.
- Adoption of the final Article 6 guidelines, expected by the end of 2026.
- A change of model provider (`TUTOR_PROVIDER`), which reopens the Article 50(2) question.

## Duties that apply now

1. **AI literacy (Article 4):** staff and reviewers read `ai-literacy-briefing.md`, and the
   association records who read it and when.
2. **Prohibitions (Article 5):** the app infers no emotion from biometric data. The
   distress check reads text only and serves safety, so it falls outside Article 5(1)(f).
   No mechanic may pressure minors by exploiting their age (Article 5(1)(b)).
3. **Disclosure (Article 50(1) and (5)):** `/tutor` says the tutor is an AI before the first
   message, and every reply carries the label "Réponse générée par une IA". Every future AI
   surface needs the same.
4. **Marking (Article 50(2)):** the tutor's text must be machine-readably marked as far as
   feasible. The association may rely on Mistral's marking, if any; `mistral-email.md`
   asks. The app must pass the model's text to the student unaltered, since post-processing
   can erase a watermark. Without upstream marking, the association records a feasibility
   assessment.

Should the classification change, the high-risk requirements would apply from
2 December 2027 (Regulation (EU) 2026/1744).

## Open questions for the lawyer

1. Annex III point 3 covers use "in educational and vocational training institutions".
   Does a free tool that lycée students choose to use on their own fall outside it?
   How far can the draft guidelines be relied on before their adoption?
2. Does recruiting the alpha through a lycée or a teacher change that answer?
3. Are the mastery formula and the FSRS scheduler AI systems under Article 3(1)?
4. Is per-notion mastery tracking profiling under GDPR Article 4(4)?
5. Is the December trusted-tester phase "putting into service"? The research reads it so,
   cautiously.
6. How does the association meet Article 50(2) for text from Mistral's API, and does a
   feasibility assessment suffice if Mistral offers no marking?
7. Could Article 111(2) ever apply, should the classification change?
