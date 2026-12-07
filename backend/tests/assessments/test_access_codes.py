"""Rotating six-digit access codes."""

import asyncio
import time
from datetime import UTC, datetime, timedelta

import pytest
from assessment_helpers import create_assessment, create_bank, import_approved, mcq_rows, publish, start

from app.services.assessments import access_codes, clock

SECRET = "11" * 32


def test_code_format_and_rotation_at_window_boundary():
    boundary = datetime(2026, 12, 5, 10, 0, 0, tzinfo=UTC)  # exact multiple of 60 s
    before = access_codes.current(SECRET, boundary - timedelta(seconds=1))
    after = access_codes.current(SECRET, boundary + timedelta(seconds=1))
    assert len(before["code"]) == 6 and before["code"].isdigit()
    assert before["window"] + 1 == after["window"]
    assert before["code"] != after["code"]
    assert before["expires_in"] == 1 and after["expires_in"] == 59
    # Deterministic within a window, distinct across a day of windows (no fixed code).
    assert access_codes.current(SECRET, boundary + timedelta(seconds=50))["code"] == after["code"]
    codes = {access_codes.code_for(SECRET, access_codes.window_of(boundary) + n) for n in range(1440)}
    assert len(codes) > 1400


def test_verify_accepts_previous_window_only_during_grace():
    boundary = datetime(2026, 12, 5, 10, 0, 0, tzinfo=UTC)
    old = access_codes.current(SECRET, boundary - timedelta(seconds=5))["code"]
    new = access_codes.current(SECRET, boundary + timedelta(seconds=5))["code"]
    assert access_codes.verify(SECRET, new, boundary + timedelta(seconds=5)) is not None
    assert access_codes.verify(SECRET, old, boundary + timedelta(seconds=9)) is not None  # grace
    assert access_codes.verify(SECRET, old, boundary + timedelta(seconds=10)) is None  # grace over
    assert access_codes.verify(SECRET, "12345", boundary) is None
    assert access_codes.verify(SECRET, "abcdef", boundary) is None


async def _published(manager, frozen, **overrides):
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(5, "easy"))
    assessment_id = await create_assessment(manager, [bank], frozen.now, **overrides)
    await publish(manager, assessment_id)
    return assessment_id


async def test_admin_code_changes_across_boundary_and_old_code_expires(manager, signed_in, frozen):
    student_api, _ = await signed_in("student")
    boundary = datetime.fromtimestamp((int(frozen.now.timestamp()) // 60 + 1) * 60, UTC)
    frozen.set(boundary - timedelta(seconds=3))
    assessment_id = await _published(manager, frozen)
    first = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).json()
    assert first["expires_in"] == 3 and len(first["code"]) == 6 and first["window_seconds"] == 60
    frozen.set(boundary + timedelta(seconds=1))
    second = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).json()
    assert second["code"] != first["code"] and second["expires_in"] == 59

    frozen.set(boundary + timedelta(seconds=11))  # grace (10 s) has passed: the old code no longer works
    rejected = await start(student_api, assessment_id, first["code"])
    assert rejected.status_code == 403 and rejected.json()["code"] == "INVALID_ACCESS_CODE"
    accepted = await start(student_api, assessment_id, second["code"])
    assert accepted.status_code == 200, accepted.text


async def test_previous_code_accepted_within_grace(manager, signed_in, frozen):
    student_api, _ = await signed_in("student")
    boundary = datetime.fromtimestamp((int(frozen.now.timestamp()) // 60 + 1) * 60, UTC)
    frozen.set(boundary - timedelta(seconds=2))
    assessment_id = await _published(manager, frozen)
    old = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).json()["code"]
    frozen.set(boundary + timedelta(seconds=4))
    response = await start(student_api, assessment_id, old)
    assert response.status_code == 200, response.text


async def test_wrong_code_rejected_rate_limited_and_never_logged(manager, signed_in, frozen, sql):
    student_api, student = await signed_in("student")
    assessment_id = await _published(manager, frozen)
    code = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).json()["code"]
    wrong = f"{(int(code) + 1) % 1_000_000:06d}"
    for _ in range(10):
        response = await start(student_api, assessment_id, wrong)
        assert response.status_code == 403 and response.json()["code"] == "INVALID_ACCESS_CODE"
    limited = await start(student_api, assessment_id, code)
    assert limited.status_code == 429 and limited.json()["code"] == "RATE_LIMITED"
    assert sql("SELECT count(*) FROM assessment_attempts", fetch="one")[0] == 0
    logged = sql("SELECT details::text FROM activity_logs WHERE entity_id = %s", (assessment_id,))
    assert logged and all(code not in text and wrong not in text for (text,) in logged)


