# Announcement synchronization report

**Status: BLOCKED for the requested centralized audience-aware announcement system.** Existing `announcement.enabled` and `announcement.text` settings drive the public banner, and CMS announcement records can be managed at `/admin/announcements`. Setting writes are validated and audited; non-empty announcement text can create the existing site-update notification.

The current system does not have one PostgreSQL announcement record with public/student/selected-student/department/year/admin audience, publish window, expiry, dismissal, pinned/priority, targeted email or shared public/student display. Scheduled publication/expiry and cache invalidation acceptance are not implemented. No real audience was notified by this work.
