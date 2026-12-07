"""Administrator-managed news categories.

The eight built-in categories (``categories.ALL_CATEGORIES``) are seeded by migration 0013 and cannot be renamed
or deleted, because the collector and older content refer to them by label; their description, keywords,
order and availability can be changed. Administrators can add their own categories. Keywords drive automatic
categorisation of collected articles (most whole-word matches in the title, feed categories and summary wins;
articles from event, hackathon and fixed-category sources keep their category).
"""

from fastapi import HTTPException
from pydantic import Field, field_validator

from app.core.audit import audit
from app.core.database import Executor, execute, one, rows, scalar
from app.services.content.common import bad_request, not_found, plain_text
from app.services.content.crud import validate_model
from app.services.content.schemas import Strict
from app.services.news.categories import ALL_CATEGORIES, KEY_TO_LABEL, category_key

MAX_KEYWORDS = 30


def _keywords(values: list[str]) -> list[str]:
    seen: set[str] = set()
    result = []
    for value in values:
        word = plain_text(value, 60).strip().lower()
        if word and word not in seen:
            seen.add(word)
            result.append(word)
    if len(result) > MAX_KEYWORDS:
        raise ValueError(f"Use at most {MAX_KEYWORDS} keywords.")
    return result


class CategoryIn(Strict):
    label: str = Field(min_length=2, max_length=60)
    description: str | None = Field(default=None, max_length=300)
    keywords: list[str] = Field(default_factory=list, max_length=MAX_KEYWORDS * 2)
    enabled: bool = True
    sort_order: int = Field(default=100, ge=0, le=10000)

    @field_validator("label")
    @classmethod
    def clean_label(cls, value: str) -> str:
        text = plain_text(value, 60).strip()
        if len(text) < 2 or not category_key(text):
            raise ValueError("Enter a name with letters or digits.")
        return text

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str | None) -> str | None:
        return plain_text(value, 300).strip() or None if value else None

    @field_validator("keywords")
    @classmethod
    def clean_keywords(cls, value: list[str]) -> list[str]:
        return _keywords(value)


def _view(row: dict, counts: dict[str, int]) -> dict:
    return {
        "key": row["key"],
        "label": row["label"],
        "description": row["description"],
        "keywords": list(row["keywords"] or []),
        "builtin": bool(row["builtin"]),
        "enabled": bool(row["enabled"]),
        "sort_order": int(row["sort_order"]),
        "article_count": counts.get(row["label"], 0),
        "updated_at": row["updated_at"],
    }


async def _counts(db: Executor) -> dict[str, int]:
    found = await rows(db, "SELECT category, count(*) AS total FROM news_details GROUP BY category")
    return {row["category"]: int(row["total"]) for row in found}


async def list_all(db: Executor) -> list[dict]:
    counts = await _counts(db)
    found = await rows(db, "SELECT * FROM news_categories ORDER BY sort_order, label")
    return [_view(row, counts) for row in found]


async def resolve(db: Executor, value: str | None, *, allow_disabled: str | None = None) -> str:
    """The label for a category key or label that exists and is available (``allow_disabled``: the current label)."""
    text = str(value or "").strip()
    row = await one(
        db, "SELECT label, enabled FROM news_categories WHERE key = :key OR lower(label) = lower(:text)", {"key": category_key(text), "text": text}
    )
    if row and (row["enabled"] or row["label"] == allow_disabled):
        return row["label"]
    legacy = KEY_TO_LABEL.get(text) or (text if text in ALL_CATEGORIES else None)
    if legacy and not row:  # database without migration 0013's seed rows
        return legacy
    raise HTTPException(
        status_code=422, detail={"error": "Choose an available news category.", "code": "VALIDATION_ERROR", "issues": [{"field": "category"}]}
    )


async def create(db: Executor, actor: dict, body: dict) -> dict:
    data = validate_model(CategoryIn, body, "news category")
    key = category_key(data.label)
    if await scalar(db, "SELECT 1 FROM news_categories WHERE key = :key OR lower(label) = lower(:label)", {"key": key, "label": data.label}):
        raise HTTPException(status_code=409, detail="A category with this name already exists.", headers={"X-Error-Code": "DUPLICATE_CATEGORY"})
    await execute(
        db,
        """INSERT INTO news_categories (key, label, description, keywords, enabled, sort_order, updated_by)
           VALUES (:key, :label, :description, CAST(:keywords AS text[]), :enabled, :sort_order, :actor)""",
        {**data.model_dump(), "key": key, "actor": actor["id"]},
    )
    await audit(db, actor["id"], "news.category_created", "news_category", key, {"label": data.label})
    return _view(await one(db, "SELECT * FROM news_categories WHERE key = :key", {"key": key}), await _counts(db))


