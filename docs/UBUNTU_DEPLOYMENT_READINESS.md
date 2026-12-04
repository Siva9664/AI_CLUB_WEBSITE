# Ubuntu deployment readiness

Existing repository assets include Nginx, Express systemd service, local storage and backup/restore scripts. This checkout does not include the requested FastAPI service. Two new systemd units define an authenticated news collection oneshot and daily 05:00 Asia/Kolkata timer; `systemd-analyze calendar` and `systemd-analyze verify` accepted them. Setup guidance is in [NEWS_SCHEDULER_DEPLOYMENT.md](/home/techpark-9/AI_CLUB_WEBSITE/NEWS_SCHEDULER_DEPLOYMENT.md).

**Status: BLOCKED.** No Ubuntu 24.04 production host identity, native PostgreSQL snapshot/restore, Nginx/HTTPS check, local storage permission check, timer installation/activation, secret provisioning, service health check, candidate switch, rollback, or production deployment occurred. Local Node is 20.20.2 rather than the requested 24. Do not run the existing Express deployment script as proof of FastAPI readiness.
