#!/usr/bin/env bash
# Install or update Replenish on an Ubuntu 24.04 server (AWS EC2 or Lightsail). Run by deploy/push.sh:
#   sudo bash /opt/replenish/deploy/setup.sh <public-ip>
# The site is served at https://<ip-with-dashes>.sslip.io (a free name for the IP, so Caddy can get a certificate)
# and at http://<ip>. Secrets (.env, the mailbox settings) are copied from the laptop by push.sh, never from git.
set -euo pipefail
IP="${1:?usage: setup.sh <public-ip>}"
APP=/opt/replenish
RUN_AS=ubuntu
HOST="$(echo "$IP" | tr . -).sslip.io"
export DEBIAN_FRONTEND=noninteractive

# swap, so `next build` and pandas fit on a 1-2 GB machine
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile
  grep -q /swapfile /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

apt-get update -qq
apt-get install -y -qq python3 python3-venv curl xz-utils gnupg debian-keyring debian-archive-keyring \
  apt-transport-https sqlite3 >/dev/null

# Node 22 from nodejs.org, checksum-verified
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  case "$(uname -m)" in x86_64) a=x64 ;; aarch64) a=arm64 ;; *) echo "unsupported CPU"; exit 1 ;; esac
  base=https://nodejs.org/dist/latest-v22.x
  sums="$(curl -fsSL "$base/SHASUMS256.txt")"
  f="$(echo "$sums" | awk -v s="linux-$a.tar.xz" '$2 ~ s"$" {print $2}')"
  cd /tmp && curl -fsSLO "$base/$f" && echo "$sums" | grep " $f\$" | sha256sum -c - >/dev/null
  tar -xJf "/tmp/$f" -C /usr/local --strip-components=1 && rm "/tmp/$f"
fi

# Caddy (HTTPS in front of the app), from its official apt repository
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --batch --yes --dearmor \
    -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi

# secrets copied from the laptop
mkdir -p "$APP/data"
[ -f /tmp/replenish.env ] && install -m 600 /tmp/replenish.env "$APP/.env" && rm /tmp/replenish.env
# the mailbox is copied only on the first install: the website can then get its own mailbox (Settings → Email),
# and later updates keep it instead of putting the laptop's back
if [ -f /tmp/replenish.mail.json ]; then
  [ -f "$APP/data/.mail.json" ] || install -m 600 /tmp/replenish.mail.json "$APP/data/.mail.json"
  rm /tmp/replenish.mail.json
fi
[ -f /tmp/replenish.manager ] && MANAGER_EMAIL="$(cat /tmp/replenish.manager)" && rm /tmp/replenish.manager
if [ ! -f "$APP/deploy.env" ]; then
  printf 'APP_SECRET=%s\n' "$(head -c 32 /dev/urandom | base64 | tr -d '=+/\n')" > "$APP/deploy.env"
fi
sed -i '/^APP_URL=/d' "$APP/deploy.env" && echo "APP_URL=https://$HOST" >> "$APP/deploy.env"
chmod 600 "$APP/deploy.env"
chown -R "$RUN_AS:$RUN_AS" "$APP"

# Python packages (Streamlit is only for the old UI, not needed here)
sudo -u "$RUN_AS" bash -c "cd $APP && { [ -d .venv ] || python3 -m venv .venv; } && .venv/bin/pip install -q --upgrade pip \
  && grep -v '^streamlit' requirements.txt > /tmp/req.txt && .venv/bin/pip install -q -r /tmp/req.txt"

# web app (the browser calls /api on the same origin; Next forwards it to the API on 127.0.0.1:8000)
sudo -u "$RUN_AS" bash -c "cd $APP/web && npm ci --no-audit --no-fund --loglevel=error && NEXT_TELEMETRY_DISABLED=1 npm run build"

cat > /etc/systemd/system/replenish-api.service <<EOF
[Unit]
Description=Replenish API
After=network-online.target
[Service]
User=$RUN_AS
WorkingDirectory=$APP
EnvironmentFile=$APP/deploy.env
ExecStart=$APP/.venv/bin/uvicorn api.main:app --host 127.0.0.1 --port 8000
Restart=always
[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/replenish-web.service <<EOF
[Unit]
Description=Replenish web
After=replenish-api.service
[Service]
User=$RUN_AS
WorkingDirectory=$APP/web
Environment=NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
ExecStart=/usr/local/bin/node $APP/web/node_modules/next/dist/bin/next start -p 3000 -H 127.0.0.1
Restart=always
[Install]
WantedBy=multi-user.target
EOF

cat > /etc/caddy/Caddyfile <<EOF
$HOST {
	encode gzip
	reverse_proxy 127.0.0.1:3000
}
http://$IP {
	encode gzip
	reverse_proxy 127.0.0.1:3000
}
EOF

systemctl daemon-reload
systemctl enable -q replenish-api replenish-web
systemctl restart replenish-api replenish-web
systemctl reload caddy || systemctl restart caddy

# first start: the demo accounts (one click on the sign-in page, so no passwords to hand out)
sudo -u "$RUN_AS" env MANAGER_EMAIL="${MANAGER_EMAIL:-}" PYTHONPATH="$APP" bash -c "cd $APP && .venv/bin/python deploy/init_db.py"

for i in $(seq 1 60); do curl -fs -o /dev/null http://127.0.0.1:3000/login && break; sleep 2; done
echo "Replenish is up: https://$HOST  (or http://$IP)"
