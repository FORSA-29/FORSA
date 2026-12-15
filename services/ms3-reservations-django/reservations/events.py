"""
Deterministic reservation event publisher.

Same contract as Node ``reservationEvents.service.ts`` + ``@forsa/common``:
``eventId`` is UUIDv5(namespace, "<type>:<reservationId>") with the frozen
namespace, so a republish produces the *same* id and consumers stay
idempotent. Delivery uses MS2's reliable publisher (confirm_delivery,
persistent messages, retries) via ``common.events.publish_event``.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

from common.errors import ApiError
from common.events import publish_event

logger = logging.getLogger(__name__)

# Frozen namespace from docs/events.md (do not change).
EVENT_NAMESPACE = uuid.UUID("0f9c8b1e-2f4a-5b6c-8d7e-1a2b3c4d5e6f")


def build_deterministic_event_id(event_type: str, reservation_id: str) -> str:
    return str(uuid.uuid5(EVENT_NAMESPACE, f"{event_type}:{reservation_id}"))


def publish_reservation_event(event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Publish one reservation event; returns the wire envelope."""
    reservation_id = str(payload.get("reservationId") or "unknown")
    event_id = build_deterministic_event_id(event_type, reservation_id)
    envelope: dict[str, Any] = {
        "eventId": event_id,
        "type": event_type,
        "occurredAt": None,  # filled by build_event-style stamping below
        "payload": payload,
        "data": payload,
    }
    from django.utils import timezone

    from common.values import iso_z

    envelope["occurredAt"] = iso_z(timezone.now())

    last_error: Exception | None = None
    for attempt in range(3):
        try:
            if publish_event(envelope):
                return envelope
            raise ApiError("RabbitMQ publish returned false", code="INTERNAL_ERROR", status=500)
        except Exception as exc:  # noqa: BLE001 - retry then bubble like Node
            last_error = exc
            if attempt < 2:
                import time

                time.sleep(0.1 * (attempt + 1))
    assert last_error is not None
    raise last_error
