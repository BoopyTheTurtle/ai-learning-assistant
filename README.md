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

The local database must be encoded in UTF8. If `npm run dev` stops and says it is not,
delete `.data/pg` (its data is lost) and start again.

## Test it

```sh
npm test              # server tests, against a real Postgres
npm run typecheck
npx playwright install chromium   # once
npm run test:e2e      # browser tests; needs the maths checker's virtualenv
```

[CLAUDE.md](CLAUDE.md) describes the architecture and the testing rules.
