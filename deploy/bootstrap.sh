#!/bin/sh
# Prepares a fresh Ubuntu 24.04 server for École Online (ADR 0003). Run once as
# root, after copying this directory to /srv/ecoleonline:
#
#   ssh root@<server> mkdir -p /srv/ecoleonline
#   scp deploy/* root@<server>:/srv/ecoleonline/
#   ssh root@<server> sh /srv/ecoleonline/bootstrap.sh
#
# The same two copy commands bring later changes to these files. Running this
# script again does no harm: each step checks or overwrites its own file, and
# .env is never overwritten.
set -eu

[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }
. /etc/os-release
[ "$ID" = ubuntu ] || { echo "Written for Ubuntu; this is $ID." >&2; exit 1; }
cd /srv/ecoleonline

# Password log-in goes off below, so a key must already let the owner in.
if [ ! -s /root/.ssh/authorized_keys ]; then
  echo "No key in /root/.ssh/authorized_keys: add the owner's key first." >&2
  exit 1
fi

echo "== Packages and automatic security updates"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
# Keep the installed configuration files: no prompt can stop the script.
apt-get -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold upgrade -yq
apt-get -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold \
  install -yq docker.io docker-compose-v2 ufw unattended-upgrades
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
systemctl enable --now docker unattended-upgrades

echo "== SSH: keys only"
cat > /etc/ssh/sshd_config.d/10-ecoleonline.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF
sshd -t
systemctl reload ssh

echo "== Firewall: SSH, HTTP, HTTPS"
# Docker writes its own rules for published ports; only Caddy publishes any.
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

echo "== Logs: 14 days in the journal"
mkdir -p /etc/systemd/journald.conf.d
cat > /etc/systemd/journald.conf.d/ecoleonline.conf <<'EOF'
[Journal]
MaxRetentionSec=14day
MaxFileSec=1day
EOF
systemctl restart systemd-journald
# rsyslog would copy the journal into /var/log/syslog, kept four weeks.
if dpkg -s rsyslog >/dev/null 2>&1; then
  apt-get purge -yq rsyslog
  rm -f /var/log/syslog*
fi

echo "== Scheduled jobs"
chmod 700 /srv/ecoleonline/*.sh
install -m 644 /srv/ecoleonline/cron /etc/cron.d/ecoleonline

echo "== Secrets"
chmod 700 /srv/ecoleonline
if [ ! -f .env ]; then
  install -m 600 env.example .env
  echo "Created /srv/ecoleonline/.env from env.example: fill in every value."
fi
chmod 600 .env
mkdir -p backup
chmod 700 backup

echo "Done. Next: fill in .env, log in to the image registry, and deploy (docs/operations.md)."
