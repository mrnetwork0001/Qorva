# Deploying Qorva on a VPS

This puts the Qorva web app, the alerts worker (Telegram + signed webhooks) and, if you want
it, the bounty hunter on one Linux server behind Caddy with automatic HTTPS. Two ways to run
it: **Docker Compose** (recommended) or **systemd** with Node on the host. Pick one.

Everything public (network board, receipts, replay, badges, alerts) reads QoreChain testnet
and needs no keys and no QOR.

Layout used by every file in `deploy/` (including `systemd/qorva-bounty-hunter.service`):

| Path | What |
|---|---|
| `/opt/qorva` | the repository checkout, owned by the `qorva` system user |
| `/opt/qorva/.env.production` | settings and the Telegram token (chmod 600) |
| `/opt/qorva/.qorva/` | data: health board, alert store (`alerts/`), caches; git-ignored |
| `/etc/qorva/hunter.env` | bounty hunter settings and its own key, only if you run it |
| `/var/lib/qorva-hunter` | bounty hunter state (systemd route; Docker keeps it in `.qorva/hunter`) |

## What you need

| | |
|---|---|
| A VPS | Ubuntu 24.04 or Debian 12, 2 vCPU, 4 GB RAM (the Next build wants ~2 GB), 20 GB disk |
| A domain | an `A` (and `AAAA`) record for e.g. `qorva.example.com` pointing at the VPS |
| A deploy key | read-only SSH key for the private GitHub repo (step 2) |
| A Telegram bot (optional) | `@BotFather` → `/newbot` → token + username |

## 1. Provision (as root)

```bash
apt update && apt -y upgrade
apt -y install git ufw curl debian-keyring debian-archive-keyring apt-transport-https
useradd --system --home /opt/qorva --shell /usr/sbin/nologin qorva

# Firewall: SSH and HTTP(S) only. Port 3098 is never opened; Qorva listens on 127.0.0.1.
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable

# Caddy (official repo)
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt update && apt -y install caddy
```

Then **either** Docker (Compose 2.24 or newer):

```bash
curl -fsSL https://get.docker.com | sh
```

**or** Node 22 for the systemd route:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt -y install nodejs
```

## 2. Clone the private repo with a deploy key (as root)

The key stays in root's home, outside the checkout.

```bash
ssh-keygen -t ed25519 -N "" -C "qorva-vps-deploy" -f /root/.ssh/qorva_deploy
cat /root/.ssh/qorva_deploy.pub
```

GitHub → the repo → Settings → Deploy keys → Add key → paste, **leave "Allow write access" off**.

```bash
cat >> /root/.ssh/config <<'EOF'
Host github-qorva
  HostName github.com
  User git
  IdentityFile /root/.ssh/qorva_deploy
  IdentitiesOnly yes
EOF
ssh -o StrictHostKeyChecking=accept-new -T github-qorva   # prints "successfully authenticated"
git clone github-qorva:OWNER/REPO.git /opt/qorva
git config --global --add safe.directory /opt/qorva
```

## 3. Configure

```bash
cd /opt/qorva
cp deploy/env.production.example .env.production
nano .env.production        # NEXT_PUBLIC_QORVA_URL, Telegram token + username
mkdir -p .qorva
```

To show qorva-l2 on the live site, copy its **public** state from your laptop (never the full
`testnet-qorva-l2.json`, which holds the L2 and ML-KEM seeds):

```bash
# on your laptop
npm run qorva:public-state
scp .qorva/testnet-qorva-l2.public.json root@YOUR_VPS:/opt/qorva/.qorva/
```

Every variable is commented in `deploy/env.production.example`. The minimum is
`NEXT_PUBLIC_QORVA_URL=https://your.domain`. Without `TELEGRAM_BOT_TOKEN` the worker runs
webhooks only and /alerts shows a placeholder instead of the bot button.

## Sharing a server that already runs Caddy

If the server's Caddyfile has `import /etc/caddy/conf.d/*.caddy`, copy `deploy/qorva.caddy` to
`/etc/caddy/conf.d/` instead of replacing the Caddyfile, and the systemd units (which cap Qorva
at 1.2 GB RAM and one core, at low priority) instead of Docker. One trap: `caddy validate` run
as root creates `/var/log/caddy/qorva-access.log` owned by root, and the reload then fails
(Caddy keeps serving the old config). `chown caddy:caddy` that file and reload again.

## 4a. Run with Docker Compose

```bash
cd /opt/qorva
chown -R qorva:qorva /opt/qorva && chown 1000:1000 .qorva   # containers run as uid 1000
chmod 600 .env.production
docker compose --env-file .env.production -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml ps
curl -s 'http://127.0.0.1:3098/api/alerts?limit=1' | head -c 300; echo
```

