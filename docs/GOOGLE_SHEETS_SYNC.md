# Google Sheets backup of essential member details

Google Sheets is the only external backup destination, and it receives only essential member details. The
PostgreSQL database stays the source of truth. Synchronisation runs **only as a step of an
administrator-triggered backup** (Take Backup on the Backup/Restore page); there is no schedule and no
separate sync button. Real synchronisation stays disabled until the institution approves it and provides the
spreadsheet and credentials.

## Worksheets

The spreadsheet has three worksheets (names configurable). Every row is keyed by an immutable UUID, so a
change of member ID, name or email updates the same row.

| Worksheet (default name) | One row per | Columns |
|---|---|---|
| `Students` | student account | `user_id`, `member_id`, `register_number`, `name`, `email`, `role`, `department`, `academic_year`, `batch`, `section`, `groups`, `status`, `updated_at` |
| `Administrators` | staff account (any administrator role) | `user_id`, `member_id`, `name`, `email`, `role`, `status`, `updated_at` |
| `Student Groups` | assessment student group | `group_id`, `name`, `description`, `batch`, `member_count`, `member_ids`, `created_at` |

Cells are written as raw text, so a value beginning with `=` is never evaluated as a formula. An account whose
role changes between student and staff moves to the other worksheet (its old row is blanked).

## What is never sent

Passwords, password hashes, tokens, sessions, examination answers, access codes, permission lists and any
other credential. A test fails if a column whose name contains a forbidden word is added to any worksheet,
and another checks that a real password hash never appears in a request to Google.

## How changes are found

- **First synchronisation** (no tracking yet), or **Rebuild the spreadsheet in full** ticked on Take Backup:
  every worksheet is cleared and rewritten from one consistent database snapshot.
- **Later synchronisations** send only changes. Database triggers (migration `0010_sheets_outbox`) record
  every insert, update or delete of a user, student profile or group membership in `sheets_sync_outbox` in
  the same transaction as the change. The backup step sends the affected accounts, blanks the rows of
  deleted accounts, and compares the (small) group list with what was last sent. Outbox entries are marked
  processed in the same transaction that records what was written, so a failure leaves them pending.
- `sheets_sync_rows` remembers, per worksheet, the row number and content hash of each record, so unchanged
  rows are never rewritten.

## Failures

Requests time out after 20 seconds; HTTP 429 and 5xx responses are retried up to three times with backoff.
A failed Sheets step is recorded on the backup run (**Retry Sheets** re-runs it) but never fails the
database backup, never moves the backup checkpoint and never affects sign-in or examinations. A PostgreSQL
advisory lock prevents overlapping synchronisations.

## Setup (after institutional approval)

1. In Google Cloud, create a project, enable the Google Sheets API and create a service account with a JSON
   key.
2. Create a **private** spreadsheet with three tabs (default names `Students`, `Administrators`,
   `Student Groups`) and share it with the service account's email address as Editor. Share it with no one
   else beyond approved administrators.
3. Store the key outside the repository, readable only by the service account that runs the API:
   - Ubuntu: `sudo install -m 640 -o root -g aiclub key.json /etc/ai-club/google-service-account.json`
   - Windows: for example `C:\ProgramData\AIClub\google-service-account.json`, with access limited to the
     service account.
4. Set in the environment file (`/etc/ai-club/production.env`, or `.env` on Windows):

   ```
   GOOGLE_SHEETS_ENABLED=true
   # The spreadsheet link as copied from the browser (or only its ID):
   GOOGLE_SHEETS_SPREADSHEET_URL=https://docs.google.com/spreadsheets/d/<id>/edit
   GOOGLE_SERVICE_ACCOUNT_FILE=/etc/ai-club/google-service-account.json
   ```

   These three lines are all that is needed; the empty `GOOGLE_SHEETS_SPREADSHEET_URL=` and
   `GOOGLE_SERVICE_ACCOUNT_FILE=` lines are already in the file written by `scripts/setup.sh` and in
   `.env.example`. Worksheet names are optional (defaults `Students`, `Administrators`, `Student Groups`;
   change them with `GOOGLE_SHEETS_WORKSHEET_STUDENTS`, `_ADMINISTRATORS`, `_GROUPS`).

   `GOOGLE_SERVICE_ACCOUNT_FILE` is a path; the key itself is never put in the environment, the database or
   the repository.
5. Apply migrations (`alembic upgrade head`, through `0011_sheets_worksheets`) and restart the API.
6. Take a backup with **Also update Google Sheets** ticked; the first one fills all three worksheets.

Until all of this is in place the dashboard shows *Turned off* or *Not configured* with the names (never the
values) of the missing settings, and the Sheets step of each backup is recorded as *skipped*.

## Controlled account recovery

Administrators with `backup:recover` can rebuild **student** accounts from the Students worksheet (read live
from Google) or from an uploaded CSV/XLSX export of it:

1. **Preview** classifies every row as *create*, *update*, *unchanged*, *conflict* (for example a member ID
   or email already used by another account, or duplicated in the file) or *invalid*, with the reasons and a
   field-by-field diff. Previews expire after 30 minutes.
2. The administrator selects create/update rows and confirms; the selected rows are re-validated and
   applied in one transaction. New accounts receive a one-time temporary password (shown once, never stored
   or logged) and must change it at first sign-in. Existing passwords and roles are never changed.

Administrator rows are **preview-only**: administrator privileges are never restored automatically, and
super administrator accounts are never created or modified. The super administrator re-creates staff
accounts on the Staff Accounts page.

## API

| Method and path | Permission | Purpose |
|---|---|---|
| `GET /api/v1/admin/backups/sheets` | `backup:run` | status: enabled/configured, missing setting names, worksheet names, last sync, pending changes |
| `GET /api/v1/admin/backups/sheets/runs` | `backup:run` | history, with per-worksheet counts and the backup run each belongs to |
| `POST /api/v1/admin/backups` (`sync_sheets`, `full_resync`) | `backup:run` | Take Backup, including the Sheets step |
| `POST /api/v1/admin/backups/runs/{id}/sheets/retry` | `backup:run` | retry a failed or skipped Sheets step |
| `POST /api/v1/admin/backups/recovery/preview`, `/apply` | `backup:recover` | account recovery |

## Tests

`backend/tests/sheets/` runs every case against a mocked Google API (nothing leaves the machine): first sync
of all three worksheets, change-only follow-ups, role changes moving rows between worksheets, group changes,
deletions, retries and persistent failures, the overlap lock, credential exclusion, the Sheets step of a
backup (skipped, succeeded, failed without failing the backup, retried), and every recovery rule. A real
Google spreadsheet has **not** been tested: it needs the approved spreadsheet and service-account key.
