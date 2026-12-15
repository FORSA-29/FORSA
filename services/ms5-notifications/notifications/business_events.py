"""Consommateurs d'événements métier MS5 (réservations, commerçants, utilisateurs, offres)."""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone

from django.conf import settings

from notifications.event_key import resolve_business_event_key
from notifications.idempotency import run_once
from notifications.messages import render_notification_text
from notifications.models import (
    Contact,
    Notification,
    NotificationChannel,
    NotificationStatus,
    Shop,
)
from notifications.queues import (
    MERCHANT_EVENTS,
    OFFER_EVENTS,
    QUEUE_MERCHANTS,
    QUEUE_OFFERS,
    QUEUE_RESERVATIONS,
    QUEUE_REVIEWS,
    QUEUE_USERS,
    RESERVATION_EVENTS,
    REVIEW_EVENTS,
    USER_EVENTS,
)
from ops.events import consume_queue

logger = logging.getLogger(__name__)

RESERVATION_KINDS = {
    "reservation.created": "reservation-created-customer",
    "reservation.accepted": "reservation-accepted",
    "reservation.refused": "reservation-refused",
    "reservation.cancelled": "reservation-cancelled-customer",
    "reservation.picked_up": "reservation-picked-up",
    "reservation.expired": "reservation-expired",
}

RESERVATION_TEMPLATES = {
    "reservation.created": "reservation-created",
    "reservation.accepted": "reservation-accepted",
    "reservation.refused": "reservation-refused",
    "reservation.cancelled": "reservation-cancelled",
    "reservation.picked_up": "reservation-picked-up",
    "reservation.expired": "reservation-expired",
}

MERCHANT_KINDS = {
    "merchant.approved": "merchant-approved",
    "merchant.rejected": "merchant-rejected",
    "merchant.suspended": "merchant-suspended",
    "merchant.reactivated": "merchant-reactivated",
}

MERCHANT_TEMPLATES = dict(MERCHANT_KINDS)

USER_KINDS = {
    "user.suspended": "user-suspended",
    "user.reactivated": "user-reactivated",
}

USER_TEMPLATES = dict(USER_KINDS)

OFFER_KINDS = {
    "offer.date_verified": "offer-date-verified",
    "offer.manual_review": "offer-manual-review",
    "offer.date_verified.rejected": "offer-date-rejected",
}

OFFER_TEMPLATES = dict(OFFER_KINDS)

REVIEW_KINDS = {
    "review.created": "review-created",
}

REVIEW_TEMPLATES = dict(REVIEW_KINDS)


def _is_uuid(value: object) -> bool:
    if not isinstance(value, str):
        return False
    try:
        uuid.UUID(value)
        return True
    except ValueError:
        return False


def _event_type(event: dict) -> str:
    ev_type = event.get("type") or event.get("name")
    if not ev_type:
        raise ValueError("Événement sans routing key.")
    return str(ev_type)


def _payload(event: dict) -> dict:
    raw = event.get("payload")
    if raw is None:
        raw = event.get("data")
    if not isinstance(raw, dict):
        raise ValueError("Payload d'événement invalide.")
    return raw


def _resolve_locale(event: dict) -> str:
    raw = event.get("payload")
    if raw is None:
        raw = event.get("data")
    if isinstance(raw, dict):
        locale = raw.get("locale")
        if isinstance(locale, str) and len(locale) > 0:
            return locale
    return settings.EMAIL_DEFAULT_LOCALE


def _compact(data: dict) -> dict:
    return {k: v for k, v in data.items() if v is not None}


def _make_in_app(
    user_id: str,
    ev_type: str,
    kind: str,
    vars_dict: dict,
    locale: str,
    now: datetime,
) -> Notification:
    title, body = render_notification_text(kind, vars_dict, locale)
    return Notification(
        user_id=user_id,
        type=ev_type,
        title=title,
        body=body,
        data=_compact({**vars_dict, "locale": locale}),
        channel=NotificationChannel.IN_APP,
        status=NotificationStatus.SENT,
        attempts=0,
        sent_at=now,
        next_attempt_at=None,
    )


def _make_email(
    user_id: str,
    ev_type: str,
    kind: str,
    template: str,
    vars_dict: dict,
    locale: str,
    now: datetime,
) -> Notification:
    title, body = render_notification_text(kind, vars_dict, locale)
    return Notification(
        user_id=user_id,
        type=ev_type,
        title=title,
        body=body,
        data=_compact({**vars_dict, "locale": locale}),
        channel=NotificationChannel.EMAIL,
        status=NotificationStatus.QUEUED,
        template=template,
        attempts=0,
        sent_at=None,
        next_attempt_at=now,
    )


