"""Declarative descriptions of the administrator-managed CMS entities."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from pydantic import BaseModel

from app.core.database import Executor, execute, one, rows, scalar
from app.services.content import serializers
from app.services.content.common import (
    achievement_public,
    achievement_student,
    album_visible,
    bad_request,
    gallery_item_visible,
    live,
    new_id,
    slugify,
)
from app.services.content.schemas import (
    AchievementIn,
    AlbumIn,
    DomainIn,
    EventIn,
    FaqIn,
    GalleryItemIn,
    PersonIn,
    ProjectIn,
)
from app.services.content.video import normalize_video_url

Prepare = Callable[[Executor, dict, dict | None], Awaitable[dict]]


@dataclass(frozen=True)
class EntitySpec:
    key: str  # URL segment under /admin/content
    label: str
    entity_type: str  # audit / revision entity type
    table: str
    permission: str
    model: type[BaseModel]
    columns: dict[str, str]  # API field -> column
    public: Callable[[dict], dict]
    json_fields: frozenset[str] = frozenset()
    file_fields: tuple[str, ...] = ()  # columns referencing files(id)
    derived: tuple[str, ...] = ()  # extra columns written by ``prepare`` and shown to admins
    fixed: dict[str, Any] = field(default_factory=dict)
    search: tuple[str, ...] = ("title",)
    filters: tuple[str, ...] = ()  # equality filters (API field names)
    status_mode: str = "cms"  # "cms" | "achievement"
    has_created_by: bool = True
    order_by: str = "t.sort_order, t.created_at DESC"
    join: str = ""
    select_extra: str = ""
    public_sql: str = ""
    student_sql: str = ""
    prepare: Prepare | None = None
    custom_filters: dict[str, dict[str, str]] = field(default_factory=dict)

    @property
    def schedulable(self) -> bool:
        return self.status_mode == "cms"

    def status_for(self, action: str) -> str:
        if self.status_mode == "achievement":
            return {"publish": "published", "unpublish": "draft", "archive": "hidden"}[action]
        return {"publish": "published", "schedule": "scheduled", "unpublish": "draft", "archive": "archived"}[action]


async def check_file(db: Executor, file_id: str | None, kinds: tuple[str, ...], label: str) -> None:
    if not file_id:
        return
    kind = await scalar(db, "SELECT kind FROM files WHERE id = :id AND purpose = 'cms'", {"id": file_id})
    if kind not in kinds:
        raise bad_request(f"{label} must be an uploaded {' or '.join(kinds)} from the media library.", "INVALID_MEDIA_REFERENCE")


async def check_album(db: Executor, album_id: str | None) -> None:
    if album_id and not await scalar(db, "SELECT 1 FROM gallery_albums WHERE id = :id", {"id": album_id}):
        raise bad_request("The selected album does not exist.", "INVALID_ALBUM")


async def _image_field(db: Executor, data: dict, column: str, label: str) -> dict:
    await check_file(db, data.get(column), ("image",), label)
    return data


async def prepare_person(db: Executor, data: dict, existing: dict | None) -> dict:
    return await _image_field(db, data, "photo_file_id", "Photo")


async def prepare_project(db: Executor, data: dict, existing: dict | None) -> dict:
    return await _image_field(db, data, "image_file_id", "Project image")


async def prepare_event(db: Executor, data: dict, existing: dict | None) -> dict:
    await check_album(db, data.get("album_id"))
    return await _image_field(db, data, "image_file_id", "Event image")


async def prepare_album(db: Executor, data: dict, existing: dict | None) -> dict:
    await check_file(db, data.get("cover_file_id"), ("image",), "Cover image")
    slug = data.get("slug") or (existing or {}).get("slug") or f"{slugify(data['name'], 60)}-{new_id()[:6]}"
    taken = await scalar(db, "SELECT 1 FROM gallery_albums WHERE slug = :slug AND id <> :id", {"slug": slug, "id": (existing or {}).get("id", "")})
    if taken:
        raise bad_request("Another album already uses this slug.", "SLUG_TAKEN")
    data["slug"] = slug
    return data


async def prepare_gallery_item(db: Executor, data: dict, existing: dict | None) -> dict:
    await check_album(db, data.get("album_id"))
    await check_file(db, data.get("thumbnail_file_id"), ("image",), "Thumbnail")
    media_type = data["media_type"]
    data["embed_url"] = None
    if media_type == "external_video":
        if data.get("file_id"):
            raise bad_request("External videos link to YouTube or Vimeo and cannot also have an uploaded file.")
        if not data.get("external_url"):
            raise bad_request("Provide the YouTube or Vimeo link for an external video.")
        try:
            data["external_url"], data["embed_url"] = normalize_video_url(data["external_url"])
        except ValueError as error:
            raise bad_request(str(error), "INVALID_VIDEO_URL") from None
        return data
    data["external_url"] = None
    if not data.get("file_id"):
        raise bad_request("Choose an uploaded file from the media library.", "MEDIA_REQUIRED")
    await check_file(db, data["file_id"], ("image",) if media_type == "photo" else ("video",), "Photo" if media_type == "photo" else "Video")
    return data


async def prepare_achievement(db: Executor, data: dict, existing: dict | None) -> dict:
    await check_file(db, data.get("file_id"), ("image",), "Achievement image")
    await check_file(db, data.get("certificate_file_id"), ("image", "document"), "Certificate")
    data["is_public"] = data["visibility"] in ("PUBLIC", "BOTH")
    ids = [student["id"] for student in data.get("students") or []]
    if ids:
        found = await rows(db, "SELECT id FROM users WHERE id = ANY(:ids) AND role = 'student'", {"ids": ids})
        missing = set(ids) - {row["id"] for row in found}
        if missing:
            raise bad_request("Linked students must be existing student accounts.", "INVALID_STUDENT")
    return data


async def achievement_students(db: Executor, achievement_id: str) -> list[dict]:
    return await rows(
        db,
        """SELECT u.id, u.name, u.member_id, s.role FROM achievement_students s JOIN users u ON u.id = s.student_id
           WHERE s.achievement_id = :id ORDER BY u.name""",
        {"id": achievement_id},
    )


async def replace_achievement_students(db: Executor, achievement_id: str, students: list[dict]) -> None:
    await execute(db, "DELETE FROM achievement_students WHERE achievement_id = :id", {"id": achievement_id})
    if students:
        await execute(
            db,
            "INSERT INTO achievement_students (achievement_id, student_id, role) VALUES (:aid, :sid, :role)",
            [{"aid": achievement_id, "sid": item["id"], "role": item.get("role") or "member"} for item in students],
        )


def _public_achievement(row: dict) -> dict:
    return serializers.achievement(row)


SPECS: dict[str, EntitySpec] = {}


def _register(spec: EntitySpec) -> None:
    SPECS[spec.key] = spec


_register(
    EntitySpec(
        key="domains",
        label="Research domain",
        entity_type="research_domain",
        table="cms_research_domains",
        permission="content:about",
        model=DomainIn,
        columns={"title": "title", "summary": "summary", "icon": "icon"},
        public=serializers.domain,
        search=("title", "summary"),
        public_sql=live("t"),
        student_sql=live("t"),
    )
)
for _kind, _key, _label in (("team", "team", "Team member"), ("mentor", "mentors", "Faculty mentor")):
    _register(
        EntitySpec(
            key=_key,
            label=_label,
            entity_type=f"person_{_kind}",
            table="cms_people",
            permission="content:site",
            model=PersonIn,
            columns={name: name for name in ("name", "role_title", "department", "bio", "photo_file_id", "links")},
            public=serializers.person,
            json_fields=frozenset({"links"}),
            file_fields=("photo_file_id",),
            fixed={"kind": _kind},
            search=("name", "role_title", "department"),
            filters=("department",),
            public_sql=live("t"),
            student_sql=live("t"),
            prepare=prepare_person,
        )
    )
_register(
    EntitySpec(
        key="projects",
        label="Project",
        entity_type="project",
        table="cms_projects",
        permission="content:projects",
        model=ProjectIn,
        columns={name: name for name in ("title", "summary", "body", "tags", "project_status", "image_file_id", "repo_url", "demo_url")},
        public=serializers.project,
        json_fields=frozenset({"tags"}),
        file_fields=("image_file_id",),
        search=("title", "summary"),
        filters=("project_status",),
        public_sql=live("t"),
        student_sql=live("t"),
        prepare=prepare_project,
    )
)
_register(
    EntitySpec(
        key="events",
        label="Event",
        entity_type="event",
        table="cms_events",
        permission="content:events",
        model=EventIn,
        columns={
            name: name
            for name in ("title", "summary", "body", "starts_at", "ends_at", "venue", "mode", "registration_url", "image_file_id", "album_id")
        },
        public=serializers.event,
        file_fields=("image_file_id",),
        search=("title", "summary", "venue"),
        filters=("mode",),
        order_by="t.starts_at DESC",
        select_extra="(SELECT slug FROM gallery_albums ga WHERE ga.id = t.album_id) AS album_slug",
        public_sql=live("t"),
        student_sql=live("t"),
        prepare=prepare_event,
        custom_filters={"period": {"upcoming": "COALESCE(t.ends_at, t.starts_at) >= NOW()", "past": "COALESCE(t.ends_at, t.starts_at) < NOW()"}},
    )
)
_register(
    EntitySpec(
        key="faq",
        label="Chatbot FAQ entry",
        entity_type="chat_faq",
        table="cms_faq",
        permission="content:site",
        model=FaqIn,
        columns={"question": "question", "answer": "answer", "keywords": "keywords"},
        public=serializers.faq,
        json_fields=frozenset({"keywords"}),
        search=("question", "answer"),
        public_sql=live("t"),
        student_sql=live("t"),
    )
)
_register(
    EntitySpec(
        key="albums",
        label="Album",
        entity_type="gallery_album",
        table="gallery_albums",
        permission="content:gallery",
        model=AlbumIn,
        columns={
            "title": "name",
            "slug": "slug",
            "description": "description",
            "kind": "kind",
            "event_date": "event_date",
            "visibility": "visibility",
            "cover_file_id": "cover_file_id",
            "expires_at": "expires_at",
        },
        public=serializers.album,
        file_fields=("cover_file_id",),
        search=("name", "description", "slug"),
        filters=("kind", "visibility"),
        select_extra="(SELECT count(*) FROM gallery_items gi WHERE gi.album_id = t.id) AS item_count",
        public_sql=album_visible("t", "public"),
        student_sql=album_visible("t", "students"),
        prepare=prepare_album,
    )
)
_register(
    EntitySpec(
        key="gallery-items",
        label="Gallery item",
        entity_type="gallery_item",
        table="gallery_items",
        permission="content:gallery",
        model=GalleryItemIn,
        columns={
            "album_id": "album_id",
            "title": "title",
            "caption": "caption",
            "description": "description",
            "alt_text": "alt_text",
            "media_type": "media_type",
            "file_id": "file_id",
            "thumbnail_file_id": "thumbnail_file_id",
            "external_url": "external_url",
            "event_date": "event_date",
            "credit": "photographer_credit",
            "visibility": "visibility",
            "featured": "featured",
            "expires_at": "expires_at",
        },
        public=serializers.gallery_item,
        file_fields=("file_id", "thumbnail_file_id"),
        derived=("embed_url",),
        search=("title", "caption", "alt_text"),
        filters=("album_id", "media_type", "visibility"),
        has_created_by=False,
        join="LEFT JOIN gallery_albums a ON a.id = t.album_id",
        select_extra="a.slug AS album_slug, a.event_date AS album_event_date",
        public_sql=gallery_item_visible("t", "a", "public"),
        student_sql=gallery_item_visible("t", "a", "students"),
        prepare=prepare_gallery_item,
    )
)
_register(
    EntitySpec(
        key="achievements",
        label="Achievement",
        entity_type="achievement",
        table="achievements",
        permission="awards:verify",
        model=AchievementIn,
        columns={
            "title": "title",
            "summary": "description",
            "achievement_type": "achievement_type",
            "category": "category",
            "event_name": "event_name",
            "event_date": "event_date",
            "award_details": "award_details",
            "position": "position",
            "visibility": "visibility",
            "image_file_id": "file_id",
            "certificate_file_id": "certificate_file_id",
        },
        public=_public_achievement,
        file_fields=("file_id", "certificate_file_id"),
        derived=("is_public",),
        search=("title", "event_name", "category"),
        filters=("visibility", "category", "achievement_type"),
        status_mode="achievement",
        order_by="t.event_date DESC NULLS LAST, t.created_at DESC",
        select_extra="""(SELECT COALESCE(json_agg(json_build_object('id', u.id, 'name', u.name, 'role', s.role) ORDER BY u.name), '[]')
                     FROM achievement_students s JOIN users u ON u.id = s.student_id WHERE s.achievement_id = t.id) AS students""",
        public_sql=achievement_public("t"),
        student_sql=achievement_student("t", "NULL"),
        prepare=prepare_achievement,
    )
)


async def load_row(db: Executor, spec: EntitySpec, entity_id: str, *, lock: bool = False) -> dict | None:
    fixed = "".join(f" AND t.{column} = :fixed_{column}" for column in spec.fixed)
    extra = f", {spec.select_extra}" if spec.select_extra else ""
    sql = (
        f"SELECT t.*{extra}, {spec.public_sql} AS public_live, {spec.student_sql} AS student_live "
        f"FROM {spec.table} t {spec.join} WHERE t.id = :id{fixed}"
    )
    if lock:
        sql = f"SELECT t.* FROM {spec.table} t WHERE t.id = :id{fixed} FOR UPDATE"
    params = {"id": entity_id, **{f"fixed_{key}": value for key, value in spec.fixed.items()}}
    return await one(db, sql, params)
