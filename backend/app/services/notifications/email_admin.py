"""Email templates, outbox and delivery log administration.

Template placeholders are validated so a template can only reference the
values its producer supplies; attribute/index access, conversions and format
specs are rejected because templates are rendered with ``str.format_map``.
Bodies of security-sensitive messages (password reset links) are never
returned by the API.
"""

import string
from datetime import datetime

from app.core.audit import audit
from app.core.config import settings
from app.core.database import Executor, execute, one, rows, scalar
from app.services import email
from app.services.system.common import PageParams, fail, iso, like_pattern

COMMON = {"site_url"}
KNOWN_TEMPLATES: dict[str, tuple[set[str], set[str]]] = {
    # key: (allowed placeholders, required placeholders)
    "auth.password_reset": ({"name", "reset_url"} | COMMON, {"reset_url"}),
    "account.created": ({"name", "member_id"} | COMMON, set()),
    "assessment.announced": ({"name", "title", "opens_at", "closes_at"} | COMMON, {"title"}),
    "assessment.result_released": ({"name", "title"} | COMMON, {"title"}),
    "announcement.general": ({"name", "title", "body"} | COMMON, {"body"}),
    "system.test": ({"name", "transport"} | COMMON, set()),
}
SENSITIVE_TEMPLATES = {"auth.password_reset"}
STATUSES = ("queued", "sending", "sent", "failed", "held", "cancelled")


class TemplateError(ValueError):
    pass


def placeholders(text: str) -> set[str]:
    found: set[str] = set()
    try:
        parsed = list(string.Formatter().parse(text))
    except ValueError as error:
        raise TemplateError(f"Unbalanced braces: {error}. Use {{{{ and }}}} for literal braces.") from None
    for _, field, spec, conversion in parsed:
        if field is None:
            continue
        if not field.isidentifier():
            raise TemplateError(f"Invalid placeholder '{{{field}}}'. Use simple names such as {{name}}.")
        if spec or conversion:
            raise TemplateError(f"Placeholder '{{{field}}}' cannot use a format specification or conversion.")
        found.add(field)
    return found


def rules_for(key: str, current_subject: str, current_body: str) -> tuple[set[str], set[str]]:
    if key in KNOWN_TEMPLATES:
        return KNOWN_TEMPLATES[key]
    try:
        existing = placeholders(current_subject) | placeholders(current_body)
    except TemplateError:
        existing = set()
    return existing | {"name"} | COMMON, set()


def template_dto(row: dict) -> dict:
    allowed, required = rules_for(row["key"], row["subject"], row["body_text"])
    return {
        "key": row["key"],
        "name": row["name"],
        "subject": row["subject"],
        "body_text": row["body_text"],
        "is_system": bool(row["is_system"]),
        "allowed_placeholders": sorted(allowed),
        "required_placeholders": sorted(required),
        "updated_at": iso(row["updated_at"]),
        "updated_by": row["updated_by"],
        "updated_by_name": row.get("updated_by_name"),
    }


TEMPLATE_SELECT = "SELECT t.*, u.name AS updated_by_name FROM email_templates t LEFT JOIN users u ON u.id = t.updated_by"


async def list_templates(db: Executor) -> list[dict]:
    return [template_dto(row) for row in await rows(db, TEMPLATE_SELECT + " ORDER BY t.key")]


async def get_template(db: Executor, key: str, *, lock: bool = False) -> dict:
    row = await one(db, TEMPLATE_SELECT + " WHERE t.key = :key" + (" FOR UPDATE OF t" if lock else ""), {"key": key})
    if not row:
        raise fail(404, "Email template not found.", "NOT_FOUND")
    return row


def validate_template(key: str, subject: str, body: str, current: dict) -> None:
    allowed, required = rules_for(key, current["subject"], current["body_text"])
    try:
        used = placeholders(subject) | placeholders(body)
    except TemplateError as error:
        raise fail(422, str(error), "INVALID_TEMPLATE") from None
    unknown = sorted(used - allowed)
    if unknown:
        raise fail(422, f"Unknown placeholders: {', '.join('{' + name + '}' for name in unknown)}.", "INVALID_TEMPLATE", allowed=sorted(allowed))
    missing = sorted(required - used)
    if missing:
        raise fail(422, f"Required placeholders missing: {', '.join('{' + name + '}' for name in missing)}.", "INVALID_TEMPLATE")
    if "\n" in subject or "\r" in subject:
        raise fail(422, "The subject must be a single line.", "INVALID_TEMPLATE")


