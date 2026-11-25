#!/bin/sh
# The daily retention job (scripts/retention.ts), run by cron in a one-off
# container of the deployed image. It prints its counts as JSON, and one
# stderr line when a warning or a deletion failed.
set -eu
cd /srv/ecoleonline
# One of deploy, backup, and retention at a time.
exec 9>.lock
flock 9
docker compose run --rm --no-deps -T app node scripts/retention.ts