def handle_reservation_event(event: dict) -> None:
    ev_type = _event_type(event)
    payload = _payload(event)
    reservation_id = payload.get("reservationId")
    customer_id = payload.get("customerId")
    shop_id = payload.get("shopId")
    offer_id = payload.get("offerId")
    quantity = payload.get("quantity")
    code = payload.get("code")

    if not all(_is_uuid(v) for v in (reservation_id, customer_id, shop_id, offer_id)):
        raise ValueError(f"Payload invalide pour {ev_type} (UUIDs requis).")
    if quantity is not None and (not isinstance(quantity, int) or quantity <= 0):
        raise ValueError(f"Payload invalide pour {ev_type} (quantity invalide).")

    kind = RESERVATION_KINDS.get(ev_type)
    template = RESERVATION_TEMPLATES.get(ev_type)
    if not kind or not template:
        raise ValueError(f"Événement réservation non supporté: {ev_type}")

    locale = _resolve_locale(event)
    event_key = resolve_business_event_key(event)

    def _work() -> None:
        now = datetime.now(timezone.utc)
        shop = Shop.objects.filter(shop_id=shop_id).only("shop_id", "user_id", "name").first()
        if shop is None:
            # Auto-réparation : un payload enrichi (merchantId/shopName) permet
            # de créer la boutique manquante au lieu d'ignorer le commerçant.
            merchant_id = (
                payload.get("merchantId") or payload.get("merchant_id") or payload.get("ownerId")
            )
            if _is_uuid(merchant_id):
                shop, _created = Shop.objects.get_or_create(
                    shop_id=shop_id,
                    defaults={
                        "user_id": merchant_id,
                        "name": payload.get("shopName") or payload.get("shop_name") or "Boutique",
                    },
                )
                logger.warning(
                    "[Notifications] Boutique %s absente : créée depuis le payload (event=%s).",
                    shop_id,
                    ev_type,
                )
        customer_contact = (
            Contact.objects.filter(user_id=customer_id).only("user_id", "email", "full_name").first()
        )

        base_vars = _compact(
            {
                "reservationId": reservation_id,
                "offerId": offer_id,
                "shopName": shop.name if shop else None,
                "quantity": quantity,
            }
        )
        customer_vars = _compact({**base_vars, "code": code})
        rows = [_make_in_app(customer_id, ev_type, kind, customer_vars, locale, now)]

        if customer_contact and customer_contact.email:
            rows.append(
                _make_email(customer_id, ev_type, kind, template, customer_vars, locale, now)
            )
        else:
            logger.warning(
                "[Notifications] Contact introuvable ou sans e-mail (event=%s, userId=%s) — e-mail ignoré.",
                ev_type,
                customer_id,
            )

        if ev_type in {"reservation.created", "reservation.cancelled"}:
            if shop:
                merchant_kind = (
                    "reservation-created-merchant"
                    if ev_type == "reservation.created"
                    else "reservation-cancelled-merchant"
                )
                merchant_template = (
                    "merchant-reservation-created"
                    if ev_type == "reservation.created"
                    else "merchant-reservation-cancelled"
                )
                merchant_contact = (
                    Contact.objects.filter(user_id=shop.user_id)
                    .only("user_id", "email", "full_name")
                    .first()
                )
                merchant_uid = str(shop.user_id)
                # Le commerçant ne reçoit jamais le code de retrait du client.
                rows.append(_make_in_app(merchant_uid, ev_type, merchant_kind, base_vars, locale, now))
                if merchant_contact and merchant_contact.email:
                    rows.append(
                        _make_email(
                            merchant_uid,
                            ev_type,
                            merchant_kind,
                            merchant_template,
                            base_vars,
                            locale,
                            now,
                        )
                    )
                else:
                    logger.warning(
                        "[Notifications] Contact introuvable ou sans e-mail (event=%s, userId=%s) — e-mail ignoré.",
                        ev_type,
                        merchant_uid,
                    )
            else:
                logger.warning(
                    "[Notifications] Boutique introuvable (event=%s, shopId=%s) — notification commerçant ignorée.",
                    ev_type,
                    shop_id,
                )

        Notification.objects.bulk_create(rows)

    run_once(event_key, _work)


