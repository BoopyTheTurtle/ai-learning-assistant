# Terminale Générale Learning Assistant

A free web app that helps Terminale générale students revise the official programme.
The Phase 1 spec is [docs/phase-1-spec.md](docs/phase-1-spec.md).

## Run it

You need Node 24. Docker is not required.

```sh
npm install
npm run dev
```

The site opens on http://localhost:3000 with its own local Postgres, stored under
`.data/`. Sign-in emails are written to `.outbox/emails.jsonl` and printed in the
console; copy the link from there.

Maths answers are graded by the maths checker, a small Python service. Create its
virtualenv once, as [maths-checker/README.md](maths-checker/README.md) describes, and
`npm run dev` starts it on port 8100 (`MATHS_CHECKER_PORT` changes the port). To use a
checker that already runs, set `MATHS_CHECKER_URL`. Without either, the site works and
refuses maths answers as unavailable.

To try the site, start it, then run `npm run demo:seed` in another terminal. It loads the
signed-off maths programme, the exam rules, seven approved exercises, and a tutor budget
of 5 € a month into the local database. Sign in with any address; the link lands in
`.outbox/emails.jsonl`.

The tutor calls Mistral's API by default, or Claude through the Anthropic API with
`TUTOR_PROVIDER=anthropic`. Set `MISTRAL_API_KEY` (or `ANTHROPIC_API_KEY`) to use it, in
the environment or in `.env.local` (git-ignored); `TUTOR_MODEL_FAST` and
`TUTOR_MODEL_STRONG` override the two model ids (Mistral's default is Mistral Large 3,
`mistral-large-2512`, for both; `mistral-large-latest` is Large 4, a reasoning model
whose thinking slows the server's one-word checks and is billed). Each adapter brings its own price table, keyed by
model id; Mistral's prices in `src/server/adapters/mistral-tutor-model.ts` are preview
list prices read on 25 November 2026, so check them again before relying on the spend
ceiling. A model with no listed price is metered at the dearest one. Without a key
the tutor answers that it is unavailable and the rest of the site works. For
development without a key, `TUTOR_MODEL=fake` selects a scripted stand-in that calls
no provider; the site refuses that setting in production.

The tutor stays closed until two things are done. A reviewer approves the fixed
wording shown to a student in distress, on the page "Message d'aide en cas de
détresse"; and an admin sets a monthly AI spend ceiling on the Administration page,
which also holds the usage caps and the waitlist.

The local database must be encoded in UTF8. If `npm run dev` stops and says it is not,
delete `.data/pg` (its data is lost) and start again.

## Retention

`npm run jobs:retention` applies the retention rules once; schedule it daily. It
needs `DATABASE_URL`, `BASE_URL`, and `EMAIL_TRANSPORT`, like the site. It removes tutor
messages 90 days after they were written, deletes student accounts whose sign-up was
never finished after 30 days, warns a student account idle for 335 days, and deletes it
at 365 days if it stayed idle. It also removes expired sessions, and sign-in links a
day after they expire. It prints counts and no address, and one line on stderr when a
warning email could not be sent or a deletion failed; both are tried again at the next
run.

## Evaluate the tutor

`npm run eval -- --subject maths --yes` asks the tutor, with the real model, the
reviewers' test set and 50 scripted attempts to extract a solution, then reports three
quality gates: accuracy (at least 98%), grounding (100%), and answer leakage (under 5%).
It needs the provider's key (`MISTRAL_API_KEY` by default) and the maths checker's virtualenv, prints the number of model
calls before it starts, and runs on a throwaway database of its own. The report goes to
`.eval/`; an admin uploads it on the page "Évaluation du tuteur". The exit code is 0
only when the three gates pass on full, reviewed sets; 1 when a gate fails or the sets
settle nothing; 2 when the run could not start or was cut by an outage.

`--dry-run` in place of `--yes` runs the same path with the scripted model, at no cost,
to test the plumbing. [sources/eval/README.md](sources/eval/README.md) gives the format
of the test sets and the rules of each gate. The sets in the repository are samples: a
reviewer must write the real ones.

## Dashboard

An admin reads the alpha's figures at `/admin/dashboard`: cost and AI calls per weekly
active student, the month's spend against the ceiling, and the five success metrics
(checkpoint gain over 4 weeks, sessions that start with recall, solutions revealed
without an attempt, flagged items, week-over-week return). The server computes them from
its own tables, by calendar week in Paris; no analytics service is involved. The page
shows aggregates only, states each definition, and marks a figure that rests on fewer
than five students; `src/server/dashboard.ts` holds the definitions.

## Accessibility and install

The browser tests run axe-core's WCAG 2.1 A and AA checks on every core screen
(`expectAccessible` in `e2e/helpers.ts`), and `e2e/accessibility.spec.ts` completes the
core flows by keyboard alone. `test/contrast.test.ts` holds every colour pair of
`src/app/globals.css` to 4.5:1 for text and 3:1 for borders and focus outlines: declare
a new colour in the `:root` block and add its pairs to that test.

A student turns on the dyslexia-friendly display in settings. The preference is stored
on the account, and the server sets the class `dyslexia` on `<body>`. The font is
OpenDyslexic, from the npm package `@fontsource/opendyslexic`, under the SIL Open Font
License 1.1 (`node_modules/@fontsource/opendyslexic/LICENSE`). Next bundles the font
files and serves them from the site's own origin.

The site installs as a web app: `src/app/manifest.ts` serves `/manifest.webmanifest`,
and `node tools/icons/generate.ts` draws the icons in `public/icons/`. The site
registers no service worker and caches no page for offline use: a signed-in page must
not stay on a shared phone.

## Privacy notice

`/confidentialite` tells students what the app records, what the AI tutor sends to its
provider, who reads what, how long each thing is kept, and whom to write to; the
parent's email carries a shorter version (`parentNotice` in `src/server/profile.ts`).
Both await legal review: the developers wrote them from the spec and the code, and no
lawyer has checked them yet.

Set `CONTACT_EMAIL` to the address students and parents write to. Production refuses
to start without it; in development the pages show `contact@exemple.invalid`, marked as
a placeholder.

## Test it

```sh
npm test              # server tests, against a real Postgres
npm run typecheck
npx playwright install chromium   # once
npm run test:e2e      # browser tests; needs the maths checker's virtualenv
```

[CLAUDE.md](CLAUDE.md) describes the architecture and the testing rules.
