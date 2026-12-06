#!/usr/bin/env bash
# Hoomie on an Oracle Cloud "Always Free" Ubuntu server
# Installs: Node 22 + Hoomie (systemd), Caddy (HTTPS for app.hoomie.in / hoomie.in), coturn (TURN for video calls)
# and an auto-update timer that pulls new commits from GitHub every 3 minutes.
# Run:  curl -fsSL https://raw.githubusercontent.com/pharmamarketinghub-hue/milan/main/tools/oracle-setup.sh | sudo bash
set -euo pipefail
REPO=https://github.com/pharmamarketinghub-hue/milan.git
DIR=/opt/hoomie
ENVF=/etc/hoomie.env
DOMAINS="${DOMAINS:-app.hoomie.in, hoomie.in, www.hoomie.in}"
export DEBIAN_FRONTEND=noninteractive

echo "==> Packages"
apt-get update -y
apt-get install -y curl git ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https iptables-persistent coturn
if ! command -v node >/dev/null || ! node -v | grep -q '^v2[2-9]'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

echo "==> App"
if [ -d "$DIR/.git" ]; then git -C "$DIR" pull --ff-only; else git clone --depth 1 "$REPO" "$DIR"; fi
cd "$DIR" && npm install --omit=dev --no-audit --no-fund
id hoomie >/dev/null 2>&1 || useradd -r -s /usr/sbin/nologin -d "$DIR" hoomie
mkdir -p "$DIR/data" && chown -R hoomie:hoomie "$DIR"

PUB_IP=$(curl -fsS https://api.ipify.org || curl -fsS ifconfig.me)
PRIV_IP=$(hostname -I | awk '{print $1}')

echo "==> Settings"
if [ ! -f "$ENVF" ]; then
  echo "Paste the values from Render > Environment (input is hidden):"
  read -rsp "MONGODB_URI: " MURI </dev/tty; echo
  read -rsp "MONGODB_PASSWORD (Enter if none): " MPW </dev/tty; echo
  TSECRET=$(openssl rand -hex 24)
  umask 077
  cat > "$ENVF" <<EOF
PORT=3000
NODE_ENV=production
MONGODB_URI=$MURI
MONGODB_PASSWORD=$MPW
ADSENSE_CLIENT=ca-pub-9915036948632001
TURN_SECRET=$TSECRET
TURN_URLS=turn:$PUB_IP:3478?transport=udp,turn:$PUB_IP:3478?transport=tcp
EOF
  chmod 600 "$ENVF"
fi
TSECRET=$(grep '^TURN_SECRET=' "$ENVF" | cut -d= -f2)

cat > /etc/systemd/system/hoomie.service <<EOF
[Unit]
Description=Hoomie
After=network-online.target
[Service]
User=hoomie
WorkingDirectory=$DIR
EnvironmentFile=$ENVF
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3
LimitNOFILE=65535
[Install]
WantedBy=multi-user.target
EOF

# Auto-deploy: pull from GitHub every 3 minutes, restart only when something changed
cat > /usr/local/bin/hoomie-update <<EOF
#!/usr/bin/env bash
cd $DIR || exit 0
OLD=\$(git rev-parse HEAD)
git fetch -q --depth 1 origin main && git reset -q --hard origin/main
NEW=\$(git rev-parse HEAD)
if [ "\$OLD" != "\$NEW" ]; then
  if git diff --name-only \$OLD \$NEW | grep -q 'package'; then npm install --omit=dev --no-audit --no-fund; fi
  chown -R hoomie:hoomie $DIR
  systemctl restart hoomie
  echo "updated \$OLD -> \$NEW"
fi
EOF
chmod +x /usr/local/bin/hoomie-update
cat > /etc/systemd/system/hoomie-update.service <<EOF
[Unit]
Description=Pull Hoomie from GitHub
[Service]
Type=oneshot
ExecStart=/usr/local/bin/hoomie-update
EOF
cat > /etc/systemd/system/hoomie-update.timer <<EOF
[Unit]
Description=Pull Hoomie every 3 minutes
[Timer]
OnBootSec=2min
OnUnitActiveSec=3min
[Install]
WantedBy=timers.target
EOF

echo "==> HTTPS (Caddy)"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAINS {
  encode gzip
  reverse_proxy 127.0.0.1:3000
}
# plain-HTTP test address until DNS points here
http://$PUB_IP {
  reverse_proxy 127.0.0.1:3000
}
EOF

echo "==> TURN (coturn)"
cat > /etc/turnserver.conf <<EOF
listening-port=3478
listening-ip=$PRIV_IP
relay-ip=$PRIV_IP
external-ip=$PUB_IP/$PRIV_IP
min-port=49160
max-port=49999
use-auth-secret
static-auth-secret=$TSECRET
realm=hoomie.in
fingerprint
no-cli
no-multicast-peers
no-tlsv1
no-tlsv1_1
total-quota=300
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
EOF
sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn 2>/dev/null || true

echo "==> Firewall (Ubuntu image blocks everything but SSH)"
for p in 80 443 3478; do iptables -C INPUT -p tcp --dport $p -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport $p -j ACCEPT; done
iptables -C INPUT -p udp --dport 3478 -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p udp --dport 3478 -j ACCEPT
iptables -C INPUT -p udp --dport 49160:49999 -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p udp --dport 49160:49999 -j ACCEPT
netfilter-persistent save

systemctl daemon-reload
systemctl enable --now hoomie hoomie-update.timer coturn
systemctl restart coturn caddy hoomie
sleep 3
echo
echo "==> Done"
curl -fsS http://127.0.0.1:3000/health && echo
echo "Public IP: $PUB_IP"
echo "Next: point app.hoomie.in, hoomie.in and www.hoomie.in (A records) to $PUB_IP"
