"""Idempotence transactionnelle appuyée sur processed_events."""
from __future__ import annotations

from typing import Callable, TypeVar

from django.db import IntegrityError, transaction

from notifications.models import ProcessedEvent

T = TypeVar("T")


def claim_processed_event(event_id: str) -> bool:
    try:
        with transaction.atomic():
            ProcessedEvent.objects.create(event_id=event_id)
        return True
    except IntegrityError:
        return False


def run_once(event_id: str, work: Callable[[], T]) -> T | None:
    try:
        with transaction.atomic():
            ProcessedEvent.objects.create(event_id=event_id)
            return work()
    except IntegrityError:
        return None
