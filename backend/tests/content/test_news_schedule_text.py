"""The news time shown to people must match the scheduler (06:00 IST)."""

import re

from app.core.config import REPO_ROOT


def test_news_page_and_worker_unit_show_the_scheduled_time():
    source = (REPO_ROOT / "backend/app/services/news/jobs.py").read_text()
    hour, minute = map(int, re.search(r'@daily_ist\("news\.collect", (\d+), (\d+)\)', source).groups())
    assert (hour, minute) == (6, 0)
    page = (REPO_ROOT / "frontend/src/site/pages/NewsPage.jsx").read_text()
    assert f"Retrieved daily at {hour}:{minute:02d} AM IST" in page and "5:00 AM" not in page
    unit = (REPO_ROOT / "deploy/systemd/ai-club-worker.service").read_text()
    assert f"news {hour:02d}:{minute:02d} IST" in unit
