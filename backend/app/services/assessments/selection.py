"""Question selection (exact per-difficulty / unrestricted draws) and served snapshots."""

import secrets
from decimal import Decimal

from app.core.database import from_json
from app.services.assessments.common import DIFFICULTIES, marks

_rng = secrets.SystemRandom()
DIFFICULTY_ORDER = {"EASY": 0, "MEDIUM": 1, "HARD": 2}
SHUFFLE_OPTION_TYPES = ("mcq_single", "mcq_multi")


class InsufficientPool(Exception):
    def __init__(self, issues: list[str]):
        super().__init__(" ".join(issues))
        self.issues = issues


def requested_counts(difficulty_mode: str, counts: dict[str, int], total: int) -> dict[str, int]:
    if difficulty_mode == "unrestricted":
        return {"total": int(total)}
    return {level: int(counts.get(level, 0)) for level in DIFFICULTIES if int(counts.get(level, 0)) > 0}


def available_counts(pool: list[dict]) -> dict[str, int]:
    result = {level: 0 for level in DIFFICULTIES}
    for item in pool:
        result[str(item["difficulty"]).lower()] += 1
    result["total"] = len(pool)
    return result


def shortages(available: dict[str, int], requested: dict[str, int]) -> list[str]:
    issues = []
    for level, wanted in requested.items():
        have = available.get(level, 0)
        if have < wanted:
            label = "questions in total" if level == "total" else f"{level} questions"
            issues.append(f"Not enough approved {label}: requested {wanted}, available {have}.")
    return issues


def draw(pool: list[dict], requested: dict[str, int], key: str = "id") -> list[dict]:
    """Uniformly sample exactly the requested counts without repeating a question."""
    issues = shortages(available_counts(pool), requested)
    if issues:
        raise InsufficientPool(issues)
    if "total" in requested:
        chosen = _rng.sample(pool, requested["total"])
    else:
        chosen = []
        for level, wanted in requested.items():
            candidates = [item for item in pool if str(item["difficulty"]).lower() == level]
            chosen.extend(_rng.sample(candidates, wanted))
    if len({item[key] for item in chosen}) != len(chosen):
        raise RuntimeError("Question draw produced a duplicate question.")
    return chosen


def ordered(chosen: list[dict], randomize: bool) -> list[dict]:
    items = list(chosen)
    if randomize:
        _rng.shuffle(items)
        return items
    return sorted(items, key=lambda item: (DIFFICULTY_ORDER.get(str(item["difficulty"]).upper(), 1), item.get("position", 0)))


def served_snapshot(pool_row: dict, position: int, randomize_options: bool) -> dict:
    """Immutable per-attempt copy of a frozen pool question, options in served order."""
    content = from_json(pool_row["content_json"], {})
    options = list(content.get("options", []))
    if randomize_options and content.get("type") in SHUFFLE_OPTION_TYPES:
        _rng.shuffle(options)
    return {
        "schema": 2,
        "pool_question_id": pool_row["id"],
        "bank_question_id": content["question_id"],
        "bank_id": content.get("bank_id"),
        "version_id": int(pool_row["version_id"]),
        "version": content.get("version"),
        "position": position,
        "type": content["type"],
        "difficulty": content["difficulty"],
        "prompt": content["prompt"],
        "options": options,
        "correct_option_ids": content.get("correct_option_ids", []),
        "accepted_answers": content.get("accepted_answers", []),
        "explanation": content.get("explanation", ""),
        "tags": content.get("tags", []),
        "coding": content.get("coding"),
        "rubric": content.get("rubric", ""),
        "marks": str(marks(pool_row["marks"])),
        "negative_marks": str(marks(pool_row.get("negative_marks") or Decimal("0"))),
    }


STUDENT_KEYS = ("type", "prompt", "options", "coding")


def student_question(attempt_question: dict) -> dict:
    """What a student may see of a served question: never keys, explanations, marks or rubric."""
    snapshot = from_json(attempt_question["snapshot_json"], {})
    coding = snapshot.get("coding")
    view = {
        "id": attempt_question["question_id"],
        "position": int(attempt_question["position"]),
        "type": snapshot["type"],
        "prompt": snapshot["prompt"],
        "options": [{"id": option["id"], "text": option["text"]} for option in snapshot.get("options", [])],
    }
    if coding:
        view["coding"] = {
            "input_format": coding.get("input_format", ""),
            "output_format": coding.get("output_format", ""),
            "constraints": coding.get("constraints", ""),
            "samples": [{"input": s.get("input", ""), "output": s.get("output", "")} for s in coding.get("samples", [])],
            "language": coding.get("language", ""),
        }
    return view
