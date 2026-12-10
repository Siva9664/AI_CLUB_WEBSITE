"""The per-bank allocation: every bank's quota filled with distinct questions, even when banks share questions."""

import itertools
import random
from collections import Counter

from app.services.assessments.selection import Slot, allocate


def _rows(bank, names, difficulty="easy"):
    return [{"id": f"{bank}-{name}", "bank_id": bank, "name": name, "difficulty": difficulty} for name in names]


def _identity(row):
    return row["name"]


def _check(chosen, slots):
    assert chosen is not None
    assert len({row["name"] for row in chosen}) == len(chosen), "a question was served twice"
    by_slot = Counter(next(slot.name for slot in slots if row in slot.candidates) for row in chosen)
    assert by_slot == {slot.name: slot.quota for slot in slots if slot.quota}


def test_the_overlapping_example_is_solved_in_both_bank_orders():
    one = Slot("bank 1", 1, _rows("b1", "ABC"))
    two = Slot("bank 2", 2, _rows("b2", "AB"))
    for slots in ([one, two], [two, one]):
        for seed in range(50):
            chosen = allocate(slots, _identity, random.Random(seed))
            _check(chosen, slots)
            assert sorted((row["bank_id"], row["name"]) for row in chosen) == [("b1", "C"), ("b2", "A"), ("b2", "B")]


def test_impossible_allocations_are_rejected_not_reduced():
    # Three questions requested, only two different ones exist.
    assert allocate([Slot("1", 1, _rows("b1", "AB")), Slot("2", 2, _rows("b2", "AB"))], _identity, random.Random(1)) is None
    # A quota larger than its own candidates.
    assert allocate([Slot("1", 3, _rows("b1", "AB"))], _identity, random.Random(1)) is None
    # The same question twice inside one bank counts once.
    assert allocate([Slot("1", 2, _rows("b1", "AA"))], _identity, random.Random(1)) is None


def test_difficulty_quotas_with_shared_questions():
    shared_easy = _rows("b1", ["S1", "S2"], "easy")
    bank_one = [Slot("b1:easy", 1, shared_easy + _rows("b1", ["E1"], "easy")), Slot("b1:hard", 1, _rows("b1", ["H1", "S3"], "hard"))]
    bank_two = [Slot("b2:easy", 2, _rows("b2", ["S1", "S2"], "easy")), Slot("b2:hard", 1, _rows("b2", ["S3"], "hard"))]
    for seed in range(50):
        slots = bank_one + bank_two
        random.Random(seed).shuffle(slots)
        chosen = allocate(slots, _identity, random.Random(seed))
        _check(chosen, slots)
        names = {(row["bank_id"], row["name"]) for row in chosen}
        # Bank 2 can only use S1, S2 and S3, so bank 1 must take E1 and H1.
        assert names == {("b1", "E1"), ("b1", "H1"), ("b2", "S1"), ("b2", "S2"), ("b2", "S3")}


def test_different_attempts_receive_different_valid_allocations():
    slots = [Slot("1", 3, _rows("b1", "ABCDEFGH")), Slot("2", 3, _rows("b2", "DEFGHIJK"))]
    seen = set()
    for seed in range(40):
        chosen = allocate(slots, _identity, random.Random(seed))
        _check(chosen, slots)
        seen.add(frozenset((row["bank_id"], row["name"]) for row in chosen))
    assert len(seen) > 10


def _feasible_by_brute_force(slots):
    names = sorted({row["name"] for slot in slots for row in slot.candidates})
    options = [sorted({row["name"] for row in slot.candidates}) for slot in slots]

    def search(index, used):
        if index == len(slots):
            return True
        for pick in itertools.combinations([n for n in options[index] if n not in used], slots[index].quota):
            if search(index + 1, used | set(pick)):
                return True
        return False

    return bool(names) and search(0, frozenset()) or all(slot.quota == 0 for slot in slots)


def test_agrees_with_exhaustive_search_on_random_overlapping_banks():
    for seed in range(300):
        rng = random.Random(seed)
        slots = []
        for index in range(rng.randint(2, 4)):
            names = rng.sample("ABCDEFG", rng.randint(1, 5))
            slots.append(Slot(f"bank {index}", rng.randint(0, 3), _rows(f"b{index}", names)))
        chosen = allocate(slots, _identity, random.Random(seed))
        expected = _feasible_by_brute_force(slots)
        assert (chosen is not None) == expected, f"seed {seed}"
        if expected:
            _check(chosen, slots)


def test_large_allocation_is_fast_and_exact():
    rng = random.Random(7)
    shared = [f"S{i}" for i in range(150)]
    slots = []
    for bank in range(4):
        names = rng.sample(shared, 80) + [f"U{bank}-{i}" for i in range(20)]
        slots.append(Slot(f"bank {bank}", 50, _rows(f"b{bank}", names)))
    chosen = allocate(slots, _identity, rng)
    _check(chosen, slots)
    assert len(chosen) == 200
