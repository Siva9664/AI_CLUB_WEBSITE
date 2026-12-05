"""Entry point for the scheduler process: ``uv run python -m app.workers.run``."""

import asyncio
import importlib
import logging
import pkgutil

from app.core.config import settings
from app.core.logging import configure_logging
from app.workers import scheduler

logger = logging.getLogger("ai_club.jobs")


def load_job_modules() -> None:
    """Import app.workers.jobs plus every ``app.services.*.jobs`` / ``app.services.*_jobs`` module."""
    importlib.import_module("app.workers.jobs")
    import app.services as services

    for module in pkgutil.walk_packages(services.__path__, prefix="app.services."):
        if module.name.endswith(".jobs") or module.name.endswith("_jobs"):
            importlib.import_module(module.name)


def main() -> None:
    configure_logging()
    if settings.jobs_owner != "fastapi":
        logger.warning("scheduler_disabled", extra={"jobs_owner": settings.jobs_owner})
        return
    load_job_modules()
    asyncio.run(scheduler.run_forever())


if __name__ == "__main__":
    main()
