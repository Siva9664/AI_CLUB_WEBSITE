"""Generic CRUD, publication workflow and revisions for CMS entities."""

from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, ValidationError

from app.core.audit import audit
from app.core.database import Executor, as_json, execute, from_json, one, rows, scalar
from app.services.content.common import bad_request, envelope, like, media_url, new_id, not_found, page_params
from app.services.content.entities import (
    EntitySpec,
    achievement_students,
    load_row,
    replace_achievement_students,
)
from app.services.media.access import sync_public_flags


def _url_key(api_field: str) -> str:
    return api_field[: -len("_file_id")] + "_url" if api_field.endswith("_file_id") else "file_url"


def _api_values(spec: EntitySpec, row: dict) -> dict:
    values = {}
    for api, column in spec.columns.items():
        value = row.get(column)
        values[api] = from_json(value, []) if api in spec.json_fields else value
    return values


def admin_view(spec: EntitySpec, row: dict) -> dict:
    view: dict[str, Any] = {"id": row["id"], **_api_values(spec, row)}
    for api, column in spec.columns.items():
        if column in spec.file_fields:
            view[_url_key(api)] = media_url(row.get(column))
    for column in spec.derived:
        view[column] = row.get(column)
    for key in ("slug", "album_slug", "item_count"):
        if key in row and key not in view:
            view[key] = row[key]
    if spec.key == "achievements":
        view["students"] = [{"id": s.get("id"), "name": s.get("name"), "role": s.get("role")} for s in from_json(row.get("students"), []) or []]
    view.update(
        {
            "status": row["status"],
            "published_at": row.get("published_at"),
            "sort_order": row.get("sort_order", 0),
            "created_at": row.get("created_at"),
            "updated_at": row.get("updated_at"),
            "public_live": bool(row.get("public_live")),
            "student_live": bool(row.get("student_live")),
        }
    )
    return view


async def _snapshot(db: Executor, spec: EntitySpec, entity_id: str) -> dict:
    row = await load_row(db, spec, entity_id)
    assert row is not None
    snapshot = _api_values(spec, row)
    if spec.key == "achievements":
        snapshot["students"] = [{"id": s["id"], "role": s["role"]} for s in await achievement_students(db, entity_id)]
    snapshot.update({"status": row["status"], "published_at": row.get("published_at"), "sort_order": row.get("sort_order", 0)})
    return snapshot


async def record_revision(db: Executor, entity_type: str, entity_id: str, action: str, snapshot: dict, actor_id: str | None) -> int:
    return int(
        await scalar(
            db,
            """INSERT INTO cms_revisions (id, entity_type, entity_id, revision, action, snapshot, created_by)
           VALUES (:id, :type, :eid,
                   (SELECT COALESCE(MAX(revision), 0) + 1 FROM cms_revisions WHERE entity_type = :type AND entity_id = :eid),
                   :action, CAST(:snapshot AS jsonb), :actor)
           RETURNING revision""",
            {"id": new_id(), "type": entity_type, "eid": entity_id, "action": action, "snapshot": as_json(snapshot), "actor": actor_id},
        )
    )


async def list_revisions(db: Executor, entity_type: str, entity_id: str) -> list[dict]:
    return await rows(
        db,
        """SELECT r.revision, r.action, r.created_at, r.created_by, u.name AS created_by_name, r.snapshot
           FROM cms_revisions r LEFT JOIN users u ON u.id = r.created_by
           WHERE r.entity_type = :type AND r.entity_id = :eid ORDER BY r.revision DESC LIMIT 200""",
        {"type": entity_type, "eid": entity_id},
    )


async def get_revision(db: Executor, entity_type: str, entity_id: str, revision: int) -> dict:
    found = await one(
        db,
        "SELECT snapshot FROM cms_revisions WHERE entity_type = :type AND entity_id = :eid AND revision = :rev",
        {"type": entity_type, "eid": entity_id, "rev": revision},
    )
    if not found:
        raise not_found("Revision")
    return from_json(found["snapshot"], {})


