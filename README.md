# AI CLUB — PostgreSQL website

Sri Shakthi AI Club member platform. React/Vite frontend, Express/Node.js API, and PostgreSQL storage. Students and administrators use one Login page; server-side roles control workspace access. No MongoDB server is required.

## 1. Prerequisites

- Git (Git LFS is optional for the original high-resolution media).
- Node.js 22.12 or later and npm.
- PostgreSQL 16 installed and running locally.
- A new authorized local database for synthetic demonstration data.

## 2. Clone MAIN

```sh
git clone --branch main https://github.com/kruthikpranavtr/DRAFT_AI_CLUB_WEBSITE.git
cd DRAFT_AI_CLUB_WEBSITE
npm ci
```

If you already have a clean checkout, preserve any local edits before updating:

```sh
git switch main
git pull --ff-only origin main
npm ci
```

## 3. Create a local PostgreSQL database

Open psql as your authorized local PostgreSQL administrator and run:

```sql
CREATE ROLE aiclub_app LOGIN;
\password aiclub_app
CREATE DATABASE aiclub_demo OWNER aiclub_app;
```

The password prompt is interactive. Choose your own strong local database password. Do not put actual passwords in Git, terminal command history or team chat. Use a unique database for each teammate.

## 4. Configure the application

On Windows PowerShell:

```powershell
Copy-Item .env.example .env.development
notepad .env.development
```

On macOS/Linux:

```sh
cp .env.example .env.development
```

Fill in these keys in the ignored local file:

| Key | What to enter |
| --- | --- |
| DATABASE_URL | Your local PostgreSQL connection URL for aiclub_demo, with the database role and its own password. URL-encode special characters. |
| DATABASE_SSL | false for local loopback development only |
| ADMIN_BOOTSTRAP_ID | admin@001 (or your approved demo identifier) |
| ADMIN_BOOTSTRAP_EMAIL | A separate valid administrator email |
| ADMIN_BOOTSTRAP_PASSWORD | A private temporary password of your choice |
| AI_CLUB_DEMO_MODE | 1 for a loopback-only local demo |

Do not share your .env.development or reuse a real examination database. All credential placeholders in .env.example are blank.

## 5. Initialize and run

```sh
npm run db:pg:migrate
npm run dev
```

The first startup creates the administrator through the PostgreSQL seed; repeated startup preserves the same compatible identity and does not reset its changed password. Open http://127.0.0.1:5174/ and select Login. API: http://127.0.0.1:3002. Sign in with your local administrator credentials and complete the required first-login password change. Afterwards remove the temporary bootstrap password from .env.development, while retaining the administrator ID and email.

Stop both local servers with Ctrl+C. After future pulls, back up your local database, review migration changes, run the migration command and restart.

## 6. How to use the website

1. Administrator: sign in, change the temporary password, and open the dashboard.
2. Student management: create synthetic student accounts manually or import a CSV/XLSX roster using the download template. Review the preview, resolve duplicate IDs and confirm import. Treat exported temporary credentials as private. The current bulk import derives the temporary password from the student name; this is a demo-only weakness requiring remediation before real student use. For manual account creation, supply a unique strong temporary password.
3. Assessment management: create a question bank, choose question types and scoring, configure timing and assignment, then publish to the intended synthetic students.
4. Student: sign in using the assigned roll number and local temporary password, change the password as required, open the assigned assessment and start the attempt.
5. Answer questions, review saved answers, and submit before the deadline. Do not use real examination records for testing.
6. Administrator: review/evaluate submissions, publish results, and inspect analytics. Students see published results through their own workspace.
7. Community, notifications, news and gallery/CMS are retained in the application; complete acceptance across these modules remains pending.

## 7. Project structure and documentation

- src/ — React pages, components and role workspaces.
- server/index.js — actual application entry point.
- server/pg.js — PostgreSQL connection and transactions.
- server/migrations/pg/ — PostgreSQL migrations 001–009.
- [INSTALLATION_GUIDE.md](INSTALLATION_GUIDE.md) — installation.
- [POSTGRESQL_SETUP.md](POSTGRESQL_SETUP.md) — database setup.
- [ADMIN_LOGIN_SETUP.md](ADMIN_LOGIN_SETUP.md) — first login.
- [SENIOR_HANDOVER.md](SENIOR_HANDOVER.md) — demonstration.
- [TESTING_REPORT.md](TESTING_REPORT.md) — evidence and limitations.
- [DEPLOYMENT.md](DEPLOYMENT.md) — deployment restrictions.

## 8. Build and checks

```sh
npm run build
npm run lint
npm test
```

The full npm test suite has not been newly qualified. For the selected verified portable checks, run npm test -- test/public-auth-navigation.test.js test/pg-migration-readiness.test.js. The npm test runner creates an isolated embedded PostgreSQL-compatible database; it is not a native PostgreSQL performance qualification. Native QA evidence is separate and was run on disposable PostgreSQL 16.16 clusters. Never point integration tests at a real database.

This is a source-only team demonstration release. Automatic Vercel deployment from main is disabled in vercel.json pending verification of the live backend. Do not use it for a real examination or deploy it until the remaining security, persistence, IT and performance gates pass.
