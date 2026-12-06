"""Small helpers shared by the accounts, portals and operations routes."""

import csv
import io
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from urllib.parse import quote

from fastapi import HTTPException, Query
from fastapi.responses import Response

from app.api.deps import NO_STORE

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
MEMBER_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{2,79}$")
REGISTER_NUMBER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/-]{2,39}$")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def fail(status_code: int, message: str, code: str | None = None, **extra: Any) -> HTTPException:
    headers = {"X-Error-Code": code} if code else None
    detail: Any = message
    if extra:
        detail = {"error": message, **extra}
    return HTTPException(status_code=status_code, detail=detail, headers=headers)


def not_found(what: str = "Record") -> HTTPException:
    return fail(404, f"{what} not found.", "NOT_FOUND")


@dataclass(frozen=True)
class PageParams:
    page: int
    page_size: int

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size


def page_params(page: int = Query(1, ge=1, le=100000), page_size: int = Query(25, ge=1, le=100)) -> PageParams:
    return PageParams(page=page, page_size=page_size)


def paged(items: list, total: int, params: PageParams) -> dict:
    return {"items": items, "total": int(total or 0), "page": params.page, "page_size": params.page_size}


def is_uuid(value: str | None) -> bool:
    return bool(value) and bool(UUID_RE.match(value))


def iso(value: Any) -> Any:
    if isinstance(value, datetime | date):
        return value.isoformat()
    return value


def date_range(start: date | None, end: date | None) -> tuple[datetime | None, datetime | None]:
    """Inclusive calendar-day range (UTC) as [start, end + 1 day)."""
    if start and end and start > end:
        raise fail(422, "Enter a valid ordered date range.", "INVALID_DATE_RANGE")
    lower = datetime.combine(start, time.min, tzinfo=UTC) if start else None
    upper = datetime.combine(end + timedelta(days=1), time.min, tzinfo=UTC) if end else None
    return lower, upper


def like_pattern(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def spreadsheet_safe(value: Any) -> Any:
    """Neutralise spreadsheet formula injection in exported cells."""
    if value is None:
        return ""
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, bool | int | float):
        return value
    text = str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


def csv_bytes(headers: list[str], rows: list[list[Any]]) -> bytes:
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow(headers)
    for row in rows:
        writer.writerow([spreadsheet_safe(value) for value in row])
    return buffer.getvalue().encode("utf-8-sig")


def xlsx_bytes(sheet_name: str, headers: list[str], rows: list[list[Any]], text_columns: set[str] | None = None) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    book = Workbook()
    sheet = book.active
    sheet.title = sheet_name[:31]
    sheet.append(headers)
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    for row in rows:
        sheet.append([spreadsheet_safe(value) for value in row])
    text_columns = text_columns or set()
    for index, header in enumerate(headers, start=1):
        letter = sheet.cell(row=1, column=index).column_letter
        sheet.column_dimensions[letter].width = min(48, max(14, len(header) + 4))
        if header in text_columns:
            for (cell,) in sheet.iter_rows(min_row=2, min_col=index, max_col=index):
                cell.number_format = "@"
    sheet.freeze_panes = "A2"
    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


def download(content: bytes, filename: str, media_type: str) -> Response:
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f"attachment; filename=\"{filename}\"; filename*=UTF-8''{quote(filename)}",
            "X-Content-Type-Options": "nosniff",
            **NO_STORE,
        },
    )


def table_download(fmt: str, stem: str, sheet: str, headers: list[str], rows: list[list[Any]],
                   text_columns: set[str] | None = None) -> Response:
    if fmt == "xlsx":
        return download(xlsx_bytes(sheet, headers, rows, text_columns), f"{stem}.xlsx", XLSX_MEDIA_TYPE)
    return download(csv_bytes(headers, rows), f"{stem}.csv", "text/csv; charset=utf-8")
