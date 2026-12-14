# LAN deployment under systemd

The LAN deployment serves the site from a checkout (here `/home/techpark-9/AI_CLUB_WEBSITE`) to the campus network
and to the Wi-Fi hotspot. With the units below it runs whenever the machine is powered on: no login, terminal or
desktop session is needed, and every service comes back on its own after a crash or a reboot.

This is separate from the production layout in `deploy/systemd/*.service` (`/srv/ai-club`, user `aiclub`,
`/etc/ai-club/production.env`, Nginx), which is unchanged and still installed by `scripts/install.sh`.

## What runs

| Unit | Runs | Listens | Restart |
|---|---|---|---|
| `postgresql.service` | PostgreSQL (Ubuntu package, existing cluster and data) | 127.0.0.1:5432 | distribution default |
| `ai-club-lan-api.service` | `backend/.venv/bin/uvicorn app.main:app` | 127.0.0.1:8000 | always, every 5 s, never gives up |
| `ai-club-lan-worker.service` | `backend/.venv/bin/python -m app.workers.run` (scheduler, news, email queue, exam expiry) | — | on failure, every 10 s |
| `ai-club-lan-web.service` | `vite preview` of the built `frontend/dist`, proxying `/api` to the API | 0.0.0.0:5175 | always, every 5 s |
| `ai-club-lan.target` | groups the three; enabled in `multi-user.target` | | |

- **User**: the owner of the checkout (`techpark-9`), never root.
- **Configuration**: `ENV_FILE=<checkout>/.env.development`, as before. Not copied anywhere, not committed.
- **Database first**: the API and the worker start after `postgresql.service` and run `scripts/lan-wait-db.sh`
  before starting: it waits up to 120 s until PostgreSQL accepts the application's own connection.
- **No duplicates**: systemd runs one copy of each unit; the API and web units refuse to start while another process
  holds their port, and `lan-redeploy.sh` refuses to run beside a terminal-launched copy.
- **Boot does nothing else**: no build, no migration, no `git pull`, no `uv sync`. A reboot starts exactly the code,
  virtualenv and build that were last deployed. (`ai-club-deploy.timer`, which pulled from GitHub, stays disabled;
  the installer warns if it is ever enabled.)
- **Logs**: the systemd journal (`SyslogIdentifier` `ai-club-lan-api`, `-worker`, `-web`).

Unit templates live in `deploy/systemd/lan/` with `@REPO_ROOT@`, `@SERVICE_USER@`, `@ENV_FILE@`, port and Node
placeholders; the installer renders them into `/etc/systemd/system/`. Edit the templates, not the installed copies.

## Install (once, and after changing a template)

```bash
sudo scripts/lan-systemd-install.sh --start
```

1. Checks the virtualenv, `frontend/node_modules`, `frontend/dist` and the environment file.
2. Installs the four units and `/etc/sudoers.d/ai-club-lan`, which lets the checkout owner run only
   `systemctl start|stop|restart|reset-failed` on these four units without a password (used by `lan-redeploy.sh`).
3. Enables `postgresql.service` and `ai-club-lan.target` at boot.
4. Sets the NetworkManager profile `Hotspot` (access point) to connect automatically at boot with priority 100,
   so it wins over the saved Wi-Fi client networks on the same card. Other name: `--hotspot NAME`; skip: `--no-hotspot`.
5. With `--start`: refuses while an assessment attempt is in progress (unless `--force`), stops the copies started
   from a terminal (only processes of this checkout), starts the target and waits for the API and the web proxy.

Without `--start` it only installs and enables; the services then start at the next boot.
`sudo scripts/lan-systemd-install.sh --uninstall` removes the units and the sudoers rule (data is left alone).

## Day-to-day commands

```bash
scripts/lan-service.sh status            # unit states, enabled at boot, readiness on every LAN address
scripts/lan-service.sh check             # readiness only; non-zero exit when something is unreachable
scripts/lan-service.sh logs [api|worker|web] [-f]
scripts/lan-service.sh restart [api|worker|web]   # refused during an assessment attempt unless --force
scripts/lan-service.sh stop [api|worker|web]      # same guard
scripts/lan-service.sh start [api|worker|web]
```

Plain systemd equivalents:

```bash
systemctl status ai-club-lan.target ai-club-lan-api ai-club-lan-worker ai-club-lan-web
sudo systemctl restart ai-club-lan-api.service
journalctl -u ai-club-lan-api -u ai-club-lan-worker -u ai-club-lan-web -f
journalctl -u ai-club-lan-api -b            # since this boot
systemctl is-enabled ai-club-lan.target postgresql.service
nmcli -f NAME,DEVICE,AUTOCONNECT,AUTOCONNECT-PRIORITY connection show
```

Do not start the site from a terminal (`npm run preview`, `uv run uvicorn …`, `scripts/start.sh`) while the units
run: the ports are taken, and the units would fail to restart while a terminal copy holds them.

## Updating the site

```bash
git pull                              # deliberately, after the change is tested
scripts/lan-redeploy.sh               # dry run: attempts in progress, revisions, processes
scripts/lan-redeploy.sh --yes         # build beside the live site, backup + migrate if needed, swap, restart
```

With the units installed, `lan-redeploy.sh` stops and starts them through `systemctl` (web, worker, API stopped;
API started and ready, then worker, then web) instead of launching processes itself, and rolls the frontend back
by restarting `ai-club-lan-web` on the previous build. It still refuses to run while an attempt is in progress.

If dependencies changed, run `uv sync --locked` in `backend/` and `npm ci` in `frontend/` before the redeploy.

## Addresses

| Network | Interface | URL |
|---|---|---|
| Ethernet (campus LAN) | `enp131s0` | http://192.168.76.17:5175 |
| Wi-Fi hotspot | `wlp130s0f0` (profile `Hotspot`, shared IPv4) | http://10.42.0.1:5175 |

The web unit binds `0.0.0.0`, so it answers on whichever addresses the interfaces have; `lan-service.sh check`
tests each one. If the Ethernet address changes (DHCP), add the new origin to `ALLOWED_ORIGINS` in
`.env.development` and `sudo systemctl restart ai-club-lan-api`.

## Troubleshooting

| Symptom | Check |
|---|---|
| Unit in `activating (auto-restart)` | `journalctl -u <unit> -n 50`; an `ExecStartPre` message names the cause (database not ready, port in use, no build) |
| "port … already in use by a process outside this unit" | `ss -ltnp 'sport = :8000'` / `:5175`; stop the terminal copy, then `scripts/lan-service.sh start` |
| Hotspot not up after boot | `nmcli connection show Hotspot`; `sudo nmcli connection up Hotspot` |
| Site works locally but not from a phone | `sudo ufw status` (allow `5175/tcp` if active); the phone must be on the hotspot or the campus LAN |
