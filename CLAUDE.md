# CLAUDE.md

Terminale Générale Learning Assistant: a Next.js and Postgres web app, in French, for
students revising the bac. The Phase 1 spec is `docs/phase-1-spec.md`; tickets are GitHub
issues, sub-issues of issue 1.

## Commands

Use npm. Node 24 runs the TypeScript scripts directly.

- `npm run dev` starts the site on port 3000. Without `DATABASE_URL` it runs a local
  Postgres from the `embedded-postgres` package, stored under `.data/`, and migrates it.
  Emails land in `.outbox/emails.jsonl` and in the console. Without `MATHS_CHECKER_URL`
  it starts the maths checker from `maths-checker/.venv` on port `MATHS_CHECKER_PORT`
  (default 8100, or a free port when 8100 is taken) and stops it on exit. A port named
  in `MATHS_CHECKER_PORT` must be free: the script stops with an error otherwise.
  Without the virtualenv it logs one line and maths answers are refused as
  "unavailable". The script also stops when the database is not encoded in UTF8; for
  the local one, delete `.data/pg` and start again.
- `npm test` runs the server tests (Vitest). One file: `npx vitest run test/sign-in.test.ts`.
- `npm run test:e2e` runs the browser tests (Playwright). It starts its own dev server
  on port 3100 with a separate database under `.data/e2e-pg` and its own maths checker
  on port 8191, so it needs `maths-checker/.venv`. First run:
  `npx playwright install chromium`.
- `npm run typecheck` runs `tsc --noEmit`.
- `npm run db:migrate` applies `migrations/*.sql` to `DATABASE_URL`.
- `npm run eval -- --subject maths --yes` runs the tutor's quality gates against the real
  model on a throwaway database of its own (needs the provider's key, `MISTRAL_API_KEY`
  by default, and `maths-checker/.venv`; never reads `DATABASE_URL`). `--dry-run` uses the scripted
  model. Exit 0 passed, 1 a gate failed or the sets settle nothing, 2 could not start or
  was cut by an outage. Reports go to `.eval/`. Formats and rules: `sources/eval/README.md`.
- `npm run jobs:retention` runs the retention job once (`scripts/retention.ts`). Schedule
  it daily. It needs `DATABASE_URL`, `BASE_URL`, and `EMAIL_TRANSPORT`, prints its counts
  as JSON, and writes one stderr line when a warning or a deletion failed.

Docker is not required; the tests start a real Postgres themselves. Set
`TEST_DATABASE_URL` to use an existing server.

CI (`.github/workflows/ci.yml`) runs `npm run typecheck`, `npm test` against a Postgres service,
and the maths checker's tests on every pull request and push to `main`. On `main` it then
builds the two production images and pushes them to `ghcr.io/boopytheturtle/ai-learning-assistant/`
tagged with the commit SHA, which `deploy/deploy.sh` takes. The browser tests stay local.

A migration file is immutable once committed. While you are still writing one, editing
it leaves `.data/e2e-pg` out of date: delete that directory before the next e2e run.

## Maths checker

`maths-checker/` is a separate Python 3.11 service (FastAPI and SymPy) with one endpoint,
`POST /check`, that says whether two expressions are equivalent. It has its own
virtualenv, tests, Dockerfile, and README. It answers only a caller that sends
`MATHS_CHECKER_SECRET` as a bearer token. The development scripts send the one in the
environment, or a fixed local one (`scripts/local-checker-secret.ts`); a checker named
by `MATHS_CHECKER_URL` needs the variable set. Run its tests with
`maths-checker/.venv/Scripts/python -m pytest` from inside that directory. Student
input never reaches `eval`, `sympify`, or `parse_expr`: a hand-written parser handles it.

## Architecture

- `src/server/app.ts` is the application's server interface: the `App` type, every
  result type, and `createApp`. Pages and server actions call its operations, and so do
  the tests. New behaviour goes behind this interface, never in a page.
- Each area implements its operations in its own module (`sign-in.ts`, `profile.ts`,
  `roles.ts`, `programme.ts`, `content.ts`, `practice.ts`) as a function
  `xxxOperations(deps)` returning `Pick<App, ...>`; `createApp` spreads them together.
- `src/server/learner.ts` is the learner model, and the only place that knows the
  mastery formula. Callers use what it returns (state, mastery, locked) and never its
  thresholds or internals, so the formula can be replaced after the alpha.
