#!/bin/sh
# Nightly database dump, run by cron before the provider's daily backup. Only
# the latest dump stays on disk: with the provider's 7 daily copies, deleted
# data leaves every backup within 7 days, as the privacy notices promise.
set -eu
cd /srv/ecoleonline
# One of deploy, backup, and retention at a time.
exec 9>.lock
flock 9
umask 077
mkdir -p backup
# A failed dump removes the last one too: a stale dump would carry deleted data
# into every later provider backup. The journal shows the failure.
trap 'rm -f backup/latest.dump.tmp backup/latest.dump; echo "Database dump failed." >&2' EXIT
docker compose exec -T db pg_dump -U app -d app --format=custom > backup/latest.dump.tmp
mv backup/latest.dump.tmp backup/latest.dump
trap - EXIT
echo "Database dumped: $(wc -c < backup/latest.dump) bytes."
