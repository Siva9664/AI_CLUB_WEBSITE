"""CSV / XLSX question import (preview + commit) and export.

One question per row. Columns (header names are case-insensitive):

  type, difficulty, prompt, option_a .. option_j, correct, accepted_answers,
  explanation, tags, subject, topic, input_format,
  output_format, constraints, sample_input_1..3, sample_output_1..3,
  language, rubric

``correct`` holds option letters (``A`` or ``A,C``); true/false rows may use
``true``/``false``. ``accepted_answers`` and ``tags`` are ``|``-separated.
Exports add ``id``, ``status`` and ``version``, which the importer ignores, so
an export can be edited and re-imported into another bank.
"""

import csv
import io
import string
from typing import Any

from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.assessments.common import problem
from app.services.assessments.questions import (
    QuestionIn,
    content_from_row,
    duplicate_key,
    existing_duplicate_keys,
    validation_messages,
)

LETTERS = string.ascii_uppercase[:10]
OPTION_COLUMNS = [f"option_{letter.lower()}" for letter in LETTERS]
SAMPLE_COLUMNS = [f"sample_{kind}_{n}" for n in (1, 2, 3) for kind in ("input", "output")]
COLUMNS = [
    "type",
    "difficulty",
    "prompt",
    *OPTION_COLUMNS,
    "correct",
    "accepted_answers",
    "explanation",
    "tags",
    "subject",
    "topic",
    "input_format",
    "output_format",
    "constraints",
    *SAMPLE_COLUMNS,
    "language",
    "rubric",
]
EXPORT_ONLY = ["id", "status", "version"]
# Marks are set on each assessment, not on bank questions. Files from older templates may still have a
# default_marks column: it is accepted and ignored.
IGNORED_COLUMNS = ["default_marks"]
REQUIRED = {"type", "difficulty", "prompt"}
TYPE_ALIASES = {
    "mcq": "mcq_single",
    "single": "mcq_single",
    "mcq_single": "mcq_single",
    "multiple_select": "mcq_multi",
    "mcq_multi": "mcq_multi",
    "multi": "mcq_multi",
    "true_false": "true_false",
    "truefalse": "true_false",
    "tf": "true_false",
    "short_answer": "short_answer",
    "short": "short_answer",
    "descriptive": "descriptive",
    "coding": "coding",
}
MAX_ROWS = 2000
MAX_BYTES = 5 * 1024 * 1024
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def _unescape(value: str) -> str:
    # Exports protect spreadsheet formulas with a leading apostrophe.
    if len(value) > 1 and value[0] == "'" and value[1] in "=+-@\t\r":
        return value[1:]
    return value


def read_table(filename: str, content: bytes) -> list[tuple[int, dict[str, str]]]:
    if not content:
        raise problem(422, "The uploaded file is empty.", "IMPORT_INVALID")
    if len(content) > MAX_BYTES:
        raise problem(413, "The import file must be at most 5 MB.", "IMPORT_TOO_LARGE")
    name = (filename or "").lower()
    if name.endswith(".csv"):
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError as error:
            raise problem(422, "CSV files must be UTF-8 encoded.", "IMPORT_INVALID") from error
        table = [[_unescape(cell) for cell in record] for record in csv.reader(io.StringIO(text))]
    elif name.endswith(".xlsx"):
        from openpyxl import load_workbook

        try:
            workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        except Exception as error:  # noqa: BLE001 - any parser failure means an unreadable workbook
            raise problem(422, "The XLSX file could not be read.", "IMPORT_INVALID") from error
        sheet = workbook.worksheets[0]
        table = []
        for record in sheet.iter_rows(values_only=True):
            table.append([_cell(value) for value in record])
            if len(table) > MAX_ROWS + 1:
                break
        workbook.close()
    else:
        raise problem(422, "Upload a .csv or .xlsx file.", "IMPORT_INVALID")
    if not table:
        raise problem(422, "The file has no header row.", "IMPORT_INVALID")
    header = [str(cell).strip().lower() for cell in table[0]]
    while header and not header[-1]:
        header.pop()
    unknown = [column for column in header if column and column not in COLUMNS and column not in EXPORT_ONLY and column not in IGNORED_COLUMNS]
    if unknown:
        raise problem(422, f"Unknown column(s): {', '.join(unknown)}.", "IMPORT_INVALID", allowed_columns=COLUMNS)
    missing = sorted(REQUIRED - set(header))
    if missing:
        raise problem(422, f"Missing required column(s): {', '.join(missing)}.", "IMPORT_INVALID", allowed_columns=COLUMNS)
    if len(header) != len(set(filter(None, header))):
        raise problem(422, "The header row repeats a column.", "IMPORT_INVALID")
    records = []
    for index, record in enumerate(table[1:], start=2):
        values = {column: (str(record[i]) if i < len(record) and record[i] is not None else "").strip() for i, column in enumerate(header) if column}
        if not any(values.values()):
            continue
        records.append((index, values))
    if len(records) > MAX_ROWS:
        raise problem(422, f"Import at most {MAX_ROWS} questions per file.", "IMPORT_TOO_LARGE")
    if not records:
        raise problem(422, "The file contains no question rows.", "IMPORT_INVALID")
    return records


