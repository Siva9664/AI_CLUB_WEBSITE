"""The report's article selection keeps to the administrator's maximum, research and listings included."""

import pytest

from app.services.news.reports import builder


def rows(kind: str, count: int, prefix: str) -> list[dict]:
    return [
        {"id": f"{prefix}{index}", "content_type": kind, "publisher": f"{prefix}-pub{index % 7}", "category_label": f"Cat {index % 5}"}
        for index in range(count)
    ]


@pytest.mark.parametrize("limit", [5, 10, 25, 40, 60])
@pytest.mark.parametrize(("news", "research", "events"), [(200, 40, 30), (200, 0, 0), (3, 40, 30), (0, 10, 10), (200, 2, 1)])
def test_the_selection_never_exceeds_the_maximum(limit, news, research, events):
    ranked = rows("news", news, "n") + rows("research", research, "r") + rows("event", events, "e")
    chosen = builder.choose(ranked, limit)
    assert len(chosen) <= limit
    assert len({row["id"] for row in chosen}) == len(chosen)
    # A full pool fills the report: room nobody uses goes back to the news.
    if len(ranked) >= limit and news >= limit:
        assert len(chosen) == limit


def test_research_and_listings_keep_a_place_when_there_is_plenty_of_news():
    ranked = rows("news", 200, "n") + rows("research", 40, "r") + rows("event", 30, "e")
    chosen = builder.choose(ranked, 25)
    kinds = [row["content_type"] for row in chosen]
    assert kinds.count("research") >= 1 and kinds.count("event") >= 1 and kinds.count("news") >= 25 // 2
