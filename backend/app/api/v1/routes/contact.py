"""Public contact form and the administrator enquiry inbox."""

import csv
import hashlib
import hmac
import io
import re
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import NO_STORE, require_permission
from app.core import ratelimit
from app.core.audit import audit
from app.core.config import settings
from app.core.database import execute, get_session, one, rows, scalar
from app.services.content.common import clean_multiline, envelope, like, new_id, not_found, page_params, plain_text
from app.services.content.schemas import Strict
from app.services.content.site import EMAIL, PHONE

router = APIRouter()
PREFIX = ""
TAGS = ["contact"]
Status = Literal["new", "in_progress", "resolved", "spam"]


class ContactIn(Strict):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=254)
    phone: str | None = Field(default=None, max_length=30)
    subject: str = Field(min_length=3, max_length=160)
    message: str = Field(min_length=10, max_length=5000)
    website: str | None = Field(default=None, max_length=500)

    @field_validator("email")
    @classmethod
    def valid_email(cls, value: str) -> str:
        if not EMAIL.match(value):
            raise ValueError("Enter a valid email address.")
        return value.lower()

    @field_validator("phone")
    @classmethod
    def valid_phone(cls, value: str | None) -> str | None:
        if value and not PHONE.match(value):
            raise ValueError("Enter a valid phone number.")
        return value or None


class EnquiryUpdate(Strict):
    status: Status | None = None
    admin_notes: str | None = Field(default=None, max_length=5000)


def _ip_hash(ip: str) -> str:
    return hmac.new(settings.session_secret.encode(), f"contact|{ip}".encode(), hashlib.sha256).hexdigest()


CONTACT_PER_SENDER, CONTACT_PER_NETWORK = 3, 100


@router.post("/public/contact", status_code=201)
async def submit(body: ContactIn, request: Request, response: Response, db: AsyncSession = Depends(get_session)) -> dict:
    # Limited per sender address; the per-network limit is a flood guard sized for a campus behind one NAT address.
    ip = ratelimit.client_ip(request)
    await ratelimit.enforce(db, ratelimit.bucket_key("contact-email", body.email), CONTACT_PER_SENDER, 3600,
                            "Too many messages from this address. Try again later.")
    await ratelimit.enforce(db, ratelimit.bucket_key("contact", ip), CONTACT_PER_NETWORK, 3600,
                            "Too many messages from this network. Try again later.")
    if body.website:
        raise HTTPException(status_code=400, detail="The submission could not be accepted.", headers={"X-Error-Code": "REJECTED"})
    enquiry_id = new_id()
    name, subject = plain_text(body.name, 120), plain_text(body.subject, 160)
    message = clean_multiline(body.message, 5000) or ""
    if len(name) < 2 or len(subject) < 3 or len(message) < 10:
        raise HTTPException(status_code=422, detail="Please complete every required field.", headers={"X-Error-Code": "VALIDATION_ERROR"})
    await execute(
        db,
        """INSERT INTO contact_enquiries (id, name, email, phone, subject, message, ip_hash)
           VALUES (:id, :name, :email, :phone, :subject, :message, :ip_hash)""",
        {"id": enquiry_id, "name": name, "email": body.email, "phone": body.phone, "subject": subject, "message": message,
         "ip_hash": _ip_hash(ip)},
    )
    await db.commit()
    response.headers.update(NO_STORE)
    return {"ok": True, "id": enquiry_id}


ADMIN = "/admin/contact-enquiries"
manage = require_permission("contact:manage")


def _filters(status: str | None, q: str | None, since: date | None, until: date | None,
             archived: bool | None = False) -> tuple[str, dict]:
    clauses, params = ["TRUE"], {}
    if archived is not None:
        clauses.append("e.archived_at IS NOT NULL" if archived else "e.archived_at IS NULL")
    if status:
        clauses.append("e.status = :status")
        params["status"] = status
    if q:
        clauses.append("(e.name ILIKE :q OR e.email ILIKE :q OR e.subject ILIKE :q OR e.message ILIKE :q)")
        params["q"] = like(q.strip())
    if since:
        clauses.append("e.created_at >= :since")
        params["since"] = since
    if until:
        clauses.append("e.created_at < (CAST(:until AS date) + 1)")
        params["until"] = until
    return " AND ".join(clauses), params


COLUMNS = """e.id, e.name, e.email, e.phone, e.subject, e.message, e.status, e.admin_notes, e.created_at, e.updated_at,
  e.resolved_by, u.name AS resolved_by_name, e.archived_at"""