- `src/server/exam-spec.ts` holds exam rules as data (date, coefficient, examinable
  nodes), loaded by an admin; `sources/exams/` holds the documents.
- `src/server/ports.ts` declares what the app needs from outside: the email sender, the
  clock, and the maths checker. Tests fake all three; `src/server/runtime.ts` wires the
  real ones from environment variables (`DATABASE_URL`, `BASE_URL`, `EMAIL_TRANSPORT`,
  `BREVO_API_KEY`, `EMAIL_FROM`, `CONTACT_EMAIL`, `FIRST_ADMIN_EMAIL`,
  `MATHS_CHECKER_URL`, `MATHS_CHECKER_SECRET`). Add a port for every new outside dependency
  (the AI model), with a fake in `test/harness.ts`. Never read the system clock in
  `src/server`: use `clock.now()`.
- Every student-facing read of content goes through `servedVersions` in `content.ts`:
  approved, in circulation, pool open. `practice.ts` opens an attempt on the exact
  version served and writes one `learning_event` row per graded answer, in the
  transaction that closes the attempt. Later features read those events. A student has
  at most one open attempt per item, and every step re-checks the gate.
- `src/server/checkpoint.ts` is the weekly checkpoint. `checkpoint-gate.ts` exports
  `openCheckpointOf`: every operation that gives help or shows an answer, a correction,
  or a worked solution calls it and refuses with `checkpoint-open`. A checkpoint answer
  writes only itself; `closeCheckpoint` writes the learning events (kind `checkpoint`,
  unassisted, dated at each answer), the error entries, and the reschedules.
  `accountForSession` closes a checkpoint past its time limit.
- `src/server/item-checks.ts` runs the draft checks (maths answers, duplicates in a
  chapter, terms outside it) on every new item version. `content.ts` writes a `pending`
  row with the version, runs the checks after the import commits, and prechecks an edit;
  the maths checker is never called inside a transaction. `pending` and `failed` block
  approval, a verdict once given stands through an outage, and a failed verdict on the
  served version withdraws the item. `programme-terms.ts` is the term list: a draft, read
  for maths programmes only.
- `src/server/coverage.ts` holds the content targets as data. A chapter is a node of type
  `chapter`, or a top-level node when the programme has none. The gate's scope is the
  next session's exam spec.
- `src/server/evaluation/` is the evaluation harness: `test-sets.ts`, `scoring.ts` (the
  gates and the leakage rule as pure functions), `harness.ts` (`runEvaluation` drives
  `askTutor` on an `App` and refuses a database that already holds a programme), and
  `runs.ts` (the admin summary). Test-set questions never enter the item tables.
- `src/server/prompt-version.ts` hashes everything that shapes a model request. Add any
  new prompt text, cap, or lookup parameter to `promptInputs`, and raise `PROMPT_VERSION`
  in `tutor-prompt.ts` when the tutor's behaviour changes on purpose.
- `src/server/dashboard.ts` holds the alpha dashboard: one admin operation,
  `alphaDashboard`, each figure defined in the header comment and each formula a pure
  function. It reads nine weeks in one grouped statement per figure, run one after the
  other, through `weeklyReveals` (`tutor.ts`), `sessionOpenings` (`today.ts`), and
  `monthSpend` (`usage.ts`). Do not add per-week queries.
- `src/server/display.ts` holds the display preference. `src/app/layout.tsx` reads it and
  sets the class `dyslexia` on `<body>`; an action that changes it calls
  `revalidatePath("/", "layout")`. A new preference stored on the account goes into
  `parentNotice`, the spec's retention list, and `exportMyData`.
- `startToday` deletes only open attempts nothing happened on. Never delete an attempt
  with a hint, a recorded attempt, a solution asked or revealed, or a tutor conversation.
- No service worker and no offline cache: signed-in pages must not stay on a shared
  device. `node tools/icons/generate.ts` redraws the committed icons in `public/icons/`.
- `src/server/adapters/` holds one tutor-model adapter per provider. `TUTOR_PROVIDER`
  picks one (`mistral` by default, or `anthropic`), and each adapter brings its own
  price table to the gateway. Keys live in the environment or `.env.local`, never in a
  committed file.
