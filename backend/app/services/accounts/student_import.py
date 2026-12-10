"""Bulk student import from CSV or XLSX: preview (row-level validation) then an atomic commit.

Rules ported from the legacy importer (server/student-import.js):
- headers are matched by normalised name/alias; duplicate headers are rejected;
- Student Name, Register Number and Email ID are required. Member ID is optional: when it is missing or blank
  the register number is used as the internal member ID (legacy files with only a Member ID column still work);
- formulas, hyperlinks and non-integer numbers are rejected;
- 1 to 500 rows, at most 30 columns, file at most 2 MB;
- duplicates are reported within the file and against existing accounts.
New accounts get a generated temporary password (returned once) and must
change it at first sign-in.
"""

import asyncio
import csv
import hashlib
import io
import re
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime

from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.core.audit import audit
from app.core.database import Executor, execute, rows
from app.core.passwords import hash_password, temporary_password
from app.services import email
from app.services.accounts.students import INSERT_PROFILE, INSERT_USER, StudentFields, insert_params
from app.services.system.common import csv_bytes, fail

MAX_BYTES = 2 * 1024 * 1024
MAX_ROWS = 500
MAX_COLUMNS = 30
MAX_SHEET_ROWS = 5000  # hard cap on rows scanned, including blank formatted rows
HASH_CONCURRENCY = 4

TEMPLATE_HEADERS = ["Student Name", "Register Number", "Email ID", "Department", "Academic Year", "Batch", "Section", "Group"]
ALIASES = {
    "name": {"studentname", "name", "fullname", "officialname"},
    "member_id": {"memberid", "loginid", "userid"},
    "academic_roll_number": {
        "registernumber",
        "registerno",
        "regno",
        "rollno",
        "rollnumber",
        "academicrollnumber",
        "universityrollnumber",
        "academicregisternumber",
        "registerrollnumber",
    },
    "email": {"emailid", "email", "emailaddress", "mail"},
    "department": {"department", "dept"},
    "academic_year": {"academicyear", "year"},
    "batch": {"batch"},
    "section": {"section", "sec"},
    "group": {"group", "team", "groupteam"},
}
FIELD_LABELS = {
    "name": "Student Name",
    "member_id": "Member ID",
    "academic_roll_number": "Register Number",
    "email": "Email ID",
    "department": "Department",
    "academic_year": "Academic Year",
    "batch": "Batch",
    "section": "Section",
    "group": "Group",
}


class ImportFileError(Exception):
    pass


@dataclass
class ImportRow:
    row: int
    values: dict
    errors: list[str] = field(default_factory=list)
    data: StudentFields | None = None

    def dto(self) -> dict:
        return {
            "row": self.row,
            **{key: self.values.get(key, "") for key in FIELD_LABELS},
            "status": "error" if self.errors else "ok",
            "errors": self.errors,
        }


def _key(value: object) -> str:
    return re.sub(r"[^a-z0-9]", "", str(value or "").lower())


def _cell_text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        raise ValueError("Use plain text or numeric cells.")
    if isinstance(value, float):
        if not value.is_integer():
            raise ValueError("Use text format for register numbers and whole numbers for year.")
        value = int(value)
    if isinstance(value, datetime | date):
        raise ValueError("Use plain text cells, not dates.")
    return str(value).strip()


def _read_csv(data: bytes) -> list[list[object]]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ImportFileError("CSV files must be UTF-8 encoded.") from None
    if "\x00" in text:
        raise ImportFileError("The CSV file contains binary data.")
    try:
        return [list(record) for record in csv.reader(io.StringIO(text))]
    except csv.Error as error:
        raise ImportFileError(f"The CSV file could not be read: {error}") from None


