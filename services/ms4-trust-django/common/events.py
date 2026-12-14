"""Domain event builder and RabbitMQ publisher entrypoint."""

from __future__ import annotations

import logging
import uuid
from typing import Any

from django.utils import timezone

from common.values import iso_z

logger = logging.getLogger(__name__)


def build_event(
    event_type: str,
    payload: dict[str, Any],
    event_id: str | None = None,
    correlation_id: str | None = None,
) -> dict[str, Any]:
    event: dict[str, Any] = {
        "eventId": event_id or str(uuid.uuid4()),
        "type": event_type,
        "occurredAt": iso_z(timezone.now()),
        "payload": payload,
    }
    if correlation_id:
        event["correlationId"] = correlation_id
    return event


def publish_event(event: dict[str, Any]) -> bool:
    """Publish a domain event to RabbitMQ via ``messaging.rabbitmq``."""
    from messaging.rabbitmq import publish_to_exchange

    return publish_to_exchange(event)
