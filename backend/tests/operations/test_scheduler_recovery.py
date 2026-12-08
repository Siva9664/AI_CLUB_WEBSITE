"""Scheduler leadership under database connection loss: the leader re-acquires its advisory lock after the
connection is terminated, a standby takes over without ever running a job at the same time as the old leader,
and an unreachable database at start-up does not end the scheduler process."""

import asyncio
from datetime import timedelta

import pytest
from sqlalchemy.exc import OperationalError

from app.workers import scheduler
from app.workers.scheduler import LEADER_LOCK, Job

FAST = {"tick_seconds": 0.05, "standby_seconds": 0.05, "retry_seconds": 0.05, "max_retry_seconds": 0.2}


def leader_pids(sql) -> list[int]:
    rows = sql(
        """SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted AND classid = 0 AND objid = %s
           AND objsubid = 1 AND database = (SELECT oid FROM pg_database WHERE datname = current_database())""",
        (LEADER_LOCK,),
    )
    return [row[0] for row in rows]


async def wait_for(predicate, seconds: float = 10.0) -> None:
    deadline = asyncio.get_running_loop().time() + seconds
    while not predicate():
        if asyncio.get_running_loop().time() > deadline:
            raise AssertionError("condition not reached in time")
        await asyncio.sleep(0.02)


class Probe:
    """A job that records how many runs overlap (across every scheduler in this process)."""

    def __init__(self, duration: float = 0.05):
        self.duration, self.active, self.max_active, self.completed = duration, 0, 0, 0

    async def __call__(self, _db):
        self.active += 1
        self.max_active = max(self.max_active, self.active)
        try:
            await asyncio.sleep(self.duration)
        finally:
            self.active -= 1
        self.completed += 1
        return None


@pytest.fixture
def probe(monkeypatch):
    job_probe = Probe()
    monkeypatch.setattr(scheduler, "REGISTRY", {"t.probe": Job(key="t.probe", func=job_probe, every=timedelta(milliseconds=30))})
    return job_probe


async def stop(*tasks: asyncio.Task) -> None:
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)


async def test_leader_reacquires_the_lock_after_its_connection_is_terminated(sql, probe):
    task = asyncio.create_task(scheduler.run_forever(owner="pytest", **FAST))
    try:
        await wait_for(lambda: probe.completed >= 2 and len(leader_pids(sql)) == 1)
        (old,) = leader_pids(sql)
        sql("SELECT pg_terminate_backend(%s)", (old,))
        await wait_for(lambda: leader_pids(sql) not in ([], [old]))
        before = probe.completed
        await wait_for(lambda: probe.completed >= before + 2)
        assert len(leader_pids(sql)) == 1 and leader_pids(sql) != [old]
        assert not task.done(), "the scheduler process must survive a lost connection"
    finally:
        await stop(task)
    assert probe.max_active == 1


async def test_a_standby_takes_over_and_jobs_never_overlap(sql, probe):
    first = asyncio.create_task(scheduler.run_forever(owner="pytest-a", **FAST))
    second = asyncio.create_task(scheduler.run_forever(owner="pytest-b", **FAST))
    try:
        for _ in range(3):
            await wait_for(lambda: len(leader_pids(sql)) == 1)
            done = probe.completed
            await wait_for(lambda done=done: probe.completed >= done + 2)
            sql("SELECT pg_terminate_backend(%s)", (leader_pids(sql)[0],))
        await wait_for(lambda: len(leader_pids(sql)) == 1)
        done = probe.completed
        await wait_for(lambda: probe.completed >= done + 2)
        assert not first.done() and not second.done()
    finally:
        await stop(first, second)
    assert probe.max_active == 1, "a job ran under two leaders at once"
    owners = {row[0] for row in sql("SELECT DISTINCT owner FROM job_runs WHERE job_key = 't.probe'")}
    assert owners <= {"pytest-a", "pytest-b"} and owners


async def test_an_unreachable_database_at_start_does_not_end_the_scheduler(sql, probe, monkeypatch):
    real_engine = scheduler.engine
    failures = {"left": 3}

    class FlakyEngine:
        def connect(self):
            if failures["left"]:
                failures["left"] -= 1
                raise OperationalError("SELECT 1", {}, ConnectionRefusedError("connection refused"))
            return real_engine.connect()

    monkeypatch.setattr(scheduler, "engine", FlakyEngine())
    task = asyncio.create_task(scheduler.run_forever(owner="pytest", **FAST))
    try:
        await wait_for(lambda: probe.completed >= 2)
        assert failures["left"] == 0 and not task.done()
    finally:
        await stop(task)


async def test_losing_leadership_cancels_running_jobs_before_competing_again(sql, monkeypatch):
    slow = Probe(duration=30)
    monkeypatch.setattr(scheduler, "REGISTRY", {"t.slow": Job(key="t.slow", func=slow, every=timedelta(milliseconds=30))})
    task = asyncio.create_task(scheduler.run_forever(owner="pytest", **FAST))
    try:
        await wait_for(lambda: slow.active == 1)
        sql("SELECT pg_terminate_backend(%s)", (leader_pids(sql)[0],))
        # The old run is cancelled; the new leadership starts the job again, never alongside the old run.
        await wait_for(lambda: len(leader_pids(sql)) == 1 and slow.active == 1, seconds=10)
    finally:
        await stop(task)
    assert slow.max_active == 1 and slow.completed == 0
