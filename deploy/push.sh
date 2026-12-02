#!/usr/bin/env bash
# From the laptop (Git Bash): copy the latest commit and the local secrets to the server, then install or update.
#   bash deploy/push.sh <public-ip> <path-to-key.pem>
# Secrets go straight from this laptop to the server over SSH: .env, data/.mail.json (the mailbox and test inbox)
# and the line manager's email from the local database. Nothing secret is in git.
set -euo pipefail
IP="${1:?usage: push.sh <public-ip> <key.pem>}"
KEY="${2:?usage: push.sh <public-ip> <key.pem>}"
cd "$(dirname "$0")/.."
OPTS=(-i "$KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20)
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

git archive --format=tar.gz -o "$TMP/replenish.tgz" HEAD
cp .env "$TMP/replenish.env"
[ -f data/.mail.json ] && cp data/.mail.json "$TMP/replenish.mail.json"
python -c "
import sqlite3
r = sqlite3.connect('data/app.db').execute(\"select email from users where username='manager'\").fetchone()
open(r'$TMP/replenish.manager', 'w').write((r or [''])[0] or '')
" 2>/dev/null || true

scp "${OPTS[@]}" "$TMP"/replenish.* "ubuntu@$IP:/tmp/"
ssh "${OPTS[@]}" "ubuntu@$IP" "sudo mkdir -p /opt/replenish && sudo tar -xzf /tmp/replenish.tgz -C /opt/replenish \
  && rm /tmp/replenish.tgz && sudo bash /opt/replenish/deploy/setup.sh $IP"