def _split(value: str, separators: str = "|") -> list[str]:
    parts = [value]
    for separator in separators:
        parts = [piece for part in parts for piece in part.split(separator)]
    return [part.strip() for part in parts if part.strip()]


def row_payload(values: dict[str, str]) -> tuple[dict, list[str]]:
    errors: list[str] = []
    raw_type = values.get("type", "").strip().lower().replace(" ", "_").replace("/", "_")
    qtype = TYPE_ALIASES.get(raw_type)
    if not qtype:
        errors.append(f"Unknown type '{values.get('type', '')}'. Use one of: mcq_single, mcq_multi, true_false, short_answer, descriptive, coding.")
    options = [values.get(column, "") for column in OPTION_COLUMNS]
    while options and not options[-1]:
        options.pop()
    correct_raw = values.get("correct", "").strip()
    correct: list[int] = []
    if qtype == "true_false":
        options = []
        token = correct_raw.lower()
        mapping = {"true": 0, "t": 0, "a": 0, "1": 0, "false": 1, "f": 1, "b": 1, "2": 1}
        if token:
            if token in mapping:
                correct = [mapping[token]]
            else:
                errors.append("For true/false rows, 'correct' must be true or false.")
    elif correct_raw:
        for token in _split(correct_raw, ",| ;"):
            upper = token.upper()
            if len(upper) == 1 and upper in LETTERS:
                correct.append(LETTERS.index(upper))
            elif token.isdigit() and 1 <= int(token) <= len(LETTERS):
                correct.append(int(token) - 1)
            else:
                errors.append(f"'correct' value '{token}' is not an option letter (A-J).")
    payload: dict[str, Any] = {
        "type": qtype or "mcq_single",
        "difficulty": values.get("difficulty", "").strip().lower(),
        "prompt": values.get("prompt", ""),
        "options": options if qtype in ("mcq_single", "mcq_multi") else ([] if not any(options) else options),
        "correct_options": correct,
        "accepted_answers": _split(values.get("accepted_answers", "")),
        "explanation": values.get("explanation", ""),
        "tags": _split(values.get("tags", ""), "|,"),
        "rubric": values.get("rubric", ""),
        "subject": values.get("subject", ""),
        "topic": values.get("topic", ""),
    }
    if qtype == "coding":
        samples = []
        for n in (1, 2, 3):
            sample_in, sample_out = values.get(f"sample_input_{n}", ""), values.get(f"sample_output_{n}", "")
            if sample_in or sample_out:
                samples.append({"input": sample_in, "output": sample_out})
        payload["coding"] = {
            "input_format": values.get("input_format", ""),
            "output_format": values.get("output_format", ""),
            "constraints": values.get("constraints", ""),
            "samples": samples,
            "language": values.get("language", ""),
        }
    elif any(values.get(column) for column in ("input_format", "output_format", "constraints", *SAMPLE_COLUMNS)):
        errors.append("Coding columns (formats, constraints, samples) apply only to coding questions.")
    return payload, errors


