"""The news times shown to people must match the scheduler (06:00 IST daily, every 30 minutes incrementally)."""

import re

from app.core.config import REPO_ROOT


def test_news_page_and_worker_unit_show_the_scheduled_times():
    source = (REPO_ROOT / "backend/app/services/news/jobs.py").read_text()
    hour, minute = map(int, re.search(r'@daily_ist\("news\.collect", (\d+), (\d+)\)', source).groups())
    assert (hour, minute) == (6, 0)
    assert '@every("news.incremental", seconds=service.INCREMENTAL_SECONDS)' in source
    interval = int(re.search(r"INCREMENTAL_SECONDS = (\d+)", (REPO_ROOT / "backend/app/services/news/service.py").read_text()).group(1))
    assert interval == 1800
    page = (REPO_ROOT / "frontend/src/site/pages/NewsPage.jsx").read_text()
    assert f"Updated every {interval // 60} minutes, with a full refresh daily at {hour}:{minute:02d} AM IST." in page and "5:00 AM" not in page
    admin = (REPO_ROOT / "frontend/src/portal/admin/content/NewsAdminPage.jsx").read_text()
    assert f"every {interval // 60} minutes" in admin and f"{hour:02d}:{minute:02d} India time" in admin
    unit = (REPO_ROOT / "deploy/systemd/ai-club-worker.service").read_text()
    assert f"news {hour:02d}:{minute:02d} IST and every {interval // 60} min" in unit