- `src/server/jobs.ts` (`createJobs(deps)`) holds the scheduled jobs and the operator's
  one-off account removal, behind their own entry point. No page, action, or route imports it.
- `Dockerfile` builds the production image (Next's standalone server plus the migration
  and retention scripts); `deploy/` holds what the server runs: `compose.yaml`, the
  `Caddyfile` (its access log keeps no query string, token-bearing header, IP address, or
  browser), `bootstrap.sh`, `deploy.sh`, `backup.sh` and `retention.sh` with their `cron`
  entries, and `env.example`. ADR 0003
  says why. `next build` needs the runtime variables present; the Dockerfile passes
  placeholders.
- `docs/operations.md` is the owner's runbook: first deploy, deploy and rollback, logs, the
  restore drill, secret rotation, outages, and removing the testers' accounts
  (`scripts/remove-accounts.ts`, over `jobs.removeStudentAccounts`). A change to `deploy/`
  changes it.
- `/confidentialite` and `parentNotice` (`profile.ts`) say what the app records: a new
  field, table, or recipient of student data changes both, and both await legal review.
  `/mentions-legales` names the publisher, from `PUBLISHER_NAME`, `PUBLISHER_ADDRESS`,
  `PUBLISHER_PHONE`, `PUBLISHER_REGISTRATION`, and `PUBLICATION_DIRECTOR` (required in
  production), and the
  host: a change of host changes it and both notices.
- `src/server/retention-rules.ts` holds the retention periods; the job, the emails, and
  the pages (through `app.ts`) read them there, never a number of their own.
- `src/server/account-data.ts` holds export and deletion. `removeAccount(tx, account)` is
  the one place an account is deleted; call `forgetAddress(sql, email)` after that
  transaction commits, never inside it. A new table with an account reference needs
  `on delete cascade` or a delete in `removeAccount`, and a line in `exportMyData`.
- `src/server/send-limit.ts` limits every email a request can trigger (`allowSend`, one
  hashed key per window): check it before writing any link row. The e2e server runs with
  `SEND_LIMITS=off`, which production refuses.
- A write that follows a model call can hit a foreign-key error when the account or
  conversation was deleted meanwhile. Handle it with `isForeignKeyViolation` from
  `model-gateway.ts`.
- `/account` (export, deletion) is open to a student in any status; `/settings` needs an
  active one.
- `src/app/maths.tsx` exports `<Maths text>`, which renders the `$...$` formulas of
  official wording and item text with KaTeX on the server. Use it wherever such text is
  shown. No other file may use `dangerouslySetInnerHTML`.
- `next.config.ts` sends the Content-Security-Policy and the other security headers on
  every path: everything loads from the site itself, so no inline script of your own.
- `src/app/` holds the Next.js pages and `actions.ts`, the server actions. They stay
  thin: read the session cookie, call the server interface, render or redirect.
- `migrations/` holds plain SQL files, applied in filename order.
- `sources/bo/` holds official texts and their transcriptions; `tools/` holds the
  scripts that produced them.
- Relative imports under `src/server`, `scripts`, and `test` carry the `.ts` extension,
  so that Node can run them without a build.

## Conventions

- **Results, not exceptions.** An operation returns `{ ok: true, ... }` or
  `{ ok: false, reason: "kebab-case-reason" }`. Reasons are a string union declared in
  `app.ts`. Throw only for bugs.
- **Authorisation lives in the server.** Every operation takes the session token and
  checks it itself. Use `accountForSession` for students and `staffFor(deps, token,
  "reviewer" | "admin")` from `roles.ts` for staff. A page redirect is a courtesy, not a
  guard: server actions can be called directly. An account is usable only when
  `status === "active"`; a student also needs `profile`.
- **Untrusted input.** Form fields and uploaded documents arrive as strings or
  `unknown`. Validate type, range, and length in the server module before any SQL.
- **Races.** Guard read-then-write with a transaction, a row lock, or a conditional
  `update ... where ... returning`. Send email after the transaction commits.
- **French for users, English for code.** UI text is French, addressed with `tu`
  (parents and staff notices with `vous`). Code, comments, tests, and commit messages
  are English. Domain words stay French where the programme uses them (spécialité,
  notion, capacité).
- **Logs.** Log an error by its name and code, never the object: it may carry a query's
  parameters, student text among them.
