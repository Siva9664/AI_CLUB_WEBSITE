# Google Sheets backup sync

A one-way, read-only mirror of the member directory (students and staff) into a private Google Sheet. The database stays the source of truth; the sheet is a convenience backup. Real-data sync stays disabled until institutional approval is given.

## Setup

1. In Google Cloud, create a project, enable the Google Sheets API and create a service account. Create a JSON key for it.
2. Create a private spreadsheet with a tab named `Members` (or choose another name via `GOOGLE_SHEETS_WORKSHEET`). Share it with the service account's email address as Editor. Do not share it with anyone else beyond approved administrators.
3. Store the key on the server, never in the repository:

   ```
   sudo install -m 640 -o root -g aiclub key.json /etc/ai-club/google-service-account.json
   ```

4. Set these variables in `/etc/ai-club/production.env`:

   ```
   GOOGLE_SHEETS_ENABLED=true
   GOOGLE_SHEETS_SPREADSHEET_ID=<id from the sheet URL>
   GOOGLE_SHEETS_WORKSHEET=Members
   GOOGLE_SERVICE_ACCOUNT_FILE=/etc/ai-club/google-service-account.json
   ```

   `GOOGLE_SERVICE_ACCOUNT_FILE` is a path; the key content is never placed in the environment.
5. Restart the API and worker services. Apply migrations first (`alembic upgrade head`, revision `0007_sheets_sync`).

Sync runs only when `GOOGLE_SHEETS_ENABLED` is true, the spreadsheet ID is set and the key file exists. Otherwise the status endpoint reports `disabled` or `not configured` and lists the missing variable names (never values).

Do not enable this with real member data until the institution has approved it.

## What is synced

One row per user, keyed by `member_id`: `member_id`, `register_number`, `name`, `email`, `role`, `department`, `academic_year`, `batch`, `section`, `groups`, `status`, `updated_at`. Cells are written as raw text, so values beginning with `=` are never evaluated as formulas.

## What is never synced

Passwords, password hashes, tokens, sessions, exam answers, access codes, permissions lists and any other credential. A test fails if a forbidden column name is added to the export.

## Schedule

- Incremental sync every 5 minutes (worker job `sheets.incremental`): only rows whose content hash changed are sent.
- Full reconciliation daily at 03:00 IST (`sheets.reconcile`): the worksheet is cleared and rewritten from the database, which also removes rows for deleted users.
- Requests time out after 20 seconds; 429 and 5xx responses are retried up to 3 attempts with exponential backoff. A failed run is recorded and retried at the next tick.
- A PostgreSQL advisory lock prevents a manual and a scheduled run from overlapping.

Sheets failures never affect sign-in, exams or database writes; sync uses its own short read transactions in the worker or a background task.

## Admin API (`backup:manage`, super administrator only)

- `GET /api/v1/admin/backups/sheets` returns status.
- `POST /api/v1/admin/backups/sheets/sync` with `{"kind": "incremental"|"reconcile"}` returns 202 `{run_id}`, 409 if a run is in progress, 400 if not configured. Manual triggers are audit-logged.
- `GET /api/v1/admin/backups/sheets/runs?page=&page_size=` lists run history.
