"""Consommateur RabbitMQ pour l'événement email.send émis par MS1."""
from __future__ import annotations

import logging
import time
from datetime import datetime

from django.conf import settings

from notifications.email_sender import create_email_sender
from notifications.email_templates import VALID_AUTH_TEMPLATES
from notifications.event_key import resolve_event_key
from notifications.idempotency import claim_processed_event
from notifications.models import ProcessedEvent
from ops.events import consume_queue
from ops.masking import mask_email

logger = logging.getLogger(__name__)

QUEUE_EMAIL = "q.ms5-notifications.email.send"
_sender = create_email_sender()


def _epoch(value) -> float | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError):
        return None


def handle_email_send(event: dict) -> None:
    payload = event.get("payload") or event.get("data") or {}
    to = payload.get("to")
    if not to:
        logger.warning("[EmailConsumer] Message email.send sans destinataire ignoré.")
        return

    template = payload.get("template")
    if template not in VALID_AUTH_TEMPLATES:
        raise ValueError(f'Unknown email template: "{template}". Routage vers DLQ.')

    event_id = resolve_event_key(event)
    if ProcessedEvent.objects.filter(event_id=event_id).exists():
        logger.info("[EmailConsumer] Événement dupliqué ignoré (eventId=%s).", event_id)
        return

    data = payload.get("data") or {}
    code = payload.get("code") if payload.get("code") is not None else data.get("code")
    delay_hours = (
        payload.get("delayHours")
        if payload.get("delayHours") is not None
        else data.get("delayHours")
    )

    occurred = _epoch(event.get("occurredAt"))
    if occurred is not None and code:
        ttl = (
            settings.EMAIL_RECOVERY_TTL_SECONDS
            if template == "recovery"
            else settings.EMAIL_VERIFY_TTL_SECONDS
        )
        if time.time() > occurred + ttl:
            logger.warning(
                "[EmailConsumer] Code e-mail expiré (> %ss) pour %s. Abandonné.",
                ttl,
                mask_email(to),
            )
            claim_processed_event(event_id)
            return

    sent = _sender.send(
        to=to,
        template=template,
        code=str(code) if code is not None else None,
        delay_hours=delay_hours,
        data=data,
        locale=payload.get("locale") or settings.EMAIL_DEFAULT_LOCALE,
    )
    if not sent:
        logger.error("[EmailConsumer] Envoi refusé par le transport pour %s.", mask_email(to))
        raise RuntimeError("EMAIL_SEND_FAILED")

    claim_processed_event(event_id)


def run() -> None:
    consume_queue(QUEUE_EMAIL, ["email.send"], handle_email_send)
