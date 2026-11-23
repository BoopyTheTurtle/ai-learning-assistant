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

## Test it

```sh
npm test              # server tests, against a real Postgres
npm run typecheck
npx playwright install chromium   # once
npm run test:e2e      # browser tests
```

[CLAUDE.md](CLAUDE.md) describes the architecture and the testing rules.