def validate_model(model: type[BaseModel], values: dict, label: str):
    try:
        return model.model_validate(values)
    except ValidationError as error:
        issues = [
            {"location": [str(part) for part in issue.get("loc", [])], "message": issue.get("msg", "Invalid value.")} for issue in error.errors()
        ]
        raise HTTPException(
            status_code=422, detail={"error": f"Invalid {label}: {issues[0]['message']}", "code": "VALIDATION_ERROR", "issues": issues}
        ) from None


def _validate(spec: EntitySpec, values: dict):
    return validate_model(spec.model, values, spec.label.lower())


async def _prepared(db: Executor, spec: EntitySpec, values: dict, existing: dict | None) -> tuple[dict, list | None]:
    model = _validate(spec, values)
    dumped = model.model_dump(mode="python")
    students = dumped.pop("students", None)
    data = {column: dumped.get(api) for api, column in spec.columns.items()}
    if students is not None:
        data["students"] = students
    if spec.prepare:
        data = await spec.prepare(db, data, existing)
    students = data.pop("students", students)
    return data, students


def _bind(spec: EntitySpec, data: dict) -> tuple[list[str], dict]:
    columns = list(spec.columns.values()) + list(spec.derived)
    params = {}
    for column in columns:
        value = data.get(column)
        params[f"v_{column}"] = as_json(value) if column in spec.json_fields else value
    return columns, params


def _value_sql(spec: EntitySpec, column: str) -> str:
    return f"CAST(:v_{column} AS jsonb)" if column in spec.json_fields else f":v_{column}"


async def _files_of(db: Executor, spec: EntitySpec, entity_id: str) -> list[str | None]:
    if spec.key == "albums":
        found = await rows(
            db,
            """SELECT cover_file_id AS f FROM gallery_albums WHERE id = :id
                                  UNION SELECT file_id FROM gallery_items WHERE album_id = :id
                                  UNION SELECT thumbnail_file_id FROM gallery_items WHERE album_id = :id""",
            {"id": entity_id},
        )
        return [row["f"] for row in found]
    if not spec.file_fields:
        return []
    found = await one(db, f"SELECT {', '.join(spec.file_fields)} FROM {spec.table} WHERE id = :id", {"id": entity_id})
    return list(found.values()) if found else []


async def list_items(
    db: Executor, spec: EntitySpec, *, q: str | None, status: str | None, page: int, page_size: int, filters: dict[str, str]
) -> dict:
    page, page_size, offset = page_params(page, page_size, 100)
    clauses = [f"t.{column} = :fixed_{column}" for column in spec.fixed]
    params: dict[str, Any] = {f"fixed_{key}": value for key, value in spec.fixed.items()}
    if q:
        params["q"] = like(q.strip())
        clauses.append("(" + " OR ".join(f"COALESCE(t.{column}::text, '') ILIKE :q" for column in spec.search) + ")")
    if status:
        params["status"] = status
        clauses.append("t.status = :status")
    for api in spec.filters:
        if filters.get(api):
            params[f"f_{api}"] = filters[api][:100]
            clauses.append(f"t.{spec.columns.get(api, api)} = :f_{api}")
    for name, options in spec.custom_filters.items():
        choice = filters.get(name)
        if choice:
            if choice not in options:
                raise bad_request(f"Unknown {name} filter.")
            clauses.append(options[choice])
    where = " AND ".join(clauses) or "TRUE"
    total = await scalar(db, f"SELECT count(*) FROM {spec.table} t {spec.join} WHERE {where}", params)
    extra = f", {spec.select_extra}" if spec.select_extra else ""
    found = await rows(
        db,
        f"""SELECT t.*{extra}, {spec.public_sql} AS public_live, {spec.student_sql} AS student_live
            FROM {spec.table} t {spec.join} WHERE {where} ORDER BY {spec.order_by}, t.id LIMIT :limit OFFSET :offset""",
        {**params, "limit": page_size, "offset": offset},
    )
    return envelope([admin_view(spec, row) for row in found], total, page, page_size)


async def get_item(db: Executor, spec: EntitySpec, entity_id: str) -> dict:
    row = await load_row(db, spec, entity_id)
    if not row:
        raise not_found(spec.label)
    return admin_view(spec, row)


