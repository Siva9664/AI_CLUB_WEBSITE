# SIET AI Club — website and assessment platform

The website of the **SIET AI Club** (Sri Shakthi Institute of Engineering and Technology, Coimbatore), with a
student portal, an administrator portal and an online assessment system for timed examinations.

## What it does

- **Public website**: club news (collected automatically every day), daily, weekly and monthly technology reports
  with numbered sources ([docs/NEWS_REPORTS.md](docs/NEWS_REPORTS.md)), events, projects, gallery, team.
- **Student portal**: sign in, take assessments, see results that administrators have released.
- **Administrator portal**: students, question banks, assessments, live monitoring, results, exports,
  website content, news, backups.
- **Assessments**: question banks with difficulty levels, random or fixed question sets, a rotating 6-digit
  access code, a timer, answers saved automatically, automatic grading plus manual grading where needed.

There is no public sign-up. Administrators create the student accounts (one by one or from a CSV/Excel file),
and every new account changes its temporary password at the first sign-in.

## Install on a server (Ubuntu 24.04)

You need Node.js 22 or newer on the server first (Ubuntu's own version is too old; see
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)). Then one command does everything else:

```bash
sudo git clone https://github.com/Siva9664/AI_CLUB_WEBSITE.git /opt/ai-club-src
cd /opt/ai-club-src
sudo scripts/install.sh --db-name aiclub_assessment_db --dry-run   # 1. see what it will do
sudo scripts/install.sh --db-name aiclub_assessment_db             # 2. install
```

It installs PostgreSQL and Nginx, creates a **new** database, creates all tables, asks you for the first
administrator's ID, email, name and password, starts the services and checks that everything works. At the
end it prints the address to open. Running it again is safe: finished steps are skipped and nothing is
overwritten.

Without a domain the site is for the campus network only (HTTP). For public access use HTTPS:
add `--domain club.example.org --email you@example.org`.

### After installation

| I want to… | Command |
|---|---|
| see if everything is running | `scripts/status.sh` |
| start / stop / restart | `scripts/start.sh`, `scripts/stop.sh`, `scripts/restart.sh` |
| install a new version | `sudo scripts/deploy.sh --ref origin/main --execute --confirm-production` |
| take a backup | the **Backup and Restore** page in the administrator portal, or `scripts/backup.sh` |
| read the logs | `scripts/logs.sh` |
| reset a lost administrator password | see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#lost-super-administrator-password) |

The services start by themselves when the server boots. `deploy.sh` backs up the database before every update
and goes back to the previous version automatically if the new one does not start. Do not update during an
examination.

## Run it on your own computer (development)

Requirements: Node.js 22.12+, Python 3.12 with [uv](https://docs.astral.sh/uv/), PostgreSQL 16+.

```bash
cp .env.example .env.development   # then set DATABASE_URL and SESSION_SECRET (at least 32 characters)
scripts/setup.sh                   # install everything and a separate test database
scripts/setup.sh --migrate         # create or upgrade the tables (takes a backup first)
uv --directory backend run python -m app.cli create-super-admin --member-id ADMIN-01 --email you@example.org --name "Your Name"
scripts/start.sh                   # then open http://127.0.0.1:5174
```

`scripts/stop.sh` stops it. Settings are explained in [.env.example](.env.example).

## Tests

```bash
scripts/test.sh           # everything except the slow and browser tests
scripts/test.sh --quick   # faster: no production build and no audits
scripts/test.sh --all     # also the slow tests and the browser tests
```

Tests use their own PostgreSQL on port 5434 and never touch the real database. GitHub runs the same checks
on every push to `main` (it never deploys anything).

## Where things are

| Folder | What is inside |
|---|---|
| `frontend/` | the website and both portals (React, Vite, Tailwind) |
| `backend/` | the API (FastAPI, PostgreSQL, Alembic migrations) |
| `scripts/` | setup, start, stop, deploy, backup and other scripts ([docs/SCRIPTS.md](docs/SCRIPTS.md)) |
| `deploy/` | Nginx and systemd files for Ubuntu |
| `tests/load/` | the load test for many students at once |
| `docs/` | all guides ([docs/README.md](docs/README.md)) |

How it fits together: **browser → Nginx → FastAPI → PostgreSQL**, plus a background worker for email, the daily
news, technology report drafts and clean-up.

## Safety rules

- Passwords, keys and the database password live only in the env file on the server
  (`/etc/ai-club/production.env`) and are never committed.
- Uploaded files are private and are never served directly.
- Students never receive correct answers or marks before an administrator releases the results.

## More information

- Server installation in detail: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (Windows: [docs/WINDOWS_DEPLOYMENT.md](docs/WINDOWS_DEPLOYMENT.md))
- How many students it handles: [docs/PERFORMANCE_REPORT.md](docs/PERFORMANCE_REPORT.md)
- What has been verified and what is still open: [ACCEPTANCE_REPORT.md](ACCEPTANCE_REPORT.md)
- What changed: [docs/CHANGELOG.md](docs/CHANGELOG.md)