- **Privacy.** Collect nothing the spec does not list. No third-party scripts, fonts,
  analytics, or trackers. No real names.
- **Accessibility.** Every input has a label; errors use `role="alert"`; state is never
  conveyed by colour alone; pages work at 320 px wide and by keyboard.
  - Every page exports `metadata` with its own title. `htmlLimitedBots: /.*/` in
    `next.config.ts` keeps titles in the first response: do not remove it.
  - An error message has an `id`; its field carries `aria-describedby` (error id before
    hint id) and `aria-invalid`.
  - A message a form comes back with on the same address uses `<Notice>` from
    `src/app/focus.tsx`, which gives it the focus. After a same-path move use
    `FocusOnArrival` or `AttemptFocus`; `RouteFocus` handles path changes. One
    `role="status"` per page that shows a verdict.
  - Colours live only in the `:root` block of `globals.css`, as six-digit hex; add each
    new pair to `test/contrast.test.ts`. No `opacity` for disabled controls, and no
    `:focus` outline rules: `:focus-visible` covers them.
  - An absolutely positioned element inside a scrolling box needs that box to be
    `position: relative`.
- **Pages.** Map an error reason from the query string to French text through a
  `Record` keyed by the result's reason union; never echo the query string itself.

## Testing

Work test-first: one failing test, then the code that passes it.

- Server tests call the server interface against a real Postgres database. Each test
  file has its own database, and `createTestApp` in `test/harness.ts` empties it before
  every test, so a test starts from nothing; the email sender and clock are faked (`t.emails`, `t.advance(ms)`; the fake clock starts on 18 January
  2027). `signIn(t, email)` returns a session token. The maths checker is faked too:
  `t.mathsChecker.script(student, expected, outcome)` fixes a verdict, and
  `t.mathsChecker.calls` lists the checks asked for. Server tests never call the real
  service; the browser tests do.
- Assert on what a student, reviewer, or admin can observe through the interface. Do
  not query tables from a test, and do not test private functions. One exception: a small
  pure rule that the interface cannot exercise in every case (the mastery formula, the
  exam-proximity cap, a rating table) may be exported and tested directly, with expected
  values worked out by hand.
- Expected values come from the spec or a worked example, never from recomputing them
  the way the code does.
- Importing items runs the draft checks, so `t.mathsChecker.calls` then holds their calls
  (reset it after setup when counting a student's). Approving or editing an item into a
  word-for-word duplicate of another in its chapter needs `confirmDuplicate: true`.
- A student has one tutor request in flight at a time: to make two meet, hold the first
  with `t.tutorModel.hold` and advance the clock a minute before sending the second.
- Sign-up is by invitation until an admin opens it: `createTestApp` opens it unless given
  `signUp: "invite"`, and the e2e `setup` project (`e2e/open-sign-up.setup.ts`) opens it
  before any spec runs.
- `t.jobs.runRetention()` runs the retention job. `t.tutorModel.hold(purpose)` returns a
  release function, for making something happen while the model answers. Sessions last
  30 days: a test that advances the clock further signs in again.
- Browser tests in `e2e/` cover the main path of each feature once. The e2e database
  persists between runs, so use unique addresses and keys (`Date.now()`). A spec that
  loads a programme picks a subject no other spec's programme or student uses (taken:
  maths, physique-chimie, svt, ses, hggsp, llcer, nsi, si, maths-expertes,
  maths-complementaires, biologie-ecologie). Next's route announcer has `role="alert"`:
  filter alerts by text. Call `expectAccessible(page)` from `e2e/helpers.ts` on each new
  screen; `expectVisibleFocus(locator)` asserts a focus outline; `visit(page, url)` waits
  for hydration before key presses. `e2e/accessibility.spec.ts` sorts first, so it sets
  the tutor ceiling and approves the distress wording itself.
- Before finishing: `npm run typecheck`, `npm test`, and `npm run test:e2e` all pass.

Production email goes through Brevo: `EMAIL_TRANSPORT=brevo` with `BREVO_API_KEY` and
`EMAIL_FROM` (`no-reply@ecoleonline.fr`); replies go to `CONTACT_EMAIL`.
`EMAIL_TRANSPORT=file` is for development only: production rejects it. A failed send
throws, and each caller decides what a failure stops.

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