def _read_xlsx(data: bytes) -> list[list[object]]:
    from openpyxl import load_workbook

    if data[:4] != b"PK\x03\x04":
        raise ImportFileError("The file is not a valid .xlsx workbook.")
    try:
        book = load_workbook(io.BytesIO(data), read_only=True, data_only=False)
    except Exception as error:  # noqa: BLE001 - any parser failure is a user file problem
        raise ImportFileError("The .xlsx workbook could not be read.") from error
    try:
        sheet = book.worksheets[0] if book.worksheets else None
        if sheet is None:
            raise ImportFileError("The workbook has no worksheets.")
        records: list[list[object]] = []
        for index, cells in enumerate(sheet.iter_rows(max_col=MAX_COLUMNS + 1), start=1):
            if index > MAX_SHEET_ROWS:
                raise ImportFileError(f"Upload at most {MAX_ROWS} student rows.")
            record: list[object] = []
            for cell in cells:
                if getattr(cell, "data_type", None) == "f" or (isinstance(cell.value, str) and cell.value.startswith("=")):
                    record.append(FormulaCell())
                elif getattr(cell, "hyperlink", None):
                    record.append(FormulaCell())
                else:
                    record.append(cell.value)
            while record and (record[-1] is None or (isinstance(record[-1], str) and not record[-1].strip())):
                record.pop()
            records.append(record)
        return records
    finally:
        book.close()


class FormulaCell:
    """Marker for a rejected formula/hyperlink cell."""


def parse_file(filename: str, data: bytes) -> list[ImportRow]:
    if not data:
        raise ImportFileError("Choose a CSV or .xlsx file.")
    if len(data) > MAX_BYTES:
        raise ImportFileError("Import files must be 2 MB or smaller.")
    lower = (filename or "").lower()
    if lower.endswith(".xlsx"):
        records = _read_xlsx(data)
    elif lower.endswith(".csv"):
        records = _read_csv(data)
    else:
        raise ImportFileError("Only .xlsx and .csv files are supported.")
    if not records:
        raise ImportFileError("The file is empty.")
    header = records[0]
    if len(header) > MAX_COLUMNS:
        raise ImportFileError(f"Use at most {MAX_COLUMNS} columns.")
    columns: dict[str, int] = {}
    for index, value in enumerate(header):
        if isinstance(value, FormulaCell):
            raise ImportFileError("Header cells must be plain text.")
        normalised = _key(value)
        for name, aliases in ALIASES.items():
            if normalised in aliases:
                if name in columns:
                    raise ImportFileError(f"Duplicate {FIELD_LABELS[name]} column header.")
                columns[name] = index
    if "member_id" not in columns and "academic_roll_number" not in columns:
        raise ImportFileError("Required headers: Student Name, Register Number, Email ID.")
    if "name" not in columns or "email" not in columns:
        raise ImportFileError("Required headers: Student Name, Register Number, Email ID.")
    body = records[1:]
    filled = sum(1 for record in body if any(isinstance(value, FormulaCell) or str(value or "").strip() for value in record))
    if filled > MAX_ROWS:
        raise ImportFileError(f"Upload at most {MAX_ROWS} student rows.")
    result: list[ImportRow] = []
    for offset, record in enumerate(body, start=2):
        values: dict[str, str] = {}
        errors: list[str] = []
        for name, index in columns.items():
            raw = record[index] if index < len(record) else None
            if isinstance(raw, FormulaCell):
                errors.append(f"{FIELD_LABELS[name]}: use plain values, not formulas or hyperlinks.")
                values[name] = ""
                continue
            try:
                values[name] = _cell_text(raw)
            except ValueError as error:
                errors.append(f"{FIELD_LABELS[name]}: {error}")
                values[name] = ""
        if not any(values.values()) and not errors:
            continue
        values.setdefault("member_id", values.get("academic_roll_number", ""))
        values.setdefault("academic_roll_number", values.get("member_id", ""))
        result.append(ImportRow(row=offset, values=values, errors=errors))
    if not result:
        raise ImportFileError("No student rows found.")
    return result


def _validate_row(item: ImportRow) -> None:
    if not item.values.get("email"):
        item.errors.append("Email ID: required.")
    payload = {key: item.values.get(key, "") for key in FIELD_LABELS}
    year = payload.get("academic_year") or None
    payload["academic_year"] = year
    try:
        item.data = StudentFields(**payload)
    except ValidationError as error:
        for issue in error.errors():
            location = FIELD_LABELS.get(str(issue["loc"][0]), str(issue["loc"][0])) if issue.get("loc") else "Row"
            message = issue.get("msg", "Invalid value.").removeprefix("Value error, ")
            item.errors.append(f"{location}: {message}")


