# Deployment and release restrictions

The runtime is Express/Node.js with PostgreSQL, using server/index.js and server/pg.js. The React production build is dist. Set an authorized database URL, verified TLS, trusted HTTPS origins, restricted credentials, durable storage, backups and a tested restoration process. Complete the reviewed PostgreSQL migrations first.

This is a source-only team release. The repository's vercel.json explicitly sets git.deploymentEnabled.main=false to prevent the Git-connected Vercel deployment from automatically publishing this revision. Existing Render configuration targets the separate preview branch and disables automatic deployment. No hosting settings, domains, credentials or remote database were changed. The existing API target and live database have not been verified. Do not re-enable automatic deployments without approval and a separate successful environment qualification.

Production deployment and real examinations are NO-GO until complete authentication/authorization, secure unique student temporary credentials, assessment lifecycle, backup/restore, performance, distributed security and college IT gates pass. Never publish environment files, test database clusters, raw local logs or passwords. Do not use demo mode on production.