def handle_merchant_event(event: dict) -> None:
    ev_type = _event_type(event)
    payload = _payload(event)
    shop_id = payload.get("shopId")
    user_id = payload.get("userId") or payload.get("merchantId")
    if not _is_uuid(shop_id) or not _is_uuid(user_id):
        raise ValueError(f"Payload invalide pour {ev_type} (shopId et userId/merchantId requis).")

    kind = MERCHANT_KINDS.get(ev_type)
    template = MERCHANT_TEMPLATES.get(ev_type)
    if not kind or not template:
        raise ValueError(f"Événement commerçant non supporté: {ev_type}")

    locale = _resolve_locale(event)
    event_key = resolve_business_event_key(event)

    def _work() -> None:
        now = datetime.now(timezone.utc)
        shop = Shop.objects.filter(shop_id=shop_id).only("shop_id", "user_id", "name").first()
        contact = Contact.objects.filter(user_id=user_id).only("user_id", "email", "full_name").first()

        # Repli payload : si l'ingestion user.registered / shop.created a été
        # manquée (MS5 arrêté à l'inscription), l'e-mail de décision admin ne
        # doit pas être perdu. MS4 joint shopName ; l'e-mail peut aussi venir
        # du payload. On répare alors Contact/Shop au passage (auto-guérison).
        payload_shop_name = payload.get("shopName") or payload.get("name")
        payload_email = payload.get("email") or payload.get("merchantEmail")
        if shop is None and isinstance(payload_shop_name, str) and payload_shop_name.strip():
            Shop.objects.update_or_create(
                shop_id=shop_id,
                defaults={"user_id": user_id, "name": payload_shop_name},
            )
            shop = Shop.objects.filter(shop_id=shop_id).only("shop_id", "user_id", "name").first()
        if contact is None and isinstance(payload_email, str) and "@" in payload_email:
            Contact.objects.update_or_create(
                user_id=user_id,
                defaults={
                    "email": payload_email,
                    "full_name": payload.get("fullName"),
                    "role": "MERCHANT",
                },
            )
            contact = (
                Contact.objects.filter(user_id=user_id)
                .only("user_id", "email", "full_name")
                .first()
            )

        vars_dict = _compact(
            {
                "shopName": (shop.name if shop else None) or payload_shop_name,
                "reason": payload.get("reason"),
            }
        )
        rows = [_make_in_app(user_id, ev_type, kind, vars_dict, locale, now)]
        recipient = (contact.email if contact else None) or payload_email
        if recipient:
            rows.append(_make_email(user_id, ev_type, kind, template, vars_dict, locale, now))
        else:
            logger.warning(
                "[Notifications] Contact introuvable ou sans e-mail (event=%s, userId=%s) — e-mail ignoré.",
                ev_type,
                user_id,
            )

        Notification.objects.bulk_create(rows)

    run_once(event_key, _work)


def handle_user_event(event: dict) -> None:
    ev_type = _event_type(event)
    payload = _payload(event)
    user_id = payload.get("userId")
    if not _is_uuid(user_id):
        raise ValueError(f"Payload invalide pour {ev_type} (userId requis).")

    kind = USER_KINDS.get(ev_type)
    template = USER_TEMPLATES.get(ev_type)
    if not kind or not template:
        raise ValueError(f"Événement utilisateur non supporté: {ev_type}")

    locale = _resolve_locale(event)
    event_key = resolve_business_event_key(event)

    def _work() -> None:
        now = datetime.now(timezone.utc)
        contact = Contact.objects.filter(user_id=user_id).only("user_id", "email", "full_name").first()

        # Même repli payload que pour les commerçants (voir ci-dessus).
        payload_email = payload.get("email")
        if contact is None and isinstance(payload_email, str) and "@" in payload_email:
            Contact.objects.update_or_create(
                user_id=user_id,
                defaults={
                    "email": payload_email,
                    "full_name": payload.get("fullName"),
                    "role": payload.get("role") or "CUSTOMER",
                },
            )
            contact = (
                Contact.objects.filter(user_id=user_id)
                .only("user_id", "email", "full_name")
                .first()
            )

        vars_dict = _compact(
            {
                "fullName": (contact.full_name if contact else None) or payload.get("fullName"),
                "reason": payload.get("reason"),
            }
        )
        rows = [_make_in_app(user_id, ev_type, kind, vars_dict, locale, now)]
        recipient = (contact.email if contact else None) or payload_email
        if recipient:
            rows.append(_make_email(user_id, ev_type, kind, template, vars_dict, locale, now))
        else:
            logger.warning(
                "[Notifications] Contact introuvable ou sans e-mail (event=%s, userId=%s) — e-mail ignoré.",
                ev_type,
                user_id,
            )

        Notification.objects.bulk_create(rows)

    run_once(event_key, _work)


