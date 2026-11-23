# CLAUDE.md

Terminale Générale Learning Assistant: a Next.js and Postgres web app, in French, for
students revising the bac. The Phase 1 spec is `docs/phase-1-spec.md`; tickets are GitHub
issues, sub-issues of issue 1.

## Commands

Use npm. Node 24 runs the TypeScript scripts directly.

- `npm run dev` starts the site on port 3000. Without `DATABASE_URL` it runs a local
  Postgres from the `embedded-postgres` package, stored under `.data/`, and migrates it.
  Emails land in `.outbox/emails.jsonl` and in the console.
- `npm test` runs the server tests (Vitest). One file: `npx vitest run test/sign-in.test.ts`.
- `npm run test:e2e` runs the browser tests (Playwright). It starts its own dev server
  on port 3100 with a separate database under `.data/e2e-pg`. First run:
  `npx playwright install chromium`.
- `npm run typecheck` runs `tsc --noEmit`.
- `npm run db:migrate` applies `migrations/*.sql` to `DATABASE_URL`.

Docker is not required; the tests start a real Postgres themselves. Set
`TEST_DATABASE_URL` to use an existing server.

A migration file is immutable once committed. While you are still writing one, editing
it leaves `.data/e2e-pg` out of date: delete that directory before the next e2e run.

## Maths checker

`maths-checker/` is a separate Python 3.11 service (FastAPI and SymPy) with one endpoint,
`POST /check`, that says whether two expressions are equivalent. It has its own
virtualenv, tests, Dockerfile, and README; run its tests with
`maths-checker/.venv/Scripts/python -m pytest` from inside that directory. Student
input never reaches `eval`, `sympify`, or `parse_expr`: a hand-written parser handles it.

## Architecture

- `src/server/app.ts` is the application's server interface: the `App` type, every
  result type, and `createApp`. Pages and server actions call its operations, and so do
  the tests. New behaviour goes behind this interface, never in a page.
- Each area implements its operations in its own module (`sign-in.ts`, `profile.ts`,
  `roles.ts`, `programme.ts`) as a function `xxxOperations(deps)` returning
  `Pick<App, ...>`; `createApp` spreads them together.
- `src/server/ports.ts` declares what the app needs from outside: the email sender and
  the clock. Tests fake both; `src/server/runtime.ts` wires the real ones from
  environment variables (`DATABASE_URL`, `BASE_URL`, `EMAIL_TRANSPORT`,
  `FIRST_ADMIN_EMAIL`). Add a port for every new outside dependency (the AI model, the
  maths checker), with a fake in `test/harness.ts`. Never read the system clock in
  `src/server`: use `clock.now()`.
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
- **Privacy.** Collect nothing the spec does not list. No third-party scripts, fonts,
  analytics, or trackers. No real names.
- **Accessibility.** Every input has a label; errors use `role="alert"`; state is never
  conveyed by colour alone; pages work at 375 px wide and by keyboard.
- **Pages.** Map an error reason from the query string to French text through a
  `Record` keyed by the result's reason union; never echo the query string itself.

## Testing

Work test-first: one failing test, then the code that passes it.

- Server tests call the server interface against a real Postgres database. Each test
  file has its own database, and `createTestApp` in `test/harness.ts` empties it before
  every test, so a test starts from nothing; the email sender and clock are faked (`t.emails`, `t.advance(ms)`; the fake clock starts on 18 January
  2027). `signIn(t, email)` returns a session token.
- Assert on what a student, reviewer, or admin can observe through the interface. Do
  not query tables from a test, and do not test private functions.
- Expected values come from the spec or a worked example, never from recomputing them
  the way the code does.
- Browser tests in `e2e/` cover the main path of each feature once. The e2e database
  persists between runs, so use unique addresses and keys (`Date.now()`).
- Before finishing: `npm run typecheck`, `npm test`, and `npm run test:e2e` all pass.

No production email transport exists yet. `EMAIL_TRANSPORT=file` is for development
only: in production the app rejects it, and every request fails until a real transport
is added in `src/server/runtime.ts`.

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
