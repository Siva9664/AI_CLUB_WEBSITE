# Activity log report

`/admin/activity` is a read-only PostgreSQL audit viewer with actor/action/module/status/date filters, pagination and CSV export through `GET /api/admin/activity-logs`. Migration 014 adds operation status values; login attempts and several account/content operations are audited. Transactional audit writes fail the parent transaction for critical operations where the audit call is passed the active transaction.

**Status: BLOCKED for the complete requested audit specification.** Request ID, actor role snapshot, client metadata policy, event detail UI, full action coverage and retention procedures are incomplete. No administrator can edit/delete audit rows through this UI. Full event-coverage and tamper tests were NOT TESTED.
