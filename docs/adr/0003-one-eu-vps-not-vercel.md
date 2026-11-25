# 0003: Host on one EU-owned VPS, not Vercel

Status: accepted by the owner on 25 November 2026.

## Context

The spec requires the app, database, and email to run in an EU region. The users are
lycée students, some possibly under 15. The owner first chose Vercel in an EU region, then
rejected a managed French platform (Clever Cloud) at €30–50 a month as too dear for a free
alpha.

The research (`docs/research/vercel-eu-hosting.md`) found Vercel lawful but the weaker
choice. Its logs, secrets, backups, and support access sit in the US, and sign-in tokens
travel in query strings that those logs record. The CNIL recommended a provider subject
only to EU law for minors' data. The EU-US Data Privacy Framework faces an appeal. The
Hobby plan would bind a volunteer, not the association. Vercel also fits the maths
checker (no Python 3.11) and the daily retention job (Cron needs a public route) badly.

## Decision

École Online runs on one small VPS from an EU-owned provider, about €5 a month. Docker
Compose holds the Next app, the maths checker, Postgres, and Caddy for https. A host cron
entry runs the retention job, and a nightly database dump feeds the provider's backups,
which keep 7 daily copies. Deleted data therefore survives up to 7 days in them, and the
privacy notices say so.

## Consequences

- The owner operates the server: automatic security updates, an uptime check, and a
  restore drill replace what a managed platform would do.
- Caddy logs paths without query strings, so sign-in tokens never reach a log.
- The maths checker stays on the internal network and still requires a shared secret,
  so a later move cannot leave it open.
- One machine is one point of failure. For 30 alpha students that is accepted;
  revisit before open sign-up.
