"""Consommateur RabbitMQ pour l'événement email.send émis par MS1."""
from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime, timedelta, timezone

from django.conf import settings

from notifications.email_sender import create_email_sender, sanitize_smtp_error
from notifications.email_templates import VALID_AUTH_TEMPLATES, render_email
from notifications.event_key import resolve_event_key
from notifications.idempotency import claim_processed_event
from notifications.models import (
    Contact,
    Notification,
    NotificationChannel,
    NotificationStatus,
    ProcessedEvent,
)
from ops.events import consume_queue
from ops.masking import mask_email

logger = logging.getLogger(__name__)

QUEUE_EMAIL = "q.ms5-notifications.email.send"
_sender = create_email_sender()


def _resolve_user_id_for_email(to: str, raw_user_id: object) -> str | None:
    if isinstance(raw_user_id, str) and raw_user_id.strip():
        try:
            return str(uuid.UUID(raw_user_id.strip()))
        except ValueError:
            pass
    contact = Contact.objects.filter(email__iexact=to).only("user_id").first()
    return str(contact.user_id) if contact else None


def _queue_email_retry(
    *,
    to: str,
    template: str,
    code: object,
    delay_hours: object,
    data: dict,
    locale: str,
    raw_user_id: object,
    error_reason: str,
) -> bool:
    """Met l'e-mail en file d'attente pour réessai si un Contact/userId existe."""
    user_id = _resolve_user_id_for_email(to, raw_user_id)
    if not user_id:
        return False

    retry_data = dict(data or {})
    if code is not None:
        retry_data.setdefault("code", str(code))
    if delay_hours is not None:
        retry_data.setdefault("delayHours", delay_hours)
    retry_data["locale"] = locale

    rendered = render_email(template, retry_data, locale)
    now = datetime.now(timezone.utc)
    backoff_ms = int(getattr(settings, "EMAIL_RETRY_BASE_MS", 60000))
    Notification.objects.create(
        user_id=user_id,
        type="email.send",
        title=rendered.subject,
        body=rendered.text,
        data=retry_data,
        channel=NotificationChannel.EMAIL,
        status=NotificationStatus.QUEUED,
        template=template,
        attempts=1,
        last_error=error_reason[:500],
        next_attempt_at=now + timedelta(milliseconds=backoff_ms),
    )
    return True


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

    locale = payload.get("locale") or settings.EMAIL_DEFAULT_LOCALE
    error_reason = "SMTP_SEND_FAILED"
    try:
        sent = _sender.send(
            to=to,
            template=template,
            code=str(code) if code is not None else None,
            delay_hours=delay_hours,
            data=data,
            locale=locale,
        )
    except Exception as exc:  # noqa: BLE001
        error_reason = sanitize_smtp_error(exc, to)
        logger.error(
            "[EmailConsumer] Échec SMTP non fatal (template=%s, to=%s): %s",
            template,
            mask_email(to),
            error_reason,
        )
        sent = False

    if not sent:
        queued = _queue_email_retry(
            to=to,
            template=template,
            code=code,
            delay_hours=delay_hours,
            data=data,
            locale=locale,
            raw_user_id=payload.get("userId"),
            error_reason=error_reason,
        )
        if queued:
            logger.warning(
                "[EmailConsumer] E-mail mis en file de réessai (template=%s, to=%s).",
                template,
                mask_email(to),
            )
        else:
            logger.warning(
                "[EmailConsumer] Envoi e-mail ignoré sans bloquer le consommateur (template=%s, to=%s).",
                template,
                mask_email(to),
            )

    claim_processed_event(event_id)


def run() -> None:
    consume_queue(QUEUE_EMAIL, ["email.send"], handle_email_send)
