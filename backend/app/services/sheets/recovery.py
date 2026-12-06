"""Controlled user recovery from a members-sheet backup (CSV, XLSX or the live sheet).

Preview classifies every row against the database; apply re-validates the selected rows and writes them in one
transaction. Passwords of existing accounts and every role are left untouched. Only student accounts can be
recovered: administrator rows are preview-only (never applied) and super_admin is never created or modified.
"""

import csv
import io
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy.exc import IntegrityError

from app.core.audit import audit
from app.core.database import Executor, as_json, execute, from_json, one, rows
from app.core.passwords import hash_password, temporary_password
from app.core.permissions import SUPER_ADMIN
from app.services.accounts import users as account_users
from app.services.sheets import export
from app.services.system.common import EMAIL_RE, MEMBER_ID_RE, REGISTER_NUMBER_RE, fail

PREVIEW_TTL = timedelta(minutes=30)
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_ROWS = export.MAX_ROWS
STATUSES = ("active", "inactive", "suspended")
USER_FIELDS = ("member_id", "email", "name", "status")
PROFILE_FIELDS = {
    "department": "department",
    "academic_year": "academic_year",
    "batch": "batch",
    "section": "section",
    "register_number": "academic_roll_number",
}
COMPARED = ("member_id", "register_number", "name", "email", "status", "department", "academic_year", "batch", "section")
STUDENT_ONLY = {"register_number", "department", "academic_year", "batch", "section"}
ACTIONS = ("create", "update", "unchanged", "conflict", "invalid")


def parse_table(filename: str, content: bytes) -> list[list[str]]:
    """Cell rows (header first) from a CSV or XLSX upload."""
    if len(content) > MAX_FILE_BYTES:
        raise fail(413, "The file is too large.", "FILE_TOO_LARGE")
    try:
        if content[:2] == b"PK" or filename.lower().endswith(".xlsx"):
            from openpyxl import load_workbook

            book = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
            sheet = book.active
            return [["" if c is None else str(c) for c in row] for row in sheet.iter_rows(values_only=True)]
        text = content.decode("utf-8-sig")
        return [list(row) for row in csv.reader(io.StringIO(text))]
    except Exception:  # noqa: BLE001
        raise fail(400, "The file could not be read as CSV or XLSX.", "BAD_FILE") from None


def table_to_records(table: list[list[str]]) -> list[tuple[int, dict[str, str]]]:
    """(row number, record) pairs; only exported columns are read, anything else in the file is ignored."""
    if not table:
        raise fail(400, "The file is empty.", "BAD_FILE")
    header = [cell.strip().lower() for cell in table[0]]
    if "user_id" not in header or "member_id" not in header:
        raise fail(400, "The file must have user_id and member_id columns.", "BAD_FILE")
    indexes = {name: header.index(name) for name in export.COLUMNS if name in header}
    records = []
    for number, cells in enumerate(table[1:], start=2):
        if not any(c.strip() for c in cells):
            continue
        records.append((number, {name: (cells[i].strip() if i < len(cells) else "") for name, i in indexes.items()}))
    if len(records) > MAX_ROWS:
        raise fail(413, f"At most {MAX_ROWS} rows can be previewed.", "TOO_MANY_ROWS")
    return records


async def _roles(db: Executor) -> dict[str, str]:
    """Roles recovery may assign: key -> base role. Anything that carries super-admin power is excluded."""
    found = await rows(db, "SELECT key, base_role, permissions FROM roles")
    return {r["key"]: r["base_role"] for r in found if r["key"] != "super_admin" and SUPER_ADMIN not in (from_json(r["permissions"], []) or [])}


def _year(value: str) -> str | None:
    if value == "":
        return ""
    try:
        number = float(value)
    except ValueError:
        return None
    return str(int(number)) if number == int(number) and 0 < number < 100 else None


