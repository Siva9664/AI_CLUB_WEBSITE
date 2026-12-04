# Role and permission matrix

**Status: BLOCKED.** The application uses per-user permission arrays in PostgreSQL and existing shared capabilities (`content:*`, student/assessment/community/notification/settings/admin/audit permissions). Frontend navigation and routes hide/guard by capability, and backend endpoints retain permission middleware. Super Administrator routes for `/admin/admins` and `/admin/roles` are separately guarded.

`/admin/roles` currently displays built-in permission presets and existing account assignments. It does not create/edit persistent roles, maintain a role-permission matrix, preview effective permissions from database role records, or restrict administrators to a delegated grant ceiling. No role tables were added to avoid a second, incomplete permission architecture. Direct API behavior is covered by existing integration tests but a full actor-by-route matrix is NOT TESTED. See [inventory](/home/techpark-9/AI_CLUB_WEBSITE/ADMIN_MODULE_INVENTORY.md).
