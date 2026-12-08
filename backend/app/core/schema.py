"""Is the database the API and operator commands talk to at the latest Alembic migration?

A database that is not, for example an Express-era database that only has ``schema_migrations``, or one a
release behind, lacks columns the code uses (``users.failed_login_count`` and others) and fails with confusing
SQL errors. ``schema_status`` names the problem and the fix instead. Legacy databases are upgraded by the same
command as fresh ones: migration 0001 applies the missing legacy SQL files, then the later revisions run.
"""

from functools import lru_cache
from urllib.parse import urlsplit

from app.core.config import BACKEND_DIR, settings
from app.core.database import Executor, one, scalar

UPGRADE_HINT = "Back up the database, then run `uv run alembic upgrade head` in backend/ with the same environment."


@lru_cache(maxsize=1)
def alembic_head() -> str | None:
    try:
        from alembic.config import Config
        from alembic.script import ScriptDirectory

        return ScriptDirectory.from_config(Config(str(BACKEND_DIR / "alembic.ini"))).get_current_head()
    except Exception:  # noqa: BLE001 - reported as unknown
        return None


def database_label(url: str | None = None) -> str:
    """host:port/name of the configured database, never the user name or password."""
    parts = urlsplit(url or settings.database_url)
    return f"{parts.hostname or 'local socket'}{':' + str(parts.port) if parts.port else ''}/{parts.path.lstrip('/')}"


async def schema_status(db: Executor) -> dict:
    """``state`` is one of current, behind, ahead (an unknown revision, newer code expected), legacy (Express-era
    tables without Alembic), empty, or unknown (the revision list could not be read)."""
    head = alembic_head()
    if not await scalar(db, "SELECT to_regclass('public.alembic_version') IS NOT NULL"):
        legacy = await scalar(db, "SELECT to_regclass('public.users') IS NOT NULL OR to_regclass('public.schema_migrations') IS NOT NULL")
        return {"state": "legacy" if legacy else "empty", "current": None, "head": head}
    row = await one(db, "SELECT version_num FROM alembic_version LIMIT 1")
    current = row["version_num"] if row else None
    if head is None:
        state = "unknown"
    elif current == head:
        state = "current"
    elif current is None:
        state = "empty"
    else:
        state = "behind" if _is_ancestor(current, head) else "ahead"
    return {"state": state, "current": current, "head": head}


def _is_ancestor(revision: str, head: str) -> bool:
    try:
        from alembic.config import Config
        from alembic.script import ScriptDirectory

        script = ScriptDirectory.from_config(Config(str(BACKEND_DIR / "alembic.ini")))
        return any(item.revision == revision for item in script.walk_revisions(base="base", head=head))
    except Exception:  # noqa: BLE001 - an unknown revision is not one of ours
        return False


def schema_problem(status: dict, label: str | None = None) -> str | None:
    """A sentence for operators when the schema is not current, else None."""
    where = label or database_label()
    state, current, head = status["state"], status["current"], status["head"]
    if state in ("current", "unknown"):
        return None
    if state == "empty":
        return f"The database {where} has no tables yet. {UPGRADE_HINT}"
    if state == "legacy":
        return f"The database {where} has the old (pre-Alembic) schema and has not been upgraded. {UPGRADE_HINT}"
    if state == "behind":
        return f"The database {where} is at migration {current}; this version needs {head}. {UPGRADE_HINT}"
    return (
        f"The database {where} is at migration {current}, which this version of the code does not know "
        f"(latest here: {head}). Deploy the matching code version; do not downgrade the database."
    )