def validate(raw: dict[str, str], roles: dict[str, str]) -> tuple[dict[str, str], list[str]]:
    data = {name: raw.get(name, "").strip() for name in export.COLUMNS}
    problems: list[str] = []
    try:
        data["user_id"] = str(uuid.UUID(data["user_id"]))
    except ValueError:
        problems.append("user_id is not a valid UUID")
    if not MEMBER_ID_RE.match(data["member_id"]):
        problems.append("member_id is missing or malformed")
    if not data["name"] or len(data["name"]) > 120:
        problems.append("name is required (at most 120 characters)")
    if data["email"] and (len(data["email"]) > 254 or not EMAIL_RE.match(data["email"])):
        problems.append("email is not a valid address")
    role = data["role"]
    if role == "super_admin":
        problems.append("super_admin accounts cannot be recovered")
    elif role not in roles:
        problems.append("role is not an allowed role")
    elif roles[role] == "admin":
        # Administrator privileges are never restored automatically: the row is shown for reference only.
        problems.append("administrator accounts are not recovered automatically; the super administrator re-creates them on the Staff Accounts page")
    if data["status"] not in STATUSES:
        problems.append("status must be active, inactive or suspended")
    if data["register_number"] and not REGISTER_NUMBER_RE.match(data["register_number"]):
        problems.append("register_number is malformed")
    year = _year(data["academic_year"])
    if year is None:
        problems.append("academic_year is not a valid number")
    else:
        data["academic_year"] = year
    for field in ("department", "batch", "section"):
        if len(data[field]) > 100:
            problems.append(f"{field} is too long")
    return data, problems


def _identifiers(data: dict[str, str]) -> set[str]:
    return {v.lower() for v in (data["member_id"], data["register_number"]) if v}


async def _database_state(db: Executor, items: list[dict]) -> tuple[dict[str, dict], list[dict]]:
    """Current export rows for the given user ids and every account that shares an identifier or email with them."""
    ids = [i["data"]["user_id"] for i in items]
    current = await export.load_students(db, ids)
    current_by_id = {uid: dict(zip(export.COLUMNS, values, strict=True)) for uid, values in current.items()}
    for uid, record in (await _roles_of(db, ids)).items():
        current_by_id.setdefault(uid, {}).update(record)
    idents = sorted({x for i in items for x in _identifiers(i["data"])})
    emails = sorted({i["data"]["email"].lower() for i in items if i["data"]["email"]})
    others = await rows(
        db,
        """SELECT u.id, lower(u.member_id) AS member_id, lower(u.email) AS email,
                                      lower(u.roll_number) AS roll, lower(p.academic_roll_number) AS register
                                 FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id
                                WHERE lower(u.member_id) = ANY(:idents) OR lower(u.roll_number) = ANY(:idents)
                                   OR lower(p.academic_roll_number) = ANY(:idents) OR lower(u.email) = ANY(:emails)""",
        {"idents": idents, "emails": emails},
    )
    return current_by_id, others


async def _roles_of(db: Executor, ids: list[str]) -> dict[str, dict]:
    found = await rows(db, "SELECT id, role_key, role FROM users WHERE id = ANY(:ids)", {"ids": ids})
    return {r["id"]: {"exists": "1", "role_key": r["role_key"] or "", "base_role": r["role"]} for r in found}


def classify(items: list[dict], current_by_id: dict[str, dict], others: list[dict]) -> None:
    """Sets action, changes and (appended) problems on each item in place."""
    seen_ids: dict[str, int] = {}
    seen_idents: dict[str, set[str]] = {}
    seen_emails: dict[str, set[str]] = {}
    for item in items:
        data = item["data"]
        if item["action"] == "invalid":
            continue
        seen_ids[data["user_id"]] = seen_ids.get(data["user_id"], 0) + 1
        for ident in _identifiers(data):
            seen_idents.setdefault(ident, set()).add(data["user_id"])
        if data["email"]:
            seen_emails.setdefault(data["email"].lower(), set()).add(data["user_id"])
    owners: dict[str, str] = {}
    for other in others:
        for ident in (other["member_id"], other["roll"], other["register"]):
            if ident:
                owners[ident] = other["id"]
        if other["email"]:
            owners["email:" + other["email"]] = other["id"]
    for item in items:
        if item["action"] == "invalid":
            continue
        data, uid, problems = item["data"], item["data"]["user_id"], item["problems"]
        if seen_ids[uid] > 1:
            problems.append("user_id appears more than once in the file")
        # A row for the account that already owns an identifier keeps it; the other rows in the file
        # that claim it are reported below as "already used by another user".
        for ident in sorted(_identifiers(data)):
            if len(seen_idents[ident]) > 1 and owners.get(ident) != uid:
                problems.append(f"{ident} is used by more than one user in the file")
        email = data["email"].lower()
        if email and len(seen_emails[email]) > 1 and owners.get("email:" + email) != uid:
            problems.append("email is used by more than one user in the file")
        for other in others:
            if other["id"] == uid:
                continue
            owned = {v for v in (other["member_id"], other["roll"], other["register"]) if v}
            if _identifiers(data) & owned:
                problems.append("member_id or register number is already used by another user")
            if data["email"] and other["email"] == data["email"].lower():
                problems.append("email is already used by another user")
        current = current_by_id.get(uid)
        changes: dict[str, list[str]] = {}
        if current is not None and current.get("exists"):
            if current.get("role_key") == "super_admin":
                problems.append("super_admin accounts are not managed by recovery")
            elif current.get("role_key") != data["role"]:
                problems.append("role differs from the current account; recovery does not change roles")
            student = current.get("base_role") == "student"
            for field in COMPARED:
                if field in STUDENT_ONLY and not student:
                    continue
                if (current.get(field) or "") != data[field]:
                    changes[field] = [current.get(field) or "", data[field]]
        problems[:] = list(dict.fromkeys(problems))
        item["changes"] = changes
        if problems:
            item["action"] = "conflict"
        elif current is None or not current.get("exists"):
            item["action"] = "create"
        else:
            item["action"] = "update" if changes else "unchanged"


