"""Citation and content validation for report text (narrative output and administrator edits).

A text block is ``{"text": str, "refs": [int], "kind"?: "statistic", "title"?: str}``. Rules:

* every block cites at least one source that is in the report's reference list, except statistics, which the digest
  computes from the database (narrative output may not claim to be a statistic);
* text carries no links or markup: sources are cited by reference number only;
* for narrative output, a number or a quotation must appear in the sources the block cites, so that no statistic,
  date or quotation can be invented; a trend must be supported by at least two sources.
"""

import re

from fastapi import HTTPException

TEXT_SECTIONS = ("executive_summary", "developments", "trends", "education", "takeaways")
LIMITS = {"executive_summary": 6, "developments": 20, "trends": 8, "education": 8, "takeaways": 8}
MAX_TEXT = 1200
MAX_TITLE = 220
MAX_NOTE = 2000
LINK = re.compile(r"https?://|www\.|\]\(|<[a-z/!]", re.IGNORECASE)
NUMBER = re.compile(r"\d+(?:[.,]\d+)*")
QUOTE = re.compile(r"[“\"]([^”\"]{12,})[”\"]")
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


class InvalidBlock(ValueError):
    pass


def _clean(value: object, limit: int) -> str:
    text = CONTROL.sub("", str(value or "")).strip()
    if len(text) > limit:
        raise InvalidBlock(f"Text longer than {limit} characters.")
    return text


def _numbers(text: str) -> set[str]:
    return {match.replace(",", "") for match in NUMBER.findall(text)}


def block(raw: object, allowed: set[int], *, evidence: dict[int, str] | None = None, min_refs: int = 1, titled: bool = False) -> dict:
    """A validated block. ``evidence`` (ref -> source text) turns on the narrative checks for numbers and quotes."""
    if not isinstance(raw, dict):
        raise InvalidBlock("Not an object.")
    text = _clean(raw.get("text"), MAX_TEXT)
    title = _clean(raw.get("title"), MAX_TITLE) if titled else ""
    refs_raw = raw.get("refs") or []
    if not isinstance(refs_raw, list) or not all(isinstance(ref, int) and not isinstance(ref, bool) for ref in refs_raw):
        raise InvalidBlock("References must be a list of numbers.")
    refs = list(dict.fromkeys(refs_raw))
    statistic = raw.get("kind") == "statistic" and evidence is None
    if not text and not title:
        raise InvalidBlock("Empty text.")
    if LINK.search(text) or LINK.search(title):
        raise InvalidBlock("Links and markup are not allowed; cite sources by number.")
    unknown = [ref for ref in refs if ref not in allowed]
    if unknown:
        raise InvalidBlock(f"Unknown source reference {unknown[0]}.")
    if not statistic and len(refs) < min_refs:
        raise InvalidBlock("Every statement must cite its source." if min_refs == 1 else f"Cite at least {min_refs} sources.")
    if evidence is not None:
        cited = " ".join(evidence.get(ref, "") for ref in refs)
        invented = _numbers(f"{title} {text}") - _numbers(cited)
        if invented:
            raise InvalidBlock(f"The number {sorted(invented)[0]} does not appear in the cited sources.")
        lowered = cited.lower()
        for quote in QUOTE.findall(f"{title} {text}"):
            if quote.strip().lower() not in lowered:
                raise InvalidBlock("A quotation does not appear in the cited sources.")
    result: dict = {"text": text, "refs": refs}
    if titled:
        result["title"] = title
    if statistic:
        result["kind"] = "statistic"
    return result


def edited_sections(body: dict, refs: set[int]) -> dict:
    """Validate an administrator's edit of the text sections and the editor's note (422 on the first problem)."""
    result: dict = {}
    for section in TEXT_SECTIONS:
        if section not in body:
            continue
        items = body[section]
        if not isinstance(items, list) or len(items) > LIMITS[section]:
            raise _unprocessable(f"{section.replace('_', ' ').capitalize()}: at most {LIMITS[section]} items.")
        checked = []
        for index, item in enumerate(items, start=1):
            try:
                checked.append(block(item, refs, titled=section == "developments"))
            except InvalidBlock as error:
                raise _unprocessable(f"{section.replace('_', ' ').capitalize()}, item {index}: {error}") from None
        result[section] = checked
    if "editor_note" in body:
        try:
            note = _clean(body.get("editor_note"), MAX_NOTE)
        except InvalidBlock as error:
            raise _unprocessable(f"Editor's note: {error}") from None
        if LINK.search(note):
            raise _unprocessable("Editor's note: links and markup are not allowed.")
        result["editor_note"] = note
    return result


def _unprocessable(message: str) -> HTTPException:
    return HTTPException(status_code=422, detail={"error": message, "code": "VALIDATION_ERROR", "issues": [message]})
