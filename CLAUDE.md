# CLAUDE.md

Terminale Générale Learning Assistant: a Next.js and Postgres web app. The Phase 1 spec
is `docs/phase-1-spec.md`; tickets live in GitHub Issues.

## Commands

Use npm. Node 24 runs the TypeScript scripts directly.

- `npm run dev` starts the site on port 3000. Without `DATABASE_URL` it runs a local
  Postgres from the `embedded-postgres` package, stored under `.data/`, and migrates it.
  Sign-in emails land in `.outbox/emails.jsonl` and in the console.
- `npm test` runs the server tests (Vitest). One file: `npx vitest run test/sign-in.test.ts`.
- `npm run test:e2e` runs the browser tests (Playwright). It starts its own dev server
  on port 3100 with a separate database. First run: `npx playwright install chromium`.
- `npm run typecheck` runs `tsc --noEmit`.
- `npm run db:migrate` applies `migrations/*.sql` to `DATABASE_URL`.

Docker is not required; the tests start a real Postgres themselves. Set
`TEST_DATABASE_URL` to use an existing server.

## Maths checker

`maths-checker/` is a separate Python 3.11 service (FastAPI and SymPy) with one endpoint,
`POST /check`, that says whether two expressions are equivalent. It has its own
virtualenv, tests, Dockerfile, and README; run its tests with
`maths-checker/.venv/Scripts/python -m pytest` from inside that directory. Student
input never reaches `eval`, `sympify`, or `parse_expr`: a hand-written parser handles it.

## Architecture

- `src/server/app.ts` is the application's server interface. Pages and server actions
  call its operations, and so do the tests. New behaviour goes behind this interface.
- `src/server/ports.ts` declares what the app needs from outside: the email sender and
  the clock. Tests fake both; `src/server/runtime.ts` wires the real ones from
  environment variables (`DATABASE_URL`, `BASE_URL`, `EMAIL_TRANSPORT`,
  `FIRST_ADMIN_EMAIL`). The address in `FIRST_ADMIN_EMAIL` becomes admin when it signs
  in while no admin exists.
- `src/app/` holds the Next.js pages. They stay thin: read the session cookie, call the
  server interface, render.
- `migrations/` holds plain SQL files, applied in filename order.
- Relative imports under `src/server`, `scripts`, and `test` carry the `.ts` extension,
  so that Node can run them without a build.

## Testing

Tests call the server interface against a real Postgres database; each test gets a
fresh database from `createTestApp` in `test/harness.ts`. Assert on what a student,
reviewer, or admin can observe through the interface. Do not query tables from a test.

No production email transport exists yet. `EMAIL_TRANSPORT=file` is for development
only: in production the app rejects it, and every request fails until a real transport
is added in `src/server/runtime.ts`.

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