def summarize(items: list[dict]) -> dict[str, int]:
    return {"total": len(items), **{a: sum(1 for i in items if i["action"] == a) for a in ACTIONS}}


def public_row(item: dict) -> dict:
    data = item["data"]
    return {
        "row": item["row"],
        "user_id": data["user_id"],
        "member_id": data["member_id"],
        "name": data["name"],
        "action": item["action"],
        "changes": item["changes"],
        "problems": item["problems"],
    }


async def build_preview(db: Executor, actor_id: str, source: str, records: list[tuple[int, dict[str, str]]]) -> dict:
    roles = await _roles(db)
    items: list[dict] = []
    for number, raw in records:
        data, problems = validate(raw, roles)
        items.append({"row": number, "data": data, "problems": problems, "changes": {}, "action": "invalid" if problems else "pending"})
    valid = [i for i in items if i["action"] != "invalid"]
    if valid:
        current_by_id, others = await _database_state(db, valid)
        classify(items, current_by_id, others)
    summary = summarize(items)
    preview_id = str(uuid.uuid4())
    expires = datetime.now(UTC) + PREVIEW_TTL
    await execute(db, "DELETE FROM user_recovery_previews WHERE expires_at < NOW() - INTERVAL '1 day'")
    await execute(
        db,
        """INSERT INTO user_recovery_previews (id, created_by, created_at, expires_at, source, rows, summary)
                         VALUES (:id, :by, NOW(), :exp, :src, CAST(:rows AS jsonb), CAST(:summary AS jsonb))""",
        {"id": preview_id, "by": actor_id, "exp": expires, "src": source, "rows": as_json(items), "summary": as_json(summary)},
    )
    await audit(db, actor_id, "recovery.preview", "user_recovery", preview_id, {"source": source, **summary})
    return {"preview_id": preview_id, "expires_at": expires.isoformat(), "summary": summary, "rows": [public_row(i) for i in items]}


async def load_preview(db: Executor, preview_id: str, actor_id: str) -> dict:
    found = await one(
        db,
        """SELECT id, created_by, expires_at, source, rows FROM user_recovery_previews
                             WHERE id = :id AND created_by = :by FOR UPDATE""",
        {"id": preview_id, "by": actor_id},
    )
    if not found:
        raise fail(404, "Preview not found.", "NOT_FOUND")
    if found["expires_at"] <= datetime.now(UTC):
        raise fail(410, "This preview has expired. Create a new one.", "PREVIEW_EXPIRED")
    found["items"] = from_json(found["rows"], [])
    return found


async def apply_selected(db: Executor, actor_id: str, preview: dict, selected_ids: list[str]) -> dict:
    """Re-validate against the current database, then write every applicable selected row in the caller's transaction."""
    by_id = {i["data"]["user_id"]: i for i in preview["items"]}
    skipped: list[dict] = []
    chosen: list[dict] = []
    for uid in dict.fromkeys(selected_ids):
        item = by_id.get(uid)
        if item is None:
            skipped.append({"user_id": uid, "reason": "not part of this preview"})
        elif item["action"] not in ("create", "update"):
            skipped.append({"user_id": uid, "reason": f"row is {item['action']}, nothing to apply"})
        else:
            chosen.append(item)
    roles = await _roles(db)
    fresh: list[dict] = []
    for item in chosen:
        data, problems = validate(item["data"], roles)
        fresh.append(
            {
                "row": item["row"],
                "data": data,
                "problems": problems,
                "changes": {},
                "action": "invalid" if problems else "pending",
                "previewed": item["action"],
            }
        )
    valid = [i for i in fresh if i["action"] != "invalid"]
    if valid:
        current_by_id, others = await _database_state(db, valid)
        classify(valid, current_by_id, others)
    created = updated = 0
    credentials: list[dict] = []
    for item in fresh:
        uid = item["data"]["user_id"]
        if item["action"] == "invalid" or item["action"] == "conflict":
            skipped.append({"user_id": uid, "reason": "; ".join(item["problems"]) or "no longer valid"})
        elif item["action"] != item["previewed"]:
            skipped.append({"user_id": uid, "reason": f"state changed since preview (now {item['action']})"})
        elif item["action"] == "create":
            password = temporary_password()
            await _create(db, actor_id, item["data"], roles[item["data"]["role"]], await hash_password(password))
            credentials.append({"member_id": item["data"]["member_id"], "temporary_password": password})
            created += 1
        else:
            await _update(db, actor_id, item)
            updated += 1
    await audit(
        db,
        actor_id,
        "recovery.applied",
        "user_recovery",
        preview["id"],
        {"created": created, "updated": updated, "skipped": len(skipped), "userIds": list(dict.fromkeys(selected_ids))},
    )
    return {"created": created, "updated": updated, "skipped": skipped, "credentials": credentials}


