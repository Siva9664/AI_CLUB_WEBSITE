"""Job scheduler: next-run arithmetic (interval and daily IST) and run bookkeeping in job_runs."""

from datetime import UTC, datetime, time, timedelta

from app.workers import scheduler
from app.workers.scheduler import IST, Job, run_job


async def _noop(_db):
    return None


def test_interval_job_runs_again_after_its_interval():
    job = Job(key="t.every", func=_noop, every=timedelta(seconds=90))
    now = datetime(2026, 12, 7, 10, 0, tzinfo=UTC)
    job.schedule_next(now)
    assert job.next_run == now + timedelta(seconds=90)


def test_daily_job_runs_at_the_ist_time_today_or_tomorrow():
    job = Job(key="t.daily", func=_noop, daily_at_ist=time(6, 0))
    before = datetime(2026, 12, 7, 5, 59, tzinfo=IST)
    job.schedule_next(before.astimezone(UTC))
    assert job.next_run == datetime(2026, 12, 7, 6, 0, tzinfo=IST).astimezone(UTC)
    exactly = datetime(2026, 12, 7, 6, 0, tzinfo=IST)
    job.schedule_next(exactly.astimezone(UTC))
    assert job.next_run == datetime(2026, 12, 8, 6, 0, tzinfo=IST).astimezone(UTC)
    # 06:00 IST is 00:30 UTC.
    assert job.next_run.astimezone(UTC).time() == time(0, 30)


def test_registration_decorators_add_jobs(monkeypatch):
    monkeypatch.setattr(scheduler, "REGISTRY", {})
    scheduler.every("t.registered-every", 30)(_noop)
    scheduler.daily_ist("t.registered-daily", 6)(_noop)
    assert scheduler.REGISTRY["t.registered-every"].every == timedelta(seconds=30)
    daily = scheduler.REGISTRY["t.registered-daily"]
    assert daily.daily_at_ist == time(6, 0) and daily.next_run > datetime.now(UTC)


async def test_run_job_records_success_and_detail(sql):
    async def work(db):
        return {"processed": 3}

    status = await run_job(Job(key="t.success", func=work, every=timedelta(minutes=1)), owner="pytest")
    assert status == "succeeded"
    row = sql("SELECT status, owner, detail, finished_at FROM job_runs WHERE job_key = 't.success'", fetch="one")
    assert row[0] == "succeeded" and row[1] == "pytest" and row[2] == {"processed": 3} and row[3] is not None


async def test_run_job_records_a_failure_without_raising(sql):
    async def broken(db):
        raise RuntimeError("feed unreachable")

    status = await run_job(Job(key="t.failure", func=broken, every=timedelta(minutes=1)), owner="pytest")
    assert status == "failed"
    row = sql("SELECT status, detail FROM job_runs WHERE job_key = 't.failure'", fetch="one")
    assert row[0] == "failed" and row[1] == {"error": "feed unreachable"}