async def update_template(db: Executor, actor: dict, key: str, *, name: str | None, subject: str, body: str) -> dict:
    current = await get_template(db, key, lock=True)
    validate_template(key, subject, body, current)
    await execute(
        db,
        """UPDATE email_templates SET name = :name, subject = :subject, body_text = :body, updated_at = NOW(),
                           updated_by = :actor WHERE key = :key""",
        {"name": name or current["name"], "subject": subject, "body": body, "actor": actor["id"], "key": key},
    )
    await audit(
        db,
        actor["id"],
        "email.template_updated",
        "email-template",
        key,
        {"subjectChanged": subject != current["subject"], "bodyChanged": body != current["body_text"]},
    )
    return template_dto(await get_template(db, key))


def preview(subject: str, body: str, context: dict) -> dict:
    sample = {name: context.get(name, f"[{name}]") for name in placeholders(subject) | placeholders(body)}
    return {"subject": email.render(subject, sample), "body_text": email.render(body, sample)}


def outbox_dto(row: dict, include_body: bool = False) -> dict:
    data = {
        "id": row["id"],
        "template_key": row["template_key"],
        "to_address": row["to_address"],
        "recipient_id": row["recipient_id"],
        "subject": row["subject"],
        "status": row["status"],
        "attempts": row["attempts"],
        "last_error": row["last_error"],
        "next_attempt_at": iso(row["next_attempt_at"]),
        "created_at": iso(row["created_at"]),
        "sent_at": iso(row["sent_at"]),
        "created_by": row["created_by"],
    }
    if include_body:
        redacted = row["template_key"] in SENSITIVE_TEMPLATES
        data["body_text"] = None if redacted else row["body_text"]
        data["body_redacted"] = redacted
    return data


async def list_outbox(
    db: Executor, params: PageParams, *, status: str | None, template_key: str | None, q: str | None, start: datetime | None, end: datetime | None
) -> tuple[list[dict], int]:
    where, values = [], {}
    if status:
        where.append("o.status = :status")
        values["status"] = status
    if template_key:
        where.append("o.template_key = :template_key")
        values["template_key"] = template_key
    if q:
        where.append("(o.to_address ILIKE :q OR o.subject ILIKE :q)")
        values["q"] = like_pattern(q)
    if start:
        where.append("o.created_at >= :start")
        values["start"] = start
    if end:
        where.append("o.created_at < :end")
        values["end"] = end
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    total = await scalar(db, f"SELECT count(*) FROM email_outbox o{clause}", values)
    found = await rows(
        db,
        f"SELECT o.* FROM email_outbox o{clause} ORDER BY o.created_at DESC, o.id DESC LIMIT :limit OFFSET :offset",
        {**values, "limit": params.page_size, "offset": params.offset},
    )
    return [outbox_dto(row) for row in found], int(total or 0)


async def get_message(db: Executor, message_id: str) -> dict:
    row = await one(db, "SELECT * FROM email_outbox WHERE id = :id", {"id": message_id})
    if not row:
        raise fail(404, "Email not found.", "NOT_FOUND")
    events = await rows(db, "SELECT * FROM email_delivery_events WHERE outbox_id = :id ORDER BY id", {"id": message_id})
    return {**outbox_dto(row, include_body=True), "delivery_events": [delivery_dto(event) for event in events]}


async def retry(db: Executor, actor: dict, message_id: str) -> dict:
    row = await one(
        db,
        """UPDATE email_outbox SET status = 'queued', attempts = 0, last_error = NULL, next_attempt_at = NOW()
           WHERE id = :id AND status IN ('failed', 'cancelled', 'held') RETURNING id, status""",
        {"id": message_id},
    )
    if not row:
        await get_message(db, message_id)
        raise fail(409, "Only failed, held or cancelled emails can be retried.", "EMAIL_NOT_RETRYABLE")
    await audit(db, actor["id"], "email.retried", "email", message_id, {"transport": email.transport()})
    return await get_message(db, message_id)