async def test_busy_shared_network_never_blocks_a_correct_code(manager, signed_in, frozen, monkeypatch):
    """A whole lab shares one IP: other students' wrong codes must not stop a student with the right code."""
    from app.services.assessments import attempts

    monkeypatch.setattr(attempts, "IP_FAILURE_LIMIT", 2)
    guesser_api, _ = await signed_in("student")
    honest_api, _ = await signed_in("student")
    assessment_id = await _published(manager, frozen)
    code = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).json()["code"]
    wrong = f"{(int(code) + 1) % 1_000_000:06d}"
    for _ in range(3):
        assert (await start(guesser_api, assessment_id, wrong)).json()["code"] == "INVALID_ACCESS_CODE"
    honest = await start(honest_api, assessment_id, code)
    assert honest.status_code == 200, honest.text
    # On a busy network the student who kept guessing waits instead.
    limited = await start(guesser_api, assessment_id, code)
    assert limited.status_code == 429 and limited.json()["code"] == "RATE_LIMITED"


async def test_rotation_never_affects_started_attempt(manager, signed_in, frozen):
    student_api, _ = await signed_in("student")
    assessment_id = await _published(manager, frozen)
    code = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).json()["code"]
    started = (await start(student_api, assessment_id, code)).json()
    frozen.advance(600)  # ten rotations later
    question = started["questions"][0]
    saved = await student_api.put(
        f"/api/v1/student/attempts/{started['attempt_id']}/answers/{question['id']}",
        json={"response": {"option_id": question["options"][0]["id"]}, "client_seq": 1},
    )
    assert saved.status_code == 200 and saved.json()["saved"]
    viewed = await student_api.get(f"/api/v1/student/attempts/{started['attempt_id']}")
    assert viewed.json()["attempt"]["status"] == "in_progress"


async def test_access_code_requires_monitor_permission(signed_in, manager, frozen):
    student_api, _ = await signed_in("student")
    assessment_id = await _published(manager, frozen)
    content_editor, _ = await signed_in("content_editor")
    assert (await content_editor.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).status_code == 403
    assert (await student_api.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).status_code == 403
    evaluator, _ = await signed_in("evaluator")
    assert (await evaluator.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).status_code == 200


@pytest.mark.slow
async def test_real_time_rotation_across_a_60_second_boundary(manager, signed_in):
    """Waits in real time across a rotation boundary (no frozen clock)."""
    clock.unfreeze()
    student_api, _ = await signed_in("student")
    now = clock.now()
    bank = await create_bank(manager)
    await import_approved(manager, bank, mcq_rows(5, "easy"))
    assessment_id = await create_assessment(manager, [bank], now)
    await publish(manager, assessment_id)
    url = f"/api/v1/admin/assessments/{assessment_id}/access-code"
    first = (await manager.get(url)).json()
    first_at = time.time()
    await asyncio.sleep(first["expires_in"] + 11)  # past the boundary and past the 10 s grace
    second = (await manager.get(url)).json()
    second_at = time.time()
    print(
        f"\nreal-time rotation: code {first['code']} at {first_at:.1f} (expires_in {first['expires_in']}); "
        f"code {second['code']} at {second_at:.1f}; elapsed {second_at - first_at:.1f}s"
    )
    assert second["code"] != first["code"]
    stale = await start(student_api, assessment_id, first["code"])
    assert stale.status_code == 403
    fresh = (await manager.get(url)).json()
    assert (await start(student_api, assessment_id, fresh["code"])).status_code == 200


