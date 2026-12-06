"""Validated admin input for CMS entities. Field names are the admin API names."""

import re
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.content.common import safe_https_url

FileId = str | None
SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,99}$")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Link(Strict):
    platform: str = Field(min_length=1, max_length=40)
    url: str = Field(min_length=1, max_length=500)

    @field_validator("url")
    @classmethod
    def https(cls, value: str) -> str:
        return safe_https_url(value, field="Link")


def _optional_url(value: str | None) -> str | None:
    return safe_https_url(value) if value else None


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        raise ValueError("Timestamps must include a timezone offset.")
    return value


def _tags(values: list[str], limit: int) -> list[str]:
    seen: list[str] = []
    for value in values:
        value = re.sub(r"\s+", " ", value).strip()
        if value and value.lower() not in {item.lower() for item in seen}:
            seen.append(value[:40])
    return seen[:limit]


class DomainIn(Strict):
    title: str = Field(min_length=1, max_length=160)
    summary: str = Field(default="", max_length=2000)
    icon: str | None = Field(default=None, max_length=60, pattern=r"^[a-z0-9][a-z0-9-]*$")


class PersonIn(Strict):
    name: str = Field(min_length=1, max_length=160)
    role_title: str = Field(default="", max_length=160)
    department: str | None = Field(default=None, max_length=160)
    bio: str | None = Field(default=None, max_length=3000)
    photo_file_id: FileId = Field(default=None, max_length=64)
    links: list[Link] = Field(default_factory=list, max_length=10)


class ProjectIn(Strict):
    title: str = Field(min_length=1, max_length=200)
    summary: str = Field(default="", max_length=2000)
    body: str = Field(default="", max_length=20000)
    tags: list[str] = Field(default_factory=list, max_length=12)
    project_status: Literal["planned", "active", "completed", "paused"] = "active"
    image_file_id: FileId = Field(default=None, max_length=64)
    repo_url: str | None = Field(default=None, max_length=500)
    demo_url: str | None = Field(default=None, max_length=500)

    _urls = field_validator("repo_url", "demo_url")(_optional_url)

    @field_validator("tags")
    @classmethod
    def clean_tags(cls, values: list[str]) -> list[str]:
        return _tags(values, 12)


class EventIn(Strict):
    title: str = Field(min_length=1, max_length=200)
    summary: str = Field(default="", max_length=2000)
    body: str = Field(default="", max_length=20000)
    starts_at: datetime
    ends_at: datetime | None = None
    venue: str | None = Field(default=None, max_length=300)
    mode: Literal["in_person", "online", "hybrid"] = "in_person"
    registration_url: str | None = Field(default=None, max_length=500)
    image_file_id: FileId = Field(default=None, max_length=64)
    album_id: str | None = Field(default=None, max_length=64)

    _url = field_validator("registration_url")(_optional_url)
    _tz = field_validator("starts_at", "ends_at")(_aware)

    @model_validator(mode="after")
    def ordered(self) -> "EventIn":
        if self.ends_at and self.ends_at < self.starts_at:
            raise ValueError("The event must end after it starts.")
        return self


class FaqIn(Strict):
    question: str = Field(min_length=3, max_length=300)
    answer: str = Field(min_length=1, max_length=4000)
    keywords: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("keywords")
    @classmethod
    def clean_keywords(cls, values: list[str]) -> list[str]:
        return _tags(values, 20)


Visibility = Literal["PUBLIC", "STUDENTS_ONLY", "BOTH", "PRIVATE"]


class AlbumIn(Strict):
    title: str = Field(min_length=1, max_length=180)
    slug: str | None = Field(default=None, max_length=100)
    description: str = Field(default="", max_length=5000)
    kind: Literal["event", "achievement", "general"] = "general"
    event_date: date | None = None
    visibility: Visibility = "BOTH"
    cover_file_id: FileId = Field(default=None, max_length=64)
    expires_at: datetime | None = None

    _tz = field_validator("expires_at")(_aware)

    @field_validator("slug")
    @classmethod
    def valid_slug(cls, value: str | None) -> str | None:
        if value in (None, ""):
            return None
        value = value.lower()
        if not SLUG.match(value):
            raise ValueError("Slugs use lowercase letters, digits and hyphens.")
        return value


class GalleryItemIn(Strict):
    album_id: str | None = Field(default=None, max_length=64)
    title: str = Field(min_length=1, max_length=200)
    caption: str = Field(default="", max_length=1000)
    description: str = Field(default="", max_length=5000)
    alt_text: str = Field(min_length=1, max_length=300)
    media_type: Literal["photo", "video", "external_video"] = "photo"
    file_id: FileId = Field(default=None, max_length=64)
    thumbnail_file_id: FileId = Field(default=None, max_length=64)
    external_url: str | None = Field(default=None, max_length=500)
    event_date: date | None = None
    credit: str = Field(default="", max_length=200)
    visibility: Visibility = "BOTH"
    featured: bool = False
    expires_at: datetime | None = None

    _tz = field_validator("expires_at")(_aware)


class StudentLink(Strict):
    id: str = Field(min_length=1, max_length=64)
    role: str = Field(default="member", max_length=100)


class AchievementIn(Strict):
    title: str = Field(min_length=1, max_length=300)
    summary: str = Field(default="", max_length=5000)
    achievement_type: Literal["individual", "team"] = "individual"
    category: str = Field(default="", max_length=100)
    event_name: str = Field(default="", max_length=300)
    event_date: date | None = None
    award_details: str = Field(default="", max_length=2000)
    position: str = Field(default="", max_length=100)
    visibility: Visibility = "BOTH"
    image_file_id: FileId = Field(default=None, max_length=64)
    certificate_file_id: FileId = Field(default=None, max_length=64)
    students: list[StudentLink] = Field(default_factory=list, max_length=100)

    @field_validator("students")
    @classmethod
    def unique_students(cls, values: list[StudentLink]) -> list[StudentLink]:
        ids = [value.id for value in values]
        if len(ids) != len(set(ids)):
            raise ValueError("Each student can be linked only once.")
        return values


class PublishIn(Strict):
    publish_at: datetime | None = None

    _tz = field_validator("publish_at")(_aware)


class ReorderIn(Strict):
    ids: list[str] = Field(min_length=1, max_length=500)


class BulkIn(Strict):
    ids: list[str] = Field(min_length=1, max_length=200)
    action: Literal["publish", "unpublish", "archive", "delete"]
