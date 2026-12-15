"""Consommateurs d'ingestion MS5 : user.registered et shop.created."""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone

from django.conf import settings

from notifications.email_sender import create_email_sender
from notifications.event_key import resolve_event_key
from notifications.idempotency import run_once
from notifications.messages import render_notification_text
from notifications.models import (
    Contact,
    Notification,
    NotificationChannel,
    NotificationStatus,
    Shop,
)
from notifications.queues import QUEUE_SHOP_CREATED, QUEUE_USER_REGISTERED
from ops.events import consume_queue

logger = logging.getLogger(__name__)


def _is_uuid(value: object) -> bool:
    if not isinstance(value, str):
        return False
    try:
        uuid.UUID(value)
        return True
    except ValueError:
        return False


def _resolve_locale(event: dict) -> str:
    payload = event.get("payload")
    if payload is None:
        payload = event.get("data")
    if isinstance(payload, dict):
        locale = payload.get("locale")
        if isinstance(locale, str) and len(locale) > 0:
            return locale
    return settings.EMAIL_DEFAULT_LOCALE


def _compact_data(input_dict: dict) -> dict:
    return {k: v for k, v in input_dict.items() if v is not None}


def _send_admin_signup_alert(
    *,
    user_id: str,
    role: str,
    email: str | None,
    full_name: str | None,
    locale: str,
) -> None:
    raw = (getattr(settings, "ADMIN_ALERT_EMAIL", "") or "").strip()
    if not raw:
        return
    recipients = [addr.strip() for addr in raw.split(",") if "@" in addr.strip()]
    if not recipients:
        return

    sender = create_email_sender()
    alert_data = _compact_data(
        {
            "userId": user_id,
            "role": role,
            "email": email,
            "fullName": full_name,
        }
    )
    for recipient in recipients:
        try:
            sender.send(
                to=recipient,
                template="admin-user-registered",
                data=alert_data,
                locale=locale,
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "[Ingest] Alerte admin inscription non envoyée (userId=%s): %s",
                user_id,
                exc,
            )


def handle_user_registered(event: dict) -> None:
    payload = event.get("payload")
    if payload is None:
        payload = event.get("data")
    if not isinstance(payload, dict):
        raise ValueError("Payload invalide pour user.registered.")

    user_id = payload.get("userId")
    role = payload.get("role")
    email = payload.get("email")
    full_name = payload.get("fullName")
    if not _is_uuid(user_id) or not isinstance(role, str) or not role.strip():
        raise ValueError("Payload invalide pour user.registered (champs: userId, role).")
    if email is not None and (not isinstance(email, str) or "@" not in email):
        raise ValueError("Payload invalide pour user.registered (champs: email).")

    locale = _resolve_locale(event)
    event_key = resolve_event_key(event)

    def _work() -> bool:
        defaults: dict = {"email": email, "role": role}
        if "fullName" in payload:
            defaults["full_name"] = full_name
        Contact.objects.update_or_create(user_id=user_id, defaults=defaults)

        if email:
            vars_dict = _compact_data({"fullName": full_name, "role": role, "locale": locale})
            title, body = render_notification_text("welcome", vars_dict, locale)
            Notification.objects.create(
                user_id=user_id,
                type="user.registered",
                title=title,
                body=body,
                data=vars_dict,
                channel=NotificationChannel.EMAIL,
                status=NotificationStatus.QUEUED,
                template="welcome",
                attempts=0,
                next_attempt_at=datetime.now(timezone.utc),
            )
        return True

    if run_once(event_key, _work):
        _send_admin_signup_alert(
            user_id=user_id,
            role=role,
            email=email,
            full_name=full_name,
            locale=locale,
        )


def handle_shop_created(event: dict) -> None:
    payload = event.get("payload")
    if payload is None:
        payload = event.get("data")
    if not isinstance(payload, dict):
        raise ValueError("Payload invalide pour shop.created.")

    shop_id = payload.get("shopId")
    owner_id = payload.get("userId") or payload.get("merchantId")
    name = payload.get("name")
    if not _is_uuid(shop_id) or not _is_uuid(owner_id) or not isinstance(name, str) or not name.strip():
        raise ValueError("Payload invalide pour shop.created (champs: shopId, userId/merchantId, name).")

    event_key = resolve_event_key(event)

    def _work() -> None:
        Shop.objects.update_or_create(
            shop_id=shop_id,
            defaults={"user_id": owner_id, "name": name},
        )

    run_once(event_key, _work)


def run_user_registered_consumer() -> None:
    consume_queue(QUEUE_USER_REGISTERED, ["user.registered"], handle_user_registered)


def run_shop_created_consumer() -> None:
    consume_queue(QUEUE_SHOP_CREATED, ["shop.created"], handle_shop_created)