async def test_code_valid_on_arrival_is_honoured_after_server_side_queueing(manager, signed_in, frozen, monkeypatch):
    """Under load a start request can wait past a rotation; the code is judged at the server-measured
    arrival time (capped), so a correct code is not rejected because the server was slow."""
    import time as real_time
    from types import SimpleNamespace

    from app.services.assessments import attempts

    def queued(seconds: float) -> None:
        monkeypatch.setattr(attempts, "time", SimpleNamespace(monotonic=lambda: real_time.monotonic() + seconds))

    student_api, _ = await signed_in("student")
    other_api, _ = await signed_in("student")
    boundary = datetime.fromtimestamp((int(frozen.now.timestamp()) // 60 + 1) * 60, UTC)
    frozen.set(boundary + timedelta(seconds=50))
    assessment_id = await _published(manager, frozen)
    code = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).json()["code"]

    frozen.set(boundary + timedelta(seconds=80))  # next window, past the 10 s grace
    queued(0)
    assert (await start(student_api, assessment_id, code)).status_code == 403  # no queueing: rejected

    queued(200)  # implausible wait: no credit beyond the cap
    assert (await start(other_api, assessment_id, code)).status_code == 403

    queued(30)  # arrived at boundary+50 while the code was current, processed 30 s later
    accepted = await start(student_api, assessment_id, code)
    assert accepted.status_code == 200, accepted.text


def test_edge_arrival_stamp_is_used_only_when_trusted_and_plausible(monkeypatch):
    from app.core.config import settings
    from app.middleware.request_context import arrival_monotonic

    now_mono, now_wall = 5_000.0, 1_800_000_000.0
    monkeypatch.setattr(settings, "trust_edge_request_start", False)
    assert arrival_monotonic(f"t={now_wall - 30}", now_mono, now_wall) == now_mono  # not trusted: ignored
    monkeypatch.setattr(settings, "trust_edge_request_start", True)
    assert arrival_monotonic(f"t={now_wall - 30:.3f}", now_mono, now_wall) == pytest.approx(now_mono - 30)
    assert arrival_monotonic(f"{now_wall - 12.5}", now_mono, now_wall) == pytest.approx(now_mono - 12.5)
    assert arrival_monotonic(f"t={now_wall + 5}", now_mono, now_wall) == now_mono  # from the future
    assert arrival_monotonic(f"t={now_wall - 500}", now_mono, now_wall) == now_mono  # older than the 120 s cap
    for bad in ("", "t=", "t=abc", "t=1e9", "t=-5", "1800000000;drop"):
        assert arrival_monotonic(bad, now_mono, now_wall) == now_mono


async def test_code_valid_when_request_reached_nginx_is_accepted_after_socket_queueing(manager, signed_in, frozen, monkeypatch):
    """The 2-CPU load test refused 6 correct codes: their requests waited in a busy worker's socket queue,
    before the application could stamp them, past the rotation and grace. Behind Nginx the arrival stamp
    (X-Request-Start) is used, so a code that was valid when the request reached the server is accepted."""
    from app.core.config import settings

    student_api, _ = await signed_in("student")
    other_api, _ = await signed_in("student")
    boundary = datetime.fromtimestamp((int(frozen.now.timestamp()) // 60 + 1) * 60, UTC)
    frozen.set(boundary + timedelta(seconds=50))
    assessment_id = await _published(manager, frozen)
    code = (await manager.get(f"/api/v1/admin/assessments/{assessment_id}/access-code")).json()["code"]
    url = f"/api/v1/student/assessments/{assessment_id}/start"

    frozen.set(boundary + timedelta(seconds=80))  # processed in the next window, past the 10 s grace
    stamp = {"X-Request-Start": f"t={time.time() - 30:.3f}"}  # reached Nginx at boundary+50, code then current

    monkeypatch.setattr(settings, "trust_edge_request_start", False)
    assert (await student_api.post(url, json={"access_code": code}, headers=stamp)).status_code == 403  # not trusted

    monkeypatch.setattr(settings, "trust_edge_request_start", True)
    old_stamp = {"X-Request-Start": f"t={time.time() - 300:.3f}"}  # beyond the cap: no credit
    assert (await other_api.post(url, json={"access_code": code}, headers=old_stamp)).status_code == 403
    accepted = await student_api.post(url, json={"access_code": code}, headers=stamp)
    assert accepted.status_code == 200, accepted.text