async def preview(db: Executor, spec: EntitySpec, entity_id: str) -> dict:
    row = await load_row(db, spec, entity_id)
    if not row:
        raise not_found(spec.label)
    return {
        "item": spec.public(row),
        "status": row["status"],
        "published_at": row.get("published_at"),
        "public_live": bool(row["public_live"]),
        "student_live": bool(row["student_live"]),
    }


async def create(db: Executor, spec: EntitySpec, actor: dict, body: dict) -> dict:
    data, students = await _prepared(db, spec, body, None)
    entity_id = new_id()
    columns, params = _bind(spec, data)
    fixed_columns = list(spec.fixed)
    params.update({f"fixed_{key}": value for key, value in spec.fixed.items()})
    extra_columns = ["created_by", "updated_by"] if spec.has_created_by else ["updated_by"]
    sort_scope = " AND ".join(f"{column} = :fixed_{column}" for column in fixed_columns) or "TRUE"
    await execute(
        db,
        f"""INSERT INTO {spec.table} (id, {", ".join(fixed_columns + columns + extra_columns)}, status, sort_order, created_at, updated_at)
            VALUES (:id, {
            ", ".join([f":fixed_{c}" for c in fixed_columns] + [_value_sql(spec, c) for c in columns] + [":actor"] * len(extra_columns))
        },
                    'draft', (SELECT COALESCE(MAX(sort_order), 0) + 10 FROM {spec.table} WHERE {sort_scope}), NOW(), NOW())""",
        {**params, "id": entity_id, "actor": actor["id"]},
    )
    if spec.key == "achievements":
        await replace_achievement_students(db, entity_id, students or [])
    await record_revision(db, spec.entity_type, entity_id, "create", await _snapshot(db, spec, entity_id), actor["id"])
    await audit(db, actor["id"], f"content.{spec.entity_type}.created", spec.entity_type, entity_id, {"label": spec.label})
    await sync_public_flags(db, await _files_of(db, spec, entity_id))
    return await get_item(db, spec, entity_id)


async def update(db: Executor, spec: EntitySpec, actor: dict, entity_id: str, patch: dict, *, action: str = "update") -> dict:
    existing = await load_row(db, spec, entity_id, lock=True)
    if not existing:
        raise not_found(spec.label)
    current = _api_values(spec, existing)
    if spec.key == "achievements":
        current["students"] = [{"id": s["id"], "role": s["role"]} for s in await achievement_students(db, entity_id)]
    unknown = set(patch) - set(current)
    if unknown:
        raise bad_request(f"Unknown field(s): {', '.join(sorted(unknown))}.", "VALIDATION_ERROR")
    before_files = await _files_of(db, spec, entity_id)
    data, students = await _prepared(db, spec, {**current, **patch}, existing)
    columns, params = _bind(spec, data)
    assignments = ", ".join(f"{column} = {_value_sql(spec, column)}" for column in columns)
    await execute(
        db,
        f"UPDATE {spec.table} SET {assignments}, updated_by = :actor, updated_at = NOW() WHERE id = :id",
        {**params, "id": entity_id, "actor": actor["id"]},
    )
    if spec.key == "achievements" and students is not None:
        await replace_achievement_students(db, entity_id, students)
    revision = await record_revision(db, spec.entity_type, entity_id, action, await _snapshot(db, spec, entity_id), actor["id"])
    await audit(
        db,
        actor["id"],
        f"content.{spec.entity_type}.{'restored' if action == 'restore' else 'updated'}",
        spec.entity_type,
        entity_id,
        {"revision": revision, "fields": sorted(patch)},
    )
    await sync_public_flags(db, before_files + await _files_of(db, spec, entity_id))
    return await get_item(db, spec, entity_id)


