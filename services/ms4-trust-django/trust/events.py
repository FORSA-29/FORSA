"""MS4 event publisher — Node ``publishTrustEvent`` parity.

Callers publish only after their DB transaction commits (views use
``transaction.on_commit``); a broker outage is logged and swallowed, exactly
like the Node implementation (no outbox in this phase).
"""

from __future__ import annotations

import logging
from typing import Any

from common.events import build_event, publish_event

logger = logging.getLogger(__name__)


def publish_trust_event(routing_key: str, payload: dict[str, Any]) -> bool:
    event = build_event(routing_key, payload)
    ok = publish_event(event)
    if not ok:
        logger.error(
            "[MS4-RabbitMQ] Échec publication %s (eventId=%s)",
            routing_key,
            event.get("eventId"),
        )
    return ok