def handle_offer_event(event: dict) -> None:
    ev_type = _event_type(event)
    payload = _payload(event)
    offer_id = payload.get("offerId")
    shop_id = payload.get("shopId")
    if not _is_uuid(offer_id) or (shop_id is not None and not _is_uuid(shop_id)):
        raise ValueError(f"Payload invalide pour {ev_type} (offerId/shopId invalide).")

    kind = OFFER_KINDS.get(ev_type)
    template = OFFER_TEMPLATES.get(ev_type)
    if not kind or not template:
        raise ValueError(f"Événement offre non supporté: {ev_type}")

    locale = _resolve_locale(event)
    event_key = resolve_business_event_key(event)

    def _work() -> None:
        now = datetime.now(timezone.utc)
        shop = (
            Shop.objects.filter(shop_id=shop_id).only("shop_id", "user_id", "name").first()
            if shop_id
            else None
        )
        if not shop:
            logger.warning(
                "[Notifications] Boutique introuvable (event=%s, shopId=%s) — notification offre ignorée.",
                ev_type,
                shop_id or "absent",
            )
            return

        owner_id = str(shop.user_id)
        contact = Contact.objects.filter(user_id=owner_id).only("user_id", "email", "full_name").first()
        vars_dict = _compact(
            {
                "offerId": offer_id,
                "shopName": shop.name,
                "verifiedDate": payload.get("verifiedDate"),
                "reason": payload.get("rejectionReason"),
            }
        )
        rows = [_make_in_app(owner_id, ev_type, kind, vars_dict, locale, now)]
        if contact and contact.email:
            rows.append(_make_email(owner_id, ev_type, kind, template, vars_dict, locale, now))
        else:
            logger.warning(
                "[Notifications] Contact introuvable ou sans e-mail (event=%s, userId=%s) — e-mail ignoré.",
                ev_type,
                owner_id,
            )

        Notification.objects.bulk_create(rows)

    run_once(event_key, _work)


def handle_review_event(event: dict) -> None:
    ev_type = _event_type(event)
    payload = _payload(event)
    review_id = payload.get("reviewId")
    shop_id = payload.get("shopId")
    offer_id = payload.get("offerId")
    rating = payload.get("rating")

    if not _is_uuid(review_id) or not _is_uuid(shop_id):
        raise ValueError(f"Payload invalide pour {ev_type} (reviewId et shopId requis).")
    if offer_id is not None and not _is_uuid(offer_id):
        raise ValueError(f"Payload invalide pour {ev_type} (offerId invalide).")
    if rating is not None and (not isinstance(rating, int) or rating < 1 or rating > 5):
        raise ValueError(f"Payload invalide pour {ev_type} (rating invalide).")

    kind = REVIEW_KINDS.get(ev_type)
    template = REVIEW_TEMPLATES.get(ev_type)
    if not kind or not template:
        raise ValueError(f"Événement avis non supporté: {ev_type}")

    locale = _resolve_locale(event)
    event_key = resolve_business_event_key(event)

    def _work() -> None:
        now = datetime.now(timezone.utc)
        shop = Shop.objects.filter(shop_id=shop_id).only("shop_id", "user_id", "name").first()
        if not shop:
            logger.warning(
                "[Notifications] Boutique introuvable (event=%s, shopId=%s) — notification avis ignorée.",
                ev_type,
                shop_id,
            )
            return

        owner_id = str(shop.user_id)
        contact = Contact.objects.filter(user_id=owner_id).only("user_id", "email", "full_name").first()
        vars_dict = _compact(
            {
                "reviewId": review_id,
                "offerId": offer_id,
                "shopName": shop.name,
                "rating": rating,
            }
        )
        rows = [_make_in_app(owner_id, ev_type, kind, vars_dict, locale, now)]
        if contact and contact.email:
            rows.append(_make_email(owner_id, ev_type, kind, template, vars_dict, locale, now))
        else:
            logger.warning(
                "[Notifications] Contact introuvable ou sans e-mail (event=%s, userId=%s) — e-mail ignoré.",
                ev_type,
                owner_id,
            )

        Notification.objects.bulk_create(rows)

    run_once(event_key, _work)


def run_reservations_consumer() -> None:
    consume_queue(QUEUE_RESERVATIONS, list(RESERVATION_EVENTS), handle_reservation_event)


def run_merchants_consumer() -> None:
    consume_queue(QUEUE_MERCHANTS, list(MERCHANT_EVENTS), handle_merchant_event)


def run_users_consumer() -> None:
    consume_queue(QUEUE_USERS, list(USER_EVENTS), handle_user_event)


def run_offers_consumer() -> None:
    consume_queue(QUEUE_OFFERS, list(OFFER_EVENTS), handle_offer_event)


def run_reviews_consumer() -> None:
    consume_queue(QUEUE_REVIEWS, list(REVIEW_EVENTS), handle_review_event)
