# Administrator login setup (superseded)

This guide described the retired Express service (`npm run dev`, `server/`, bootstrap accounts from
environment variables) and no longer applies. Use the current guides instead:

- Development setup and the first administrator: [../README.md](../README.md)
- Ubuntu 24.04 production installation: [DEPLOYMENT.md](DEPLOYMENT.md)
- Windows installation: [WINDOWS_DEPLOYMENT.md](WINDOWS_DEPLOYMENT.md)
- Management scripts: [SCRIPTS.md](SCRIPTS.md)

The first super administrator of a new database is created with
`uv --directory backend run python -m app.cli create-super-admin` (the password is prompted for and never
stored in plain text). A lost super administrator password is replaced with
`uv --directory backend run python -m app.cli reset-super-admin-password --member-id <ID>`
([DEPLOYMENT.md](DEPLOYMENT.md#lost-super-administrator-password)). The database schema is managed only by
Alembic (`alembic upgrade head`).
