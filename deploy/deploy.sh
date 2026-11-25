#!/bin/sh
# Deploys one image tag (the commit SHA that CI built) on the server:
#
#   ssh root@<server> /srv/ecoleonline/deploy.sh <tag>
#
# Pulls the images, applies the migrations, restarts, and waits for
# /api/sante to answer 200. Only then does .env record the new tag, which the
# cron jobs and the next deploy read; otherwise the previous release comes
# back. Migrations only move forward: a rollback keeps the new schema, so
# every migration must leave the previous release working.
set -eu
cd /srv/ecoleonline
# One of deploy, backup, and retention at a time.
exec 9>.lock
flock 9

new=${1:?usage: deploy.sh <tag>}
case $new in
  *[!0-9a-f]*) echo "A tag is a commit SHA: lower-case hex only." >&2; exit 2 ;;
esac
old=$(sed -n 's/^TAG=//p' .env)

record_tag() {
  if grep -q '^TAG=' .env; then
    sed -i "s/^TAG=.*/TAG=$1/" .env
  else
    echo "TAG=$1" >> .env
  fi
}

# The site's own health route, asked from inside the app container.
healthy() {
  docker compose exec -T app node -e \
    "fetch('http://127.0.0.1:3000/api/sante').then(r => process.exit(r.status === 200 ? 0 : 1), () => process.exit(1))" \
    2>/dev/null
}

wait_healthy() {
  tries=0
  while [ "$tries" -lt 30 ]; do
    if healthy; then return 0; fi
    tries=$((tries + 1))
    sleep 4
  done
  return 1
}

# The new tag goes through the environment, which wins over .env, until the
# release proves itself. A failed pull or migration stops here, with .env and
# the running containers still on the previous release.
TAG=$new docker compose pull app checker
TAG=$new docker compose up -d db checker
TAG=$new docker compose run --rm app node scripts/migrate.ts
TAG=$new docker compose up -d --remove-orphans

if wait_healthy; then
  record_tag "$new"
  echo "Deployed $new."
  exit 0
fi

echo "/api/sante did not answer 200 within two minutes." >&2
if [ -z "$old" ]; then
  echo "No earlier release to go back to: $new stays up." >&2
  exit 1
fi
echo "Going back to $old." >&2
docker compose up -d --remove-orphans
if wait_healthy; then
  echo "Back on $old." >&2
else
  echo "$old does not answer either: see docs/operations.md." >&2
fi
exit 1