async def analyse(db: AsyncSession, bank_id: str, records: list[tuple[int, dict[str, str]]]) -> tuple[list[dict], list[tuple[int, QuestionIn]]]:
    existing = await existing_duplicate_keys(db, bank_id)
    seen: dict[str, int] = {}
    results, valid = [], []
    for row_number, values in records:
        payload, errors = row_payload(values)
        question = None
        try:
            question = QuestionIn.model_validate(payload)
        except ValidationError as error:
            errors.extend(validation_messages(error))
        duplicate_of = None
        # Only a row that will be imported can be the original of a duplicate: a valid row that repeats an
        # invalid (skipped) row is imported, not lost.
        if question is not None and not errors:
            key = duplicate_key(question.prompt, question.options)
            if key in seen:
                duplicate_of = {"row": seen[key]}
                errors.append(f"Duplicate of row {seen[key]} in this file.")
            elif key in existing:
                duplicate_of = {"question_id": existing[key]}
                errors.append("Duplicate of a question already in this bank.")
            else:
                seen[key] = row_number
        results.append(
            {
                "row": row_number,
                "valid": not errors,
                "errors": errors,
                "duplicate_of": duplicate_of,
                "type": payload["type"] if question else values.get("type", ""),
                "difficulty": payload["difficulty"],
                "prompt": payload["prompt"][:200],
            }
        )
        if not errors and question is not None:
            valid.append((row_number, question))
    return results, valid


def summary(results: list[dict]) -> dict:
    """Every row is exactly one of: valid (imported), invalid (its own errors) or duplicate (skipped)."""
    duplicates = sum(1 for r in results if r["duplicate_of"])
    valid = sum(1 for r in results if r["valid"])
    return {
        "total_rows": len(results),
        "valid_rows": valid,
        "invalid_rows": len(results) - valid - duplicates,
        "duplicate_rows": duplicates,
        "skipped_rows": len(results) - valid,
    }


# ------------------------------------------------------------------ export


def export_record(row: dict) -> dict[str, str]:
    content = content_from_row(row)
    record = {column: "" for column in EXPORT_ONLY + COLUMNS}
    record.update(
        {
            "id": row["id"],
            "status": row["review_status"],
            "version": str(row["version"]),
            "type": content["type"],
            "difficulty": content["difficulty"],
            "prompt": content["prompt"],
            "explanation": content["explanation"],
            "tags": "|".join(content["tags"]),
            "subject": content["subject"],
            "topic": content["topic"],
            "rubric": content["rubric"],
            "accepted_answers": "|".join(content["accepted_answers"]),
        }
    )
    ids = [option["id"] for option in content["options"]]
    if content["type"] == "true_false":
        record["correct"] = "true" if content["correct_option_ids"] == ids[:1] else "false"
    else:
        for index, option in enumerate(content["options"][: len(LETTERS)]):
            record[OPTION_COLUMNS[index]] = option["text"]
        record["correct"] = ",".join(LETTERS[ids.index(option_id)] for option_id in content["correct_option_ids"])
    if content["coding"]:
        coding = content["coding"]
        record.update(
            {
                "input_format": coding.get("input_format", ""),
                "output_format": coding.get("output_format", ""),
                "constraints": coding.get("constraints", ""),
                "language": coding.get("language", ""),
            }
        )
        for n, sample in enumerate(coding.get("samples", [])[:3], start=1):
            record[f"sample_input_{n}"] = sample.get("input", "")
            record[f"sample_output_{n}"] = sample.get("output", "")
    return record


def csv_safe(value: Any) -> Any:
    if isinstance(value, str) and value.startswith(FORMULA_PREFIXES):
        return "'" + value
    return value


def to_csv(headers: list[str], records: list[list[Any]]) -> bytes:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(headers)
    for record in records:
        writer.writerow([csv_safe(value) for value in record])
    return ("﻿" + buffer.getvalue()).encode("utf-8")


def to_xlsx(sheet_title: str, headers: list[str], records: list[list[Any]]) -> bytes:
    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell
    from openpyxl.styles import Font

    workbook = Workbook(write_only=True)
    sheet = workbook.create_sheet(sheet_title[:31] or "Sheet1")
    header_cells = []
    for title in headers:
        cell = WriteOnlyCell(sheet, value=title)
        cell.font = Font(bold=True)
        header_cells.append(cell)
    sheet.append(header_cells)
    for record in records:
        cells = []
        for value in record:
            cell = WriteOnlyCell(sheet, value=value)
            if isinstance(value, str):
                cell.data_type = "s"  # never interpret text as a formula
            cells.append(cell)
        sheet.append(cells)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def export_questions(rows: list[dict], fmt: str) -> bytes:
    headers = EXPORT_ONLY + COLUMNS
    records = [[record[column] for column in headers] for record in (export_record(row) for row in rows)]
    if fmt == "csv":
        return to_csv(headers, records)
    return to_xlsx("Questions", headers, records)
