"""Africa/Algiers calendar helpers (the "same-day expiry" business rule)."""

from __future__ import annotations

from datetime import datetime, time, timezone as dt_timezone
from zoneinfo import ZoneInfo

from django.utils import timezone as django_timezone

ALGIERS = ZoneInfo("Africa/Algiers")


def algiers_calendar_date(value: datetime) -> str:
    """Return ``YYYY-MM-DD`` for the given instant in Africa/Algiers."""
    return django_timezone.localtime(value, ALGIERS).date().isoformat()


def is_same_day_in_algiers(first: datetime, second: datetime) -> bool:
    return algiers_calendar_date(first) == algiers_calendar_date(second)


def algiers_end_of_day(value: datetime) -> datetime:
    """Return 23:59:59.999 in Africa/Algiers converted to UTC for ``value``'s local date."""
    if django_timezone.is_naive(value):
        value = value.replace(tzinfo=dt_timezone.utc)
    local_dt = django_timezone.localtime(value, ALGIERS)
    end_local = datetime.combine(local_dt.date(), time(23, 59, 59, 999000), tzinfo=ALGIERS)
    return end_local.astimezone(dt_timezone.utc)