async def update(db: Executor, actor: dict, key: str, patch: dict) -> dict:
    row = await one(db, "SELECT * FROM news_categories WHERE key = :key FOR UPDATE", {"key": key})
    if not row:
        raise not_found("News category")
    current = {name: row[name] for name in ("label", "description", "enabled", "sort_order")}
    current["keywords"] = list(row["keywords"] or [])
    data = validate_model(CategoryIn, {**current, **patch}, "news category")
    new_key = key
    if data.label != row["label"]:
        if row["builtin"]:
            raise bad_request("Built-in categories keep their name.", "CATEGORY_BUILTIN")
        new_key = category_key(data.label)
        if await scalar(
            db,
            "SELECT 1 FROM news_categories WHERE (key = :key OR lower(label) = lower(:label)) AND key <> :old",
            {"key": new_key, "label": data.label, "old": key},
        ):
            raise HTTPException(status_code=409, detail="A category with this name already exists.", headers={"X-Error-Code": "DUPLICATE_CATEGORY"})
        await execute(
            db, "UPDATE news_details SET category = :new, updated_at = NOW() WHERE category = :old", {"new": data.label, "old": row["label"]}
        )
        await execute(db, "UPDATE news_sources SET category = :new WHERE category = :old", {"new": data.label, "old": row["label"]})
        await execute(
            db,
            """UPDATE content_entries SET payload = jsonb_set(payload, '{category}', to_jsonb(CAST(:new AS text)))
               WHERE page_key = 'news' AND payload->>'category' = :old""",
            {"new": data.label, "old": row["label"]},
        )
    await execute(
        db,
        """UPDATE news_categories SET key = :new_key, label = :label, description = :description, keywords = CAST(:keywords AS text[]),
             enabled = :enabled, sort_order = :sort_order, updated_by = :actor, updated_at = NOW() WHERE key = :key""",
        {**data.model_dump(), "key": key, "new_key": new_key, "actor": actor["id"]},
    )
    await audit(db, actor["id"], "news.category_updated", "news_category", new_key, {"fields": sorted(patch)})
    return _view(await one(db, "SELECT * FROM news_categories WHERE key = :key", {"key": new_key}), await _counts(db))


async def delete(db: Executor, actor: dict, key: str, reassign_to: str | None) -> dict:
    row = await one(db, "SELECT * FROM news_categories WHERE key = :key FOR UPDATE", {"key": key})
    if not row:
        raise not_found("News category")
    if row["builtin"]:
        raise bad_request("Built-in categories cannot be deleted; switch them off instead.", "CATEGORY_BUILTIN")
    used = int(await scalar(db, "SELECT count(*) FROM news_details WHERE category = :label", {"label": row["label"]}) or 0)
    used_by_sources = int(await scalar(db, "SELECT count(*) FROM news_sources WHERE category = :label", {"label": row["label"]}) or 0)
    moved_to = None
    if used or used_by_sources:
        if not reassign_to:
            raise HTTPException(
                status_code=409,
                detail="This category is in use. Choose another category to move its articles and sources to.",
                headers={"X-Error-Code": "CATEGORY_IN_USE"},
            )
        moved_to = await resolve(db, reassign_to)
        if moved_to == row["label"]:
            raise bad_request("Choose a different category.", "VALIDATION_ERROR")
        await execute(db, "UPDATE news_details SET category = :new, updated_at = NOW() WHERE category = :old", {"new": moved_to, "old": row["label"]})
        await execute(db, "UPDATE news_sources SET category = :new WHERE category = :old", {"new": moved_to, "old": row["label"]})
        await execute(
            db,
            """UPDATE content_entries SET payload = jsonb_set(payload, '{category}', to_jsonb(CAST(:new AS text)))
               WHERE page_key = 'news' AND payload->>'category' = :old""",
            {"new": moved_to, "old": row["label"]},
        )
    await execute(db, "DELETE FROM news_categories WHERE key = :key", {"key": key})
    await audit(db, actor["id"], "news.category_deleted", "news_category", key, {"moved_articles": used, "moved_to": moved_to})
    return {"deleted": key, "moved_articles": used, "moved_sources": used_by_sources, "moved_to": moved_to}
