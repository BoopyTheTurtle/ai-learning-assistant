# Running École Online

The owner's runbook for the one server that runs École Online (ADR 0003). Each section is a
procedure. Run the commands in Git Bash on your own machine, unless a step logs you in to
the server first; PowerShell mangles their quotes and line continuations. Replace
`<server>` with the server's address.

## What runs where

| What | Where |
|---|---|
| The files from `deploy/`, the secrets in `.env`, last night's dump in `backup/` | `/srv/ecoleonline` on the server |
| The site (`app`), the maths checker, Postgres, and Caddy, which alone faces the internet | Docker Compose, project `ecoleonline` |
| The images, built and tagged with the commit SHA on every push to `main` | GitHub's registry; each CI run's summary shows its deploy command |
| The nightly dump (00:30 UTC) and the retention job (03:00 UTC) | `/etc/cron.d/ecoleonline` |
| Every log, kept 14 days | The systemd journal |

No log line holds a token, an IP address, or a browser's name: Caddy drops them, and the app
logs errors by name and code only.

## First deploy on a fresh server

Do the owner's steps of issue 34 first: an x86 Hetzner server with backups on, the DNS
records, Brevo, and the Mistral key. `bash scripts/setup-production.sh` walks through all of
them and through steps 1 to 7 below, collecting the values in `deploy/.env.production`
(ignored by git) and uploading them as the server's `.env`; the steps below say what it
does, for a run by hand.

1. Copy the files and prepare the server:

   ```
   ssh root@<server> mkdir -p /srv/ecoleonline
   scp deploy/* root@<server>:/srv/ecoleonline/
   ssh root@<server> sh /srv/ecoleonline/bootstrap.sh
   ```

   The script refuses to run until your SSH key is in `/root/.ssh/authorized_keys`,
   because it turns password log-in off.

2. Fill in `.env` on the server: `ssh -t root@<server> nano /srv/ecoleonline/.env`.
   Generate `POSTGRES_PASSWORD` and `MATHS_CHECKER_SECRET` with `openssl rand -hex 32`. Copy
   every secret into your password manager.
3. Log the server in to the image registry with a GitHub token that can only read this
   repository's packages; paste the token when asked:

   ```
   ssh -t root@<server> docker login ghcr.io -u BoopyTheTurtle
   ```

4. In Hetzner's console, read the server's backup window. The dump in
   `/etc/cron.d/ecoleonline` must finish before it; if the window starts before 01:00 UTC,
   move the dump earlier. Otherwise a backup could keep a dump older than a deletion, and
   the notices promise that deleted data leaves the backups within 7 days.
5. Deploy the SHA from the latest green CI run on `main`:

   ```
   ssh root@<server> /srv/ecoleonline/deploy.sh <sha>
   ```

6. Check what the deploy cannot check by itself:
   - `https://ecoleonline.fr/api/sante` answers `{"database":"ok","mathsChecker":"ok"}`.
   - `ssh root@<server> "cd /srv/ecoleonline && docker compose ps --format '{{.Service}} {{.Ports}}'"`
     shows `->` on the `caddy` line only: no other service publishes a port.
   - Open a sign-in link, then run
     `ssh root@<server> "journalctl --since '-10 min' | grep -c token="`. It prints `0`.
   - `ssh root@<server> /srv/ecoleonline/backup.sh` reports a size, and
     `ssh root@<server> /srv/ecoleonline/retention.sh` prints its counts as JSON.
7. Set up the free uptime check on `https://ecoleonline.fr/api/sante`, every 5 minutes,
   alerting `admin@ecoleonline.fr`.
8. Run the restore drill below once before any tester signs up.

## Deploy, and roll back

Deploy a SHA from a green CI run on `main`:

```
ssh root@<server> /srv/ecoleonline/deploy.sh <sha>
```

The script pulls the images, applies the migrations, restarts, and waits up to two minutes
for `/api/sante` to answer 200. Only then does `.env` record the new tag. If the site does
not answer, the script starts the previous release again and exits with an error.

To roll back by hand, deploy the previous SHA the same way; `git log` or the CI history
gives it. Migrations never roll back, so each migration must leave the previous release
working: add columns and tables, and drop them only one release later.

To bring changed server files (`compose.yaml`, `Caddyfile`, `cron`, the scripts) to the
server, copy them again and rerun the bootstrap, which never overwrites `.env`:

```
scp deploy/* root@<server>:/srv/ecoleonline/
ssh root@<server> "sh /srv/ecoleonline/bootstrap.sh && cd /srv/ecoleonline && docker compose up -d"
```

## Read the logs

After a tester session, log in with `ssh root@<server>` and read the last few hours:

```
journalctl CONTAINER_NAME=ecoleonline-app-1 --since "-3 h"
journalctl CONTAINER_NAME=ecoleonline-caddy-1 --since "-3 h" | grep -v '"status":200'
journalctl CONTAINER_NAME=ecoleonline-checker-1 --since "-3 h"
journalctl -t ecoleonline-backup -t ecoleonline-retention --since "-2 days"
```