async def _create(db: Executor, actor_id: str, data: dict[str, str], base_role: str, password_hash: str) -> None:
    perms = (await one(db, "SELECT permissions FROM roles WHERE key = :k", {"k": data["role"]}))["permissions"]
    try:
        await execute(
            db,
            """INSERT INTO users (id, member_id, email, name, password_hash, role, role_key, status, permissions,
                               must_change_password, created_at, updated_at)
                             VALUES (:id, :member_id, :email, :name, :hash, :base, :role_key, :status, CAST(:perms AS jsonb),
                               TRUE, NOW(), NOW())""",
            {
                "id": data["user_id"],
                "member_id": data["member_id"],
                "email": data["email"] or None,
                "name": data["name"],
                "hash": password_hash,
                "base": base_role,
                "role_key": data["role"],
                "status": data["status"],
                "perms": as_json(from_json(perms, [])),
            },
        )
        if base_role == "student":
            await execute(
                db,
                """INSERT INTO student_profiles (user_id, department, academic_year, batch, section, team,
                                   academic_roll_number, description, created_at, updated_at)
                                 VALUES (:id, :department, :year, :batch, :section, '', :register, '', NOW(), NOW())""",
                {
                    "id": data["user_id"],
                    "department": data["department"],
                    "year": int(data["academic_year"]) if data["academic_year"] else None,
                    "batch": data["batch"],
                    "section": data["section"],
                    "register": data["register_number"],
                },
            )
    except IntegrityError:
        raise fail(409, "The member ID, email or register number is already in use.", "DUPLICATE_IDENTITY") from None
    await audit(
        db,
        actor_id,
        "recovery.user_created",
        "user",
        data["user_id"],
        {"memberId": data["member_id"], "role": data["role"], "mustChangePassword": True},
    )


async def _update(db: Executor, actor_id: str, item: dict) -> None:
    data, changes = item["data"], item["changes"]
    user_fields = {f: data[f] or None if f == "email" else data[f] for f in USER_FIELDS if f in changes}
    profile_fields = {
        PROFILE_FIELDS[f]: (int(data[f]) if f == "academic_year" and data[f] else None if f == "academic_year" else data[f])
        for f in PROFILE_FIELDS
        if f in changes
    }
    try:
        if user_fields:
            assignments = ", ".join(f"{k} = :{k}" for k in user_fields)
            await execute(db, f"UPDATE users SET {assignments}, updated_at = NOW() WHERE id = :id", {**user_fields, "id": data["user_id"]})
        if profile_fields:
            await execute(db, "INSERT INTO student_profiles (user_id) VALUES (:id) ON CONFLICT (user_id) DO NOTHING", {"id": data["user_id"]})
            assignments = ", ".join(f"{k} = :{k}" for k in profile_fields)
            await execute(
                db, f"UPDATE student_profiles SET {assignments}, updated_at = NOW() WHERE user_id = :id", {**profile_fields, "id": data["user_id"]}
            )
    except IntegrityError:
        raise fail(409, "The member ID, email or register number is already in use.", "DUPLICATE_IDENTITY") from None
    if "status" in changes and data["status"] != "active":
        await account_users.revoke_sessions(db, data["user_id"])
    await audit(db, actor_id, "recovery.user_updated", "user", data["user_id"], {"memberId": data["member_id"], "changes": changes})


__all__ = ["apply_selected", "build_preview", "load_preview", "parse_table", "table_to_records"]