Bounty hunter (optional; it stays in dry-run unless `/etc/qorva/hunter.env` turns live mode on
with the hunter's own funded key, see the header of `deploy/systemd/qorva-bounty-hunter.service`):

```bash
install -d -m 0750 /etc/qorva && install -m 0600 /dev/null /etc/qorva/hunter.env && nano /etc/qorva/hunter.env
docker compose --env-file .env.production -f deploy/docker-compose.yml --profile bounty up -d
```

## 4b. Or run with systemd

```bash
cd /opt/qorva
chown -R qorva:qorva /opt/qorva && chmod 600 .env.production
install -d -o qorva -g qorva /var/cache/qorva
sudo -u qorva env HOME=/var/cache/qorva NEXT_TELEMETRY_DISABLED=1 bash -c 'npm ci --no-audit --no-fund && npm run build'
cp deploy/systemd/qorva-web.service deploy/systemd/qorva-alerts.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now qorva-web qorva-alerts
systemctl status qorva-web qorva-alerts --no-pager
```

Bounty hunter (optional): follow the install lines at the top of
`deploy/systemd/qorva-bounty-hunter.service`, and add `HUNTER_DATA_DIR=/var/lib/qorva-hunter`
to `.env.production` so /bounties can read its state (`systemctl restart qorva-web`).

## 5. HTTPS with Caddy

```bash
cp /opt/qorva/deploy/Caddyfile /etc/caddy/Caddyfile
sed -i 's/qorva.example.com/YOUR.DOMAIN/' /etc/caddy/Caddyfile   # or set QORVA_DOMAIN for the caddy service
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
```

Open `https://YOUR.DOMAIN/alerts`. The status pill reads "Watching · checked …" once the
worker has finished its first check (about a minute).

## 6. Check the alerts worker

```bash
# Docker
docker compose -f deploy/docker-compose.yml exec alerts node_modules/.bin/tsx workers/alerts.mts --dry-run
# systemd
cd /opt/qorva && sudo -u qorva env HOME=/var/cache/qorva node node_modules/tsx/dist/cli.mjs workers/alerts.mts --dry-run
```

`--dry-run` prints what would be sent right now without sending or saving anything. On its
very first cycle the worker records what is already on chain (open challenge windows,
long-quiet rollups, historic fraud verdicts) as a baseline instead of sending it; standing
problems (a divergence, a missing anchor, a failing receipt) are sent at once.

Telegram: DM the bot `/start`, then `/watch all` or `/watch <rollup>`; `/status` answers
with the last check. In a group, add the bot and send `/watch@YourBot all`.

## Logs

```bash
docker compose -f deploy/docker-compose.yml logs -f web alerts      # Docker
journalctl -u qorva-web -u qorva-alerts -f                            # systemd
tail -f /var/log/caddy/qorva-access.log                               # proxy
```

## Update

```bash
cd /opt/qorva && git pull --ff-only && chown -R qorva:qorva /opt/qorva
# Docker (then restore the data dir owner the containers need)
chown -R 1000:1000 .qorva
docker compose --env-file .env.production -f deploy/docker-compose.yml up -d --build && docker image prune -f
# systemd
sudo -u qorva env HOME=/var/cache/qorva NEXT_TELEMETRY_DISABLED=1 bash -c 'npm ci --no-audit --no-fund && npm run build'
systemctl restart qorva-web qorva-alerts
```

## Back up the data dir

What matters is `/opt/qorva/.qorva/alerts/`: `webhooks.json` (subscriptions and their signing
secrets), `worker.json` (dedupe keys, Telegram chats, Telegram update offset, retry queue),
`feed.json`, `status.json`. Everything else in `.qorva/` is a cache that rebuilds itself;
`/var/lib/qorva-hunter` holds the hunter's decisions if you run it.

```bash
install -d -m 700 /var/backups/qorva
cat > /etc/cron.d/qorva-backup <<'EOF'
17 3 * * * root tar -C /opt/qorva -czf /var/backups/qorva/qorva-$(date +\%F).tgz .qorva/alerts && find /var/backups/qorva -name '*.tgz' -mtime +14 -delete
EOF
```

Restore: stop the services, `tar -C /opt/qorva -xzf <backup>`, give the files back to their
owner (`chown -R 1000:1000 .qorva` for Docker, `chown -R qorva:qorva .qorva` for systemd),
start again. The backup contains webhook secrets: keep it as private as `.env.production`.

## Security notes

- **Keep operator keys off the VPS.** `.env.local` on your laptop holds the operator mnemonic
  and the watcher key; nothing public needs them. Do not copy it to the server unless you
  deliberately decide to run the testnet sequencer there. `deploy/Dockerfile.dockerignore`
  keeps every `.env*` file and `.qorva/` out of the image regardless, and the alerts worker
  only ever reads `ALERTS_*`, `TELEGRAM_*` and the two `NEXT_PUBLIC_*` keys from env files.
- **POST /api/testnet refuses non-localhost hosts** (it would sign with the operator key), and
  the Caddyfile refuses it before it reaches the app. Never set `QORVA_ALLOW_REMOTE_CONTROL=1`
  on a public server.
- **Firewall:** only 22, 80 and 443 open. The app listens on `127.0.0.1:3098` (systemd) or is
  published on `127.0.0.1` only (Docker). Prefer SSH keys only (`PasswordAuthentication no`).
- **Secrets:** `.env.production` (Telegram token) is `chmod 600`; the alert store's files are
  written `0600` in a `0700` directory. The hunter's key, if any, lives only in
  `/etc/qorva/hunter.env`.
- **Webhooks and SSRF:** subscriptions accept `https://` URLs on public hosts only. The worker
  re-resolves the host on every delivery and refuses private, loopback, link-local, CGNAT and
  cloud-metadata addresses (DNS-rebinding safe), does not follow redirects and discards
  response bodies. Subscribing is same-origin only and rate limited (5 per IP per 10 min,
  60 per hour overall; 10 subscriptions per receiving host).
- **What is stored about subscribers:** Telegram: chat id, watched rollups, muted kinds, time
  of subscription (`/unwatch all` deletes it; removing the bot from a group deletes it).
  Webhooks: URL, signing secret, rollup, kinds, time of subscription, delivery health
  (consecutive failures, last error, last success). No names, e-mail addresses or IP
  addresses are stored by Qorva; client IPs are held in memory for rate limiting only, and
  appear in Caddy's access log.
