"""Reporting periods in India time (Asia/Kolkata).

A period is half-open, ``[start, end)``, stored in UTC. Daily periods are calendar days, weekly periods run Monday to
Sunday and monthly periods are calendar months, all in India time. A scheduled report covers the most recent
*completed* period and becomes due at the schedule's time on the day the period ends (07:00 by default): the daily
report for 8 December is due on 9 December at 07:00, the weekly report for the week ending Sunday 6 December on
Monday 7 December at 07:00, and the monthly report for November on 1 December at 07:00.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta

from app.workers.scheduler import IST

PERIODIC = ("daily", "weekly", "monthly")
MAX_CUSTOM_DAYS = 366


@dataclass(frozen=True)
class Period:
    kind: str
    start: datetime  # UTC
    end: datetime  # UTC, exclusive

    @property
    def first_day(self) -> date:
        return self.start.astimezone(IST).date()

    @property
    def last_day(self) -> date:
        return (self.end.astimezone(IST) - timedelta(seconds=1)).date()


def _midnight(day: date) -> datetime:
    return datetime.combine(day, time(0, 0), tzinfo=IST).astimezone(UTC)


def _next_month(day: date) -> date:
    return date(day.year + (day.month == 12), day.month % 12 + 1, 1)


def containing(kind: str, day: date) -> Period:
    """The daily, weekly or monthly period that contains ``day`` (an India-time date)."""
    if kind == "daily":
        first, after = day, day + timedelta(days=1)
    elif kind == "weekly":
        first = day - timedelta(days=day.weekday())
        after = first + timedelta(days=7)
    elif kind == "monthly":
        first = day.replace(day=1)
        after = _next_month(first)
    else:
        raise ValueError(f"Unknown periodic report kind: {kind}")
    return Period(kind, _midnight(first), _midnight(after))


def custom(kind: str, first_day: date, last_day: date) -> Period:
    """A category or research report period: ``first_day`` to ``last_day`` inclusive (India time)."""
    if last_day < first_day:
        raise ValueError("The end date must not be before the start date.")
    if (last_day - first_day).days + 1 > MAX_CUSTOM_DAYS:
        raise ValueError(f"A report covers at most {MAX_CUSTOM_DAYS} days.")
    return Period(kind, _midnight(first_day), _midnight(last_day + timedelta(days=1)))


def previous_completed(kind: str, now: datetime) -> Period:
    """The latest period of ``kind`` that has ended by ``now``."""
    today = now.astimezone(IST).date()
    current = containing(kind, today)
    return containing(kind, current.first_day - timedelta(days=1))


def due_at(period: Period, run_at: time) -> datetime:
    """When the scheduled report for ``period`` becomes due: ``run_at`` India time on the day the period ends."""
    return datetime.combine(period.end.astimezone(IST).date(), run_at, tzinfo=IST).astimezone(UTC)


def due(kind: str, now: datetime, run_at: time) -> Period:
    """The most recent period whose scheduled report is due by ``now``."""
    period = previous_completed(kind, now)
    if due_at(period, run_at) > now:
        period = previous_completed(kind, period.start)
    return period


def next_due(kind: str, now: datetime, run_at: time) -> datetime:
    """The next time a report of ``kind`` becomes due after ``now``."""
    period = previous_completed(kind, now)
    when = due_at(period, run_at)
    if when > now:
        return when
    return due_at(containing(kind, now.astimezone(IST).date()), run_at)


def _day(value: date) -> str:
    return f"{value.day} {value.strftime('%B %Y')}"


def label(period: Period) -> str:
    """Human description of the period, e.g. "8 December 2026", "30 November to 6 December 2026", "November 2026"."""
    first, last = period.first_day, period.last_day
    if period.kind == "monthly":
        return first.strftime("%B %Y")
    if first == last:
        return _day(first)
    if first.year == last.year:
        start = f"{first.day} {first.strftime('%B')}" if first.month != last.month else str(first.day)
        return f"{start} to {_day(last)}"
    return f"{_day(first)} to {_day(last)}"


TITLES = {
    "daily": "Daily Technology Report",
    "weekly": "Weekly Technology Report",
    "monthly": "Monthly Technology Report",
    "category": "Technology Report",
    "research": "Research and Innovation Report",
}


def default_title(period: Period, category_label: str | None = None) -> str:
    if period.kind == "category" and category_label:
        return f"{category_label} Report: {label(period)}"
    return f"{TITLES[period.kind]}: {label(period)}"


def slug_base(period: Period) -> str:
    first = period.first_day
    if period.kind == "daily":
        return f"daily-{first.isoformat()}"
    if period.kind == "weekly":
        return f"weekly-{first.isoformat()}"
    if period.kind == "monthly":
        return f"monthly-{first.strftime('%Y-%m')}"
    return f"{period.kind}-{first.isoformat()}-to-{period.last_day.isoformat()}"