@router.get(ADMIN)
async def list_enquiries(response: Response, status: Status | None = None, q: str | None = Query(None, max_length=200),
                         since: date | None = None, until: date | None = None, archived: bool = False, page: int = Query(1, ge=1),
                         page_size: int = Query(20, ge=1, le=100), user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    response.headers.update(NO_STORE)
    page, page_size, offset = page_params(page, page_size, 100)
    where, params = _filters(status, q, since, until, archived)
    total = await scalar(db, f"SELECT count(*) FROM contact_enquiries e WHERE {where}", params)
    found = await rows(db, f"""SELECT {COLUMNS} FROM contact_enquiries e LEFT JOIN users u ON u.id = e.resolved_by WHERE {where}
                              ORDER BY e.created_at DESC, e.id LIMIT :limit OFFSET :offset""", {**params, "limit": page_size, "offset": offset})
    counts = await rows(db, "SELECT status, count(*) AS count FROM contact_enquiries WHERE archived_at IS NULL GROUP BY status")
    result = envelope(found, total, page, page_size)
    result["counts"] = {row["status"]: int(row["count"]) for row in counts}
    return result


def _cell(value) -> str:
    text = "" if value is None else str(value)
    return "'" + text if re.match(r"^[=+\-@\t\r]", text) else text


@router.get(f"{ADMIN}/export")
async def export_enquiries(status: Status | None = None, q: str | None = Query(None, max_length=200), since: date | None = None,
                           until: date | None = None, archived: bool | None = None, user: dict = Depends(manage),
                           db: AsyncSession = Depends(get_session)) -> Response:
    where, params = _filters(status, q, since, until, archived)
    found = await rows(db, f"SELECT {COLUMNS} FROM contact_enquiries e LEFT JOIN users u ON u.id = e.resolved_by WHERE {where} "
                           "ORDER BY e.created_at DESC LIMIT 20000", params)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    header = ["id", "created_at", "status", "name", "email", "phone", "subject", "message", "admin_notes", "resolved_by_name", "archived_at"]
    writer.writerow(header)
    for row in found:
        writer.writerow([_cell(row[key]) for key in header])
    await audit(db, user["id"], "contact.exported", "contact_enquiry", None, {"rows": len(found), "status": status})
    await db.commit()
    return Response(content=buffer.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="contact-enquiries.csv"', **NO_STORE})


@router.get(f"{ADMIN}/{{enquiry_id}}")
async def get_enquiry(enquiry_id: str, response: Response, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    found = await one(db, f"SELECT {COLUMNS} FROM contact_enquiries e LEFT JOIN users u ON u.id = e.resolved_by WHERE e.id = :id",
                      {"id": enquiry_id})
    if not found:
        raise not_found("Enquiry")
    response.headers.update(NO_STORE)
    return found


@router.patch(f"{ADMIN}/{{enquiry_id}}")
async def update_enquiry(enquiry_id: str, body: EnquiryUpdate, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if not changes:
        raise HTTPException(status_code=400, detail="Nothing to update.")
    existing = await one(db, "SELECT status FROM contact_enquiries WHERE id = :id FOR UPDATE", {"id": enquiry_id})
    if not existing:
        raise not_found("Enquiry")
    sets = ["updated_at = NOW()"]
    params = {"id": enquiry_id, "actor": user["id"]}
    if "status" in changes:
        sets.append("status = :status")
        sets.append("resolved_by = CASE WHEN :status = 'resolved' THEN :actor ELSE resolved_by END")
        params["status"] = changes["status"]
    if "admin_notes" in changes:
        sets.append("admin_notes = :notes")
        params["notes"] = clean_multiline(changes["admin_notes"], 5000) or ""
    await execute(db, f"UPDATE contact_enquiries SET {', '.join(sets)} WHERE id = :id", params)
    await audit(db, user["id"], "contact.updated", "contact_enquiry", enquiry_id,
                {"from": existing["status"], "to": changes.get("status"), "notes_changed": "admin_notes" in changes})
    await db.commit()
    return await one(db, f"SELECT {COLUMNS} FROM contact_enquiries e LEFT JOIN users u ON u.id = e.resolved_by WHERE e.id = :id",
                     {"id": enquiry_id})


async def _set_archived(db: AsyncSession, user: dict, enquiry_id: str, archived: bool) -> dict:
    changed = await execute(db, f"""UPDATE contact_enquiries SET archived_at = {'NOW()' if archived else 'NULL'}, updated_at = NOW()
                                    WHERE id = :id""", {"id": enquiry_id})
    if not changed:
        raise not_found("Enquiry")
    await audit(db, user["id"], "contact.archived" if archived else "contact.unarchived", "contact_enquiry", enquiry_id, {})
    await db.commit()
    return await one(db, f"SELECT {COLUMNS} FROM contact_enquiries e LEFT JOIN users u ON u.id = e.resolved_by WHERE e.id = :id",
                     {"id": enquiry_id})


@router.post(f"{ADMIN}/{{enquiry_id}}/archive")
async def archive_enquiry(enquiry_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    return await _set_archived(db, user, enquiry_id, True)


@router.post(f"{ADMIN}/{{enquiry_id}}/unarchive")
async def unarchive_enquiry(enquiry_id: str, user: dict = Depends(manage), db: AsyncSession = Depends(get_session)) -> dict:
    return await _set_archived(db, user, enquiry_id, False)