async def validate(db: Executor, items: list[ImportRow]) -> dict:
    existing = await rows(
        db,
        """SELECT lower(u.member_id) AS member_id, lower(u.email) AS email, lower(u.roll_number) AS roll,
                  lower(NULLIF(p.academic_roll_number, '')) AS academic_roll
           FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id""",
    )
    identifiers = {value for row in existing for value in (row["member_id"], row["roll"], row["academic_roll"]) if value}
    emails = {row["email"] for row in existing if row["email"]}
    seen_ids: dict[str, int] = {}
    seen_emails: dict[str, int] = {}
    for item in items:
        _validate_row(item)
        if not item.data:
            continue
        member = item.data.member_id.lower()
        register = item.data.academic_roll_number.lower()
        checks = [("Register Number", register)] + ([("Member ID", member)] if member != register else [])
        for label, value in checks:
            if value in identifiers:
                item.errors.append(f"{label}: already used by an existing account.")
            elif value in seen_ids and seen_ids[value] != item.row:
                item.errors.append(f"{label}: duplicate of row {seen_ids[value]} in this file.")
        for value in {member, register}:
            seen_ids.setdefault(value, item.row)
        if item.data.email:
            if item.data.email in emails:
                item.errors.append("Email ID: already used by an existing account.")
            elif item.data.email in seen_emails:
                item.errors.append(f"Email ID: duplicate of row {seen_emails[item.data.email]} in this file.")
            seen_emails.setdefault(item.data.email, item.row)
    error_rows = [item for item in items if item.errors]
    return {
        "total_rows": len(items),
        "valid_count": len(items) - len(error_rows),
        "error_count": len(error_rows),
        "can_commit": not error_rows,
        "rows": [item.dto() for item in items],
    }


def file_digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


async def commit(db: Executor, actor: dict, items: list[ImportRow], *, send_email: bool, file_name: str, digest: str) -> dict:
    semaphore = asyncio.Semaphore(HASH_CONCURRENCY)

    async def prepare(item: ImportRow) -> tuple[ImportRow, str, str, str]:
        password = temporary_password()
        async with semaphore:
            hashed = await hash_password(password)
        return item, str(uuid.uuid4()), password, hashed

    prepared = await asyncio.gather(*(prepare(item) for item in items))
    try:
        await execute(db, INSERT_USER, [insert_params(user_id, item.data, hashed) for item, user_id, _, hashed in prepared])
        await execute(db, INSERT_PROFILE, [insert_params(user_id, item.data, hashed) for item, user_id, _, hashed in prepared])
    except IntegrityError:
        raise fail(409, "Another account was created with one of these identifiers. Preview the file again.", "DUPLICATE_IDENTITY") from None
    queued = 0
    for item, user_id, _, _ in prepared:
        await audit(
            db,
            actor["id"],
            "student.created",
            "student",
            user_id,
            {"memberId": item.data.member_id, "registerNumber": item.data.academic_roll_number, "mustChangePassword": True, "source": "bulk-import"},
        )
        if send_email and item.data.email:
            if await email.enqueue(
                db,
                "account.created",
                item.data.email,
                {"name": item.data.name, "member_id": item.data.member_id},
                recipient_id=user_id,
                created_by=actor["id"],
            ):
                queued += 1
    await audit(
        db,
        actor["id"],
        "student.import_committed",
        "student-import",
        digest,
        {"fileName": file_name[:200], "created": len(prepared), "emailsQueued": queued},
    )
    credentials = [
        {
            "member_id": item.data.member_id,
            "academic_roll_number": item.data.academic_roll_number,
            "name": item.data.name,
            "email": item.data.email,
            "temporary_password": password,
        }
        for item, _, password, _ in prepared
    ]
    return {"created": len(prepared), "emails_queued": queued, "credentials": credentials}


def credentials_csv(credentials: list[dict]) -> bytes:
    return csv_bytes(
        ["Register Number", "Student Name", "Email ID", "Temporary Password"],
        [[c["academic_roll_number"], c["name"], c["email"] or "", c["temporary_password"]] for c in credentials],
    )
