"""Question selection (exact per-difficulty / unrestricted draws) and served snapshots."""

import secrets
from collections import deque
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


def content_identity(content: dict) -> tuple:
    """Normalised identity of a question's content (type, prompt, option texts). Two bank questions with the same
    identity are the same question for a student, so an attempt never contains both."""
    options = tuple(" ".join(str(option.get("text", "")).split()).casefold() for option in content.get("options") or [])
    return (content.get("type"), " ".join(str(content.get("prompt", "")).split()).casefold(), options)


class Slot:
    """One quota of an allocation: exactly `quota` questions chosen from `candidates`."""

    def __init__(self, name: str, quota: int, candidates: list[dict]):
        self.name, self.quota, self.candidates = name, int(quota), candidates


def allocate(slots: list[Slot], identity, rng=None) -> list[dict] | None:
    """Fill every slot's quota with distinct questions, where questions sharing an identity count as one.

    This is a bipartite b-matching (slots with capacities on one side, question identities with capacity one on the
    other), solved with augmenting paths. It finds an allocation whenever one exists, whatever the slot order: a
    question that two banks share is moved to whichever bank needs it. Candidates are tried in random order, so
    different attempts receive different valid allocations. Returns None if no allocation satisfies every quota."""
    rng = rng or _rng
    groups: list[dict[tuple, list[dict]]] = []
    for slot in slots:
        by_identity: dict[tuple, list[dict]] = {}
        for row in slot.candidates:
            by_identity.setdefault(identity(row), []).append(row)
        groups.append(by_identity)
    edges = [list(by_identity) for by_identity in groups]
    for keys in edges:
        rng.shuffle(keys)
    owner: dict[tuple, int] = {}
    held: list[set] = [set() for _ in slots]
    units = [index for index, slot in enumerate(slots) for _ in range(slot.quota)]
    rng.shuffle(units)
    for start in units:
        # Breadth-first search for an augmenting path: start -> identity -> its owner -> another identity ... -> free.
        parent: dict[tuple, int] = {}  # identity -> slot it was reached from
        via: dict[int, tuple] = {}  # slot -> identity it holds that the path takes from it
        seen_slots, queue, found = {start}, deque([start]), None
        while queue and found is None:
            slot_index = queue.popleft()
            for key in edges[slot_index]:
                if key in parent or key in held[slot_index]:
                    continue
                parent[key] = slot_index
                current = owner.get(key)
                if current is None:
                    found = key
                    break
                if current not in seen_slots:
                    seen_slots.add(current)
                    via[current] = key
                    queue.append(current)
        if found is None:
            return None
        key = found
        while True:
            slot_index = parent[key]
            previous = owner.get(key)
            if previous is not None:
                held[previous].discard(key)
            owner[key] = slot_index
            held[slot_index].add(key)
            if slot_index == start:
                break
            key = via[slot_index]
    chosen = []
    for index, keys in enumerate(held):
        for key in keys:
            chosen.append(rng.choice(groups[index][key]))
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