async def change_status(db: Executor, spec: EntitySpec, actor: dict, entity_id: str, action: str, publish_at: datetime | None = None) -> dict:
    existing = await load_row(db, spec, entity_id, lock=True)
    if not existing:
        raise not_found(spec.label)
    params: dict[str, Any] = {"id": entity_id, "actor": actor["id"]}
    if action == "publish" and publish_at and publish_at > datetime.now(UTC):
        if not spec.schedulable:
            raise bad_request(f"{spec.label} entries cannot be scheduled; publish them when ready.", "SCHEDULING_UNSUPPORTED")
        params.update(status=spec.status_for("schedule"), at=publish_at)
        published_sql = "published_at = :at"
    elif action == "publish":
        params["status"] = spec.status_for("publish")
        published_sql = (
            "published_at = CASE WHEN published_at IS NULL OR published_at > NOW() OR status <> 'published' THEN NOW() ELSE published_at END"
        )
    else:
        params["status"] = spec.status_for(action)
        published_sql = "published_at = published_at"
    await execute(db, f"UPDATE {spec.table} SET status = :status, {published_sql}, updated_by = :actor, updated_at = NOW() WHERE id = :id", params)
    label = "scheduled" if params["status"] == "scheduled" else {"publish": "published", "unpublish": "unpublished", "archive": "archived"}[action]
    await record_revision(db, spec.entity_type, entity_id, label, await _snapshot(db, spec, entity_id), actor["id"])
    await audit(
        db,
        actor["id"],
        f"content.{spec.entity_type}.{label}",
        spec.entity_type,
        entity_id,
        {"publish_at": publish_at.isoformat() if publish_at else None},
    )
    await sync_public_flags(db, await _files_of(db, spec, entity_id))
    return await get_item(db, spec, entity_id)


async def delete(db: Executor, spec: EntitySpec, actor: dict, entity_id: str, *, cascade: bool = False) -> None:
    existing = await load_row(db, spec, entity_id, lock=True)
    if not existing:
        raise not_found(spec.label)
    if spec.key == "albums":
        count = await scalar(db, "SELECT count(*) FROM gallery_items WHERE album_id = :id", {"id": entity_id})
        if count and cascade:
            await execute(db, "DELETE FROM gallery_items WHERE album_id = :id", {"id": entity_id})
        elif count:
            raise HTTPException(
                status_code=409,
                detail=f"The album still contains {count} item(s). Move or delete them first.",
                headers={"X-Error-Code": "ALBUM_NOT_EMPTY"},
            )
    files = await _files_of(db, spec, entity_id)
    await execute(db, f"DELETE FROM {spec.table} WHERE id = :id", {"id": entity_id})
    await audit(db, actor["id"], f"content.{spec.entity_type}.deleted", spec.entity_type, entity_id, {"label": spec.label})
    await sync_public_flags(db, files)


async def restore(db: Executor, spec: EntitySpec, actor: dict, entity_id: str, revision: int) -> dict:
    snapshot = await get_revision(db, spec.entity_type, entity_id, revision)
    fields = {api: snapshot[api] for api in spec.columns if api in snapshot}
    if spec.key == "achievements" and "students" in snapshot:
        fields["students"] = snapshot["students"]
    return await update(db, spec, actor, entity_id, fields, action="restore")


async def reorder(db: Executor, spec: EntitySpec, actor: dict, ids: list[str]) -> dict:
    if len(set(ids)) != len(ids):
        raise bad_request("Each id may appear only once.")
    fixed = "".join(f" AND t.{column} = :fixed_{column}" for column in spec.fixed)
    updated = await execute(
        db,
        f"""UPDATE {spec.table} t SET sort_order = o.position * 10, updated_at = NOW(), updated_by = :actor
            FROM unnest(CAST(:ids AS text[])) WITH ORDINALITY AS o(id, position) WHERE t.id = o.id{fixed}""",
        {"ids": ids, "actor": actor["id"], **{f"fixed_{key}": value for key, value in spec.fixed.items()}},
    )
    await audit(db, actor["id"], f"content.{spec.entity_type}.reordered", spec.entity_type, None, {"count": updated})
    return {"ok": True, "updated": updated}


async def bulk(db: Executor, spec: EntitySpec, actor: dict, ids: list[str], action: str) -> dict:
    results = []
    for entity_id in dict.fromkeys(ids):
        try:
            if action == "delete":
                await delete(db, spec, actor, entity_id)
            else:
                await change_status(db, spec, actor, entity_id, action)
            results.append({"id": entity_id, "ok": True})
        except HTTPException as error:
            results.append({"id": entity_id, "ok": False, "error": error.detail if isinstance(error.detail, str) else "Failed."})
    return {"results": results, "succeeded": sum(1 for item in results if item["ok"])}
