"""Persisted shop-suspension state (MS3).

Translation of Node ``shopSuspension.service.ts``: a shop is suspended while
its row exists and ``reactivated_at`` is null. Stale/out-of-order events are
ignored so redeliveries never resurrect an old state.
"""

from __future__ import annotations

from datetime import datetime

from django.utils import timezone

from .models import ShopSuspension


def _to_datetime(value, fallback):
    if value is None:
        return fallback
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return fallback
    else:
        return fallback
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone.utc)
    return parsed


def is_shop_suspended(shop_id: str) -> bool:
    if not shop_id:
        return False
    row = ShopSuspension.objects.filter(shop_id=shop_id).first()
    if row is None or row.reactivated_at is not None:
        return False
    return row.suspended_at <= timezone.now()


def get_suspension(shop_id: str) -> ShopSuspension | None:
    return ShopSuspension.objects.filter(shop_id=shop_id).first()


def mark_shop_suspended(*, shop_id: str, reason=None, suspended_at=None, source_event_id=None) -> None:
    now = timezone.now()
    when = _to_datetime(suspended_at, now)
    existing = ShopSuspension.objects.filter(shop_id=shop_id).first()
    if existing and not existing.reactivated_at and existing.suspended_at > when:
        return  # stale duplicate / out-of-order
    ShopSuspension.objects.update_or_create(
        shop_id=shop_id,
        defaults={
            "reason": reason if reason is not None else (existing.reason if existing else None),
            "source_event_id": (
                source_event_id if source_event_id is not None
                else (existing.source_event_id if existing else None)
            ),
            "suspended_at": when,
            "reactivated_at": None,
        },
    )


def mark_shop_reactivated(*, shop_id: str, reactivated_at=None, source_event_id=None) -> None:
    now = timezone.now()
    when = _to_datetime(reactivated_at, now)
    existing = ShopSuspension.objects.filter(shop_id=shop_id).first()
    if existing and existing.reactivated_at and existing.reactivated_at >= when:
        return
    ShopSuspension.objects.update_or_create(
        shop_id=shop_id,
        defaults={
            "reason": None,
            "source_event_id": (
                source_event_id if source_event_id is not None
                else (existing.source_event_id if existing else None)
            ),
            "suspended_at": when,
            "reactivated_at": when,
        },
    )


def list_suspended_shop_ids() -> list[str]:
    now = timezone.now()
    rows = (
        ShopSuspension.objects.filter(reactivated_at__isnull=True, suspended_at__lte=now)
        .values_list("shop_id", flat=True)
    )
    return list(rows)