async def cancel(db: Executor, actor: dict, message_id: str) -> dict:
    row = await one(
        db,
        """UPDATE email_outbox SET status = 'cancelled' WHERE id = :id AND status IN ('queued', 'held', 'failed')
                          RETURNING id""",
        {"id": message_id},
    )
    if not row:
        await get_message(db, message_id)
        raise fail(409, "Only queued, held or failed emails can be cancelled.", "EMAIL_NOT_CANCELLABLE")
    await audit(db, actor["id"], "email.cancelled", "email", message_id, {})
    return await get_message(db, message_id)


async def summary(db: Executor) -> dict:
    counts = {row["status"]: row["count"] for row in await rows(db, "SELECT status, count(*)::int AS count FROM email_outbox GROUP BY status")}
    return {
        "transport": email.transport(),
        "delivery_enabled": email.transport() == "smtp",
        "counts": {status: counts.get(status, 0) for status in STATUSES},
        "smtp": smtp_status(),
    }


def smtp_status() -> dict:
    """SMTP configuration as the API process sees it. Never includes the username or password."""
    missing = [name for name, value in (("SMTP_HOST", settings.smtp_host), ("SMTP_FROM", settings.smtp_from)) if not value]
    if not settings.email_delivery_enabled:
        missing.append("EMAIL_DELIVERY_ENABLED")
    return {
        "host": settings.smtp_host,
        "port": settings.smtp_port,
        "starttls": settings.smtp_starttls,
        "from": settings.smtp_from,
        "authentication": bool(settings.smtp_username),
        "delivery_enabled_flag": settings.email_delivery_enabled,
        "missing": missing,
        "environment": settings.app_env,
    }


async def send_test(db: Executor, actor: dict, to_address: str) -> dict:
    message_id = await email.enqueue(
        db, "system.test", to_address, {"name": actor.get("name") or "", "transport": email.transport()}, created_by=actor["id"]
    )
    if not message_id:
        raise fail(409, "The system.test template is missing. Run the database migrations.", "TEMPLATE_MISSING")
    await audit(db, actor["id"], "email.test_queued", "email", message_id, {"transport": email.transport()})
    return await get_message(db, message_id)


BULK_LIMIT = 200


async def bulk(db: Executor, actor: dict, action: str, ids: list[str]) -> dict:
    if action == "retry":
        sql = """UPDATE email_outbox SET status = 'queued', attempts = 0, last_error = NULL, next_attempt_at = NOW()
                 WHERE id = ANY(:ids) AND status IN ('failed', 'cancelled', 'held') RETURNING id"""
    else:
        sql = "UPDATE email_outbox SET status = 'cancelled' WHERE id = ANY(:ids) AND status IN ('queued', 'held', 'failed') RETURNING id"
    changed = sorted(row["id"] for row in await rows(db, sql, {"ids": ids}))
    skipped = sorted(set(ids) - set(changed))
    await audit(db, actor["id"], f"email.bulk_{action}", "email", None, {"count": len(changed), "skipped": len(skipped)})
    return {"action": action, "updated": len(changed), "ids": changed, "skipped": skipped}


def delivery_dto(row: dict) -> dict:
    return {
        "id": row["id"],
        "outbox_id": row["outbox_id"],
        "from_status": row["from_status"],
        "to_status": row["to_status"],
        "attempts": row["attempts"],
        "error": row["error"],
        "created_at": iso(row["created_at"]),
        **({"to_address": row["to_address"], "template_key": row["template_key"], "subject": row["subject"]} if "to_address" in row else {}),
    }


async def delivery_log(
    db: Executor, params: PageParams, *, outbox_id: str | None, to_status: str | None, start: datetime | None, end: datetime | None
) -> tuple[list[dict], int]:
    where, values = [], {}
    if outbox_id:
        where.append("e.outbox_id = :outbox_id")
        values["outbox_id"] = outbox_id
    if to_status:
        where.append("e.to_status = :to_status")
        values["to_status"] = to_status
    if start:
        where.append("e.created_at >= :start")
        values["start"] = start
    if end:
        where.append("e.created_at < :end")
        values["end"] = end
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    total = await scalar(db, f"SELECT count(*) FROM email_delivery_events e{clause}", values)
    found = await rows(
        db,
        f"""SELECT e.*, o.to_address, o.template_key, o.subject FROM email_delivery_events e
            JOIN email_outbox o ON o.id = e.outbox_id{clause} ORDER BY e.id DESC LIMIT :limit OFFSET :offset""",
        {**values, "limit": params.page_size, "offset": params.offset},
    )
    return [delivery_dto(row) for row in found], int(total or 0)