Caddy writes one JSON line per request: the method, the path without its query string, the
status, and the duration. A `502` means the app did not answer. "Database dump failed." in
the backup log means the night has no dump: the script removes the older one too, so that
no stale copy reaches the provider's backups. Find the cause the same day.

## Restore production

Restore when the database is lost or corrupt, from last night's dump. Log in with
`ssh root@<server>`, then:

1. `cd /srv/ecoleonline && docker compose stop app`
2. If the database still starts, go to step 3. If its volume is corrupt, recreate it:

   ```
   docker compose rm -sf db
   docker volume rm ecoleonline_pgdata
   docker compose up -d db
   ```

3. `docker compose exec -T db pg_restore -U app -d app --clean --if-exists < backup/latest.dump`
4. `./retention.sh` deletes again the accounts the retention rules had already removed
   since the dump.
5. `docker compose start app`, then check `https://ecoleonline.fr/api/sante`.

**Deletions since the dump come back.** An account its owner deleted after 00:30 returns
with the restore, because the app keeps no record of who deleted an account. The lawyer is
weighing a deletion log (issue 40); until then, note the restore and its time. To restore
the whole disk instead, use Hetzner's console: it brings back the server as it was at that
backup.

## The restore drill

Run it before testers arrive and again before the alpha. It proves that last night's dump
brings the site back.

1. At Hostinger, point `drill.ecoleonline.fr` at a second small x86 server, rented for an
   hour.
2. Run the first-deploy steps 1 to 3 on it with a copy of the production `.env`, changed in
   three places: `SITE_DOMAIN=drill.ecoleonline.fr`,
   `BASE_URL=https://drill.ecoleonline.fr`, and a dummy `MISTRAL_API_KEY`. Then remove its
   cron jobs, so that the copy sends no warning to a real student:
   `ssh root@<scratch> rm /etc/cron.d/ecoleonline`.
3. Deploy the SHA that production runs.
4. Copy last night's dump from server to server, and restore it with the app stopped:

   ```
   scp -3 root@<server>:/srv/ecoleonline/backup/latest.dump root@<scratch>:/srv/ecoleonline/backup/
   ssh root@<scratch> "cd /srv/ecoleonline && docker compose stop app && docker compose exec -T db pg_restore -U app -d app --clean --if-exists < backup/latest.dump && docker compose start app"
   ```

5. Open `https://drill.ecoleonline.fr/api/sante`, then sign in there with the admin address
   and open the dashboard. Its figures match production's as of last night.
6. Delete the scratch server and the `drill` DNS record.

## Rotate a secret

Change the value in `.env` and in your password manager, then restart what reads it. Run
the commands in `/srv/ecoleonline` on the server, then check `/api/sante`.

| Secret | Also do | Restart |
|---|---|---|
| `POSTGRES_PASSWORD` | Before editing `.env`: `docker compose exec db psql -U app -d app -c "alter user app password '<new>'"` | `docker compose up -d app` |
| `MATHS_CHECKER_SECRET` | | `docker compose up -d app checker` |
| `MISTRAL_API_KEY` | Revoke the old key in Mistral's console; keep the €75 cap | `docker compose up -d app` |
| `BREVO_API_KEY` | Revoke the old key in Brevo | `docker compose up -d app` |
| Registry token | Revoke the old token on GitHub; from your machine, `ssh -t root@<server> docker login ghcr.io -u BoopyTheTurtle` | none |

## When the uptime check emails

1. Open `https://ecoleonline.fr/api/sante`. The body names the part that is down. No
   answer at all points to Caddy, the server, or DNS.
2. On the server, `cd /srv/ecoleonline && docker compose ps` shows which container stopped
   or restarts in a loop; its journal (above) says why.
3. `df -h` and `free -m` rule out a full disk or memory.
4. `docker compose up -d` restarts whatever stopped. If the database will not start,
   restore production (above) rather than editing its files.
5. Note what happened and when. A breach of personal data must reach the CNIL within
   72 hours.

## Remove the testers' accounts on 17 January 2027

The alpha's dashboard must count real students only. On 17 January, remove every tester's
account and keep the staff's. Log in with `ssh root@<server>`, then:

1. List the student accounts, which before the alpha are the testers':

   ```
   cd /srv/ecoleonline
   docker compose exec db psql -U app -d app -c "select email from account where role = 'student' order by created_at"
   ```

2. Put the testers' addresses in a file, one per line: `nano testers.txt`. A file keeps them
   out of the shell's history.
3. Remove them, holding the lock that deploys and backups share, then delete the file:

   ```
   flock .lock sh -c 'docker compose run --rm --no-deps -T app node scripts/remove-accounts.ts $(cat testers.txt)'
   rm testers.txt
   ```

The script removes each named student account as a student's own deletion does, and prints
a report. Addresses under `staff` belong to reviewers or admins and stay. Check that
`notFound` and `failed` are empty; rerun the command for any address under `failed`.
