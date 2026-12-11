"""RabbitMQ event consumers for MS2 Catalogue & Search.

Direct Django translation of ``services/ms2-catalogue/src/messaging/consumers.ts``.
Handles incoming domain events from MS1 (merchants, shops), MS4 (offer date
verification), and MS3 (reservation pickup), preserving exact ack/nack->DLQ
semantics and idempotency guards.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from datetime import datetime, timezone as dt_timezone
from typing import Any, Callable

import pika
import pika.exceptions
from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import F, Q
from django.utils import timezone

from catalogue.models import Offer, OfferStatus, ProductType
from common.algiers import algiers_calendar_date
from common.events import build_event, publish_event
from inventory.models import MovementType, StockMovement
from messaging.rabbitmq import QUEUE_SPECS, build_connection_parameters, declare_topology
from messaging.status_mapper import map_shop_status
from shops.models import ShopSnapshot, ShopStatus

logger = logging.getLogger(__name__)
_DATE_ONLY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _normalize_algiers_date(raw_date: object) -> str | None:
    """Convert YYYY-MM-DD or ISO-8601 timestamp into Africa/Algiers calendar date."""
    if not isinstance(raw_date, str):
        return None
    cleaned = raw_date.strip()
    if not cleaned:
        return None
    if _DATE_ONLY_RE.match(cleaned):
        return cleaned
    try:
        parsed = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
    except ValueError:
        return None
    if timezone.is_naive(parsed):
        parsed = parsed.replace(tzinfo=dt_timezone.utc)
    return algiers_calendar_date(parsed)


class ConsumerValidationError(ValueError):
    """Raised when an incoming message is malformed or violates invariants."""


def _float_or(value: Any, default: float) -> float:
    if value is None:
        return default
    return float(value)


def _int_or(value: Any, default: int) -> int:
    if value is None:
        return default
    return int(value)


def extract_event(raw_body: bytes | str) -> tuple[str, dict[str, Any], dict[str, Any]]:
    """Parse JSON envelope into ``(event_type, payload, full_event)``."""
    try:
        text = raw_body.decode("utf-8") if isinstance(raw_body, (bytes, bytearray)) else raw_body
        envelope = json.loads(text)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ConsumerValidationError(f"Invalid JSON event payload: {exc}") from exc

    if not isinstance(envelope, dict):
        raise ConsumerValidationError("Event envelope must be a JSON object.")

    event_type = envelope.get("type") or envelope.get("event") or envelope.get("eventType")
    if not isinstance(event_type, str) or not event_type.strip():
        raise ConsumerValidationError("Event envelope is missing a valid event type.")

    payload = envelope.get("payload")
    if payload is None:
        payload = envelope.get("data")
    if payload is None:
        payload = {}
    if not isinstance(payload, dict):
        raise ConsumerValidationError("Event payload must be a JSON object.")

    return event_type.strip(), payload, envelope


def _merchant_shop_scope(payload: dict[str, Any]) -> tuple[Q, str | None, str | None]:
    merchant_id = payload.get("merchantId") or payload.get("userId")
    shop_id = payload.get("shopId")
    if not merchant_id and not shop_id:
        raise ConsumerValidationError("Merchant event requires merchantId/userId or shopId.")

    scope = Q()
    if merchant_id:
        scope |= Q(merchant_id=merchant_id)
    if shop_id:
        scope |= Q(shop_id=shop_id)
    return scope, merchant_id, shop_id


# ---------------------------------------------------------------------------
# 1. Shop events (ms2.shop.events)
# ---------------------------------------------------------------------------
def handle_shop_event(event_type: str, payload: dict[str, Any]) -> None:
    if event_type == "shop.created":
        shop_id = payload.get("shopId") or payload.get("id")
        merchant_id = payload.get("merchantId") or payload.get("userId")
        mapped_status = map_shop_status(payload.get("status"))
        if not shop_id or not merchant_id or mapped_status is None:
            raise ConsumerValidationError(
                f"Invalid shop.created payload: shopId={shop_id}, merchantId={merchant_id}, status={payload.get('status')}"
            )

        # Idempotent create: do not overwrite an existing snapshot on redelivery.
        ShopSnapshot.objects.get_or_create(
            id=shop_id,
            defaults={
                "name": payload.get("name") or "",
                "address": payload.get("address") or "",
                "latitude": _float_or(payload.get("latitude"), 0.0),
                "longitude": _float_or(payload.get("longitude"), 0.0),
                "status": mapped_status,
                "average_rating": _float_or(payload.get("averageRating"), 0.0),
                "sales_count": _int_or(payload.get("salesCount"), 0),
                "merchant_id": merchant_id,
            },
        )
        return

    if event_type == "shop.updated":
        shop_id = payload.get("shopId") or payload.get("id")
        if not shop_id:
            raise ConsumerValidationError("shop.updated missing shopId.")

        mapped_status: str | None = None
        if payload.get("status") is not None:
            mapped_status = map_shop_status(payload.get("status"))
            if mapped_status is None:
                raise ConsumerValidationError(
                    f"Unknown shop status in shop.updated: {payload.get('status')!r}"
                )

        existing = ShopSnapshot.objects.filter(pk=shop_id).first()
        if existing is None:
            merchant_id = payload.get("merchantId") or payload.get("userId")
            if not merchant_id:
                logger.warning(
                    "Skipping shop.updated: shop %s snapshot does not exist and no merchantId in payload.",
                    shop_id,
                )
                return

            ShopSnapshot.objects.get_or_create(
                id=shop_id,
                defaults={
                    "name": payload.get("name") or "",
                    "address": payload.get("address") or "",
                    "latitude": _float_or(payload.get("latitude"), 0.0),
                    "longitude": _float_or(payload.get("longitude"), 0.0),
                    "status": mapped_status or ShopStatus.CLOSED,
                    "average_rating": _float_or(payload.get("averageRating"), 0.0),
                    "sales_count": _int_or(payload.get("salesCount"), 0),
                    "merchant_id": merchant_id,
                },
            )
            return

        if payload.get("name") is not None:
            existing.name = payload["name"]
        if payload.get("address") is not None:
            existing.address = payload["address"]

        # MS1 (commit 8238ca8) geocodes address changes server-side. When
        # geocoding fails it sends latitude/longitude = null together with
        # `locationCleared: true`. The snapshot columns are NOT NULL (Prisma
        # parity), so a null is stored as 0 — the exact value Node wrote via
        # `Number(null)` — instead of keeping stale coordinates. Radius/distance
        # searches then naturally push the shop out of range.
        #
        # Per-field parity with Node: a present-but-null coordinate clears that
        # field; an absent key leaves it untouched. `locationCleared` forces
        # both fields to 0 even if one key is omitted.
        if payload.get("locationCleared") is True:
            existing.latitude = 0.0
            existing.longitude = 0.0
            logger.info(
                "Cleared stale coordinates for shop %s (locationCleared).",
                shop_id,
            )
        else:
            if "latitude" in payload:
                value = payload["latitude"]
                existing.latitude = 0.0 if value is None else float(value)
            if "longitude" in payload:
                value = payload["longitude"]
                existing.longitude = 0.0 if value is None else float(value)
        if mapped_status is not None:
            existing.status = mapped_status
        merchant_id = payload.get("merchantId") or payload.get("userId")
        if merchant_id:
            existing.merchant_id = merchant_id
        existing.save()
        return

    if event_type == "shop.rating_updated":
        # MS4 publishes {shopId, averageRating, totalReviews}. `salesCount` is
        # NOT part of that contract: sales_count is owned by MS2 and incremented
        # on each reservation.picked_up, so a rating update must never reset it.
        # The key stays optional here for backward compatibility with older
        # publishers; `totalReviews` is accepted and ignored (not stored).
        shop_id = payload.get("shopId") or payload.get("id")
        avg_rating = payload.get("averageRating")
        sales_count = payload.get("salesCount")
        if not shop_id or (avg_rating is None and sales_count is None):
            raise ConsumerValidationError(
                "shop.rating_updated requires shopId and averageRating or salesCount."
            )

        fields: dict[str, Any] = {"updated_at": timezone.now()}
        if avg_rating is not None:
            fields["average_rating"] = float(avg_rating)
        if sales_count is not None:
            fields["sales_count"] = int(sales_count)

        updated = ShopSnapshot.objects.filter(pk=shop_id).update(**fields)
        if updated == 0:
            logger.warning("shop.rating_updated skipped: shop %s does not exist.", shop_id)
        return

    if event_type == "shop.status_changed":
        shop_id = payload.get("shopId") or payload.get("id")
        mapped_status = map_shop_status(payload.get("status"))
        if not shop_id or mapped_status is None:
            raise ConsumerValidationError(
                f"Invalid shop.status_changed payload: shopId={shop_id}, status={payload.get('status')!r}"
            )

        updated = ShopSnapshot.objects.filter(pk=shop_id).update(
            status=mapped_status,
            updated_at=timezone.now(),
        )
        if updated == 0:
            logger.warning("shop.status_changed skipped: shop %s does not exist.", shop_id)
        return

    logger.warning("Ignoring unknown shop event type: %s", event_type)


# ---------------------------------------------------------------------------
# 2. Merchant events (ms2.merchant.events)
# ---------------------------------------------------------------------------
def handle_merchant_event(event_type: str, payload: dict[str, Any]) -> None:
    if event_type == "merchant.approved":
        shop_id = payload.get("shopId")
        merchant_id = payload.get("merchantId") or payload.get("userId")
        if not shop_id:
            raise ConsumerValidationError("merchant.approved missing shopId.")

        existing = ShopSnapshot.objects.filter(pk=shop_id).first()
        if existing is None:
            raise ConsumerValidationError(
                f"Cannot approve shop {shop_id}: shopSnapshot missing (will retry/DLQ)."
            )

        existing.status = ShopStatus.ACTIVE
        if not existing.merchant_id and merchant_id:
            existing.merchant_id = merchant_id
        existing.save(update_fields=["status", "merchant_id", "updated_at"])
        return

    if event_type == "merchant.rejected":
        shop_id = payload.get("shopId")
        if not shop_id:
            raise ConsumerValidationError("merchant.rejected missing shopId.")

        updated = ShopSnapshot.objects.filter(pk=shop_id).update(
            status=ShopStatus.CLOSED,
            updated_at=timezone.now(),
        )
        if updated == 0:
            logger.warning("merchant.rejected skipped: shop %s snapshot does not exist.", shop_id)
        return

    if event_type == "merchant.suspended":
        scope, _, _ = _merchant_shop_scope(payload)
        now = timezone.now()
        with transaction.atomic():
            candidates = list(
                Offer.objects.filter(
                    scope,
                    status__in=[
                        OfferStatus.ACTIVE,
                        OfferStatus.PENDING_VERIFICATION,
                    ],
                ).values("id", "merchant_id", "shop_id", "status")
            )
            active_ids = [
                item["id"]
                for item in candidates
                if item["status"] == OfferStatus.ACTIVE
            ]
            pending_ids = [
                item["id"]
                for item in candidates
                if item["status"] == OfferStatus.PENDING_VERIFICATION
            ]
            if active_ids:
                Offer.objects.filter(pk__in=active_ids).update(
                    previous_status=OfferStatus.ACTIVE,
                    status=OfferStatus.HIDDEN,
                    updated_at=now,
                )
            if pending_ids:
                Offer.objects.filter(pk__in=pending_ids).update(
                    previous_status=OfferStatus.PENDING_VERIFICATION,
                    status=OfferStatus.HIDDEN,
                    updated_at=now,
                )

        # MS3 cancels PENDING/ACCEPTED reservations on offer.hidden.  Publish
        # only after the transaction commits, and only for offers this event
        # actually hid (redelivery finds none and stays silent).
        for item in candidates:
            publish_event(
                build_event(
                    "offer.hidden",
                    {
                        "offerId": item["id"],
                        "merchantId": item["merchant_id"],
                        "shopId": item["shop_id"],
                    },
                )
            )
        return

    if event_type == "merchant.reactivated":
        scope, _, _ = _merchant_shop_scope(payload)
        now = timezone.now()
        active_shop_ids = ShopSnapshot.objects.filter(status=ShopStatus.ACTIVE).values("id")
        with transaction.atomic():
            Offer.objects.filter(
                scope,
                status=OfferStatus.HIDDEN,
                previous_status=OfferStatus.ACTIVE,
                expires_at__gt=now,
                product_expiry_date__gt=now,
                shop_id__in=active_shop_ids,
            ).update(
                status=OfferStatus.ACTIVE,
                previous_status=None,
                updated_at=now,
            )
            Offer.objects.filter(
                scope,
                status=OfferStatus.HIDDEN,
                previous_status=OfferStatus.PENDING_VERIFICATION,
                expires_at__gt=now,
                product_expiry_date__gt=now,
                shop_id__in=active_shop_ids,
            ).update(
                status=OfferStatus.PENDING_VERIFICATION,
                previous_status=None,
                updated_at=now,
            )
        return

    logger.warning("Ignoring unknown merchant event type: %s", event_type)


# ---------------------------------------------------------------------------
# 3. Offer verification events (ms2.offer.verified)
# ---------------------------------------------------------------------------
def _mark_offer_rejected(
    *,
    offer: Offer,
    verification_event_id: str,
    reason: str,
    now: datetime,
) -> None:
    """Transition a pending offer to REJECTED and notify MS3 exactly once.

    MS3 cancels PENDING/ACCEPTED reservations on ``offer.rejected``.  The
    correlated update acts as the idempotency guard: a stale redelivery no
    longer matches ``PENDING_VERIFICATION`` + ``verification_event_id`` and
    therefore publishes nothing.
    """
    rejected_count = Offer.objects.filter(
        pk=offer.id,
        status=OfferStatus.PENDING_VERIFICATION,
        verification_event_id=verification_event_id,
    ).update(
        status=OfferStatus.REJECTED,
        rejection_reason=reason,
        verification_event_id=None,
        updated_at=now,
    )
    if rejected_count == 1:
        publish_event(
            build_event(
                "offer.rejected",
                {
                    "offerId": offer.id,
                    "merchantId": offer.merchant_id,
                    "shopId": offer.shop_id,
                },
            )
        )


def handle_offer_verified_event(event_type: str, payload: dict[str, Any]) -> None:
    if event_type not in {
        "offer.date_verified",
        "offer.date_verified.rejected",
        "offer.manual_review",
    }:
        logger.warning("Ignoring unknown offer verification event type: %s", event_type)
        return

    offer_id = payload.get("offerId")
    verification_event_id = payload.get("verificationEventId")
    if not offer_id or not verification_event_id:
        raise ConsumerValidationError(
            f"{event_type} requires both offerId and verificationEventId."
        )

    offer = Offer.objects.filter(pk=offer_id).first()
    if offer is None:
        logger.warning("Ignoring %s: offer %s does not exist.", event_type, offer_id)
        return

    if offer.status != OfferStatus.PENDING_VERIFICATION:
        logger.info(
            "Ignoring stale %s for offer %s (current status=%s).",
            event_type,
            offer_id,
            offer.status,
        )
        return

    if offer.verification_event_id != verification_event_id:
        logger.info(
            "Ignoring stale %s for offer %s (expected verificationEventId=%s, got=%s).",
            event_type,
            offer_id,
            offer.verification_event_id,
            verification_event_id,
        )
        return

    now = timezone.now()
    if offer.expires_at <= now or offer.product_expiry_date <= now:
        expired_count = Offer.objects.filter(
            pk=offer_id,
            status=OfferStatus.PENDING_VERIFICATION,
            verification_event_id=verification_event_id,
        ).update(
            status=OfferStatus.EXPIRED,
            expired_at=now,
            verification_event_id=None,
            updated_at=now,
        )
        if expired_count == 1:
            publish_event(
                build_event(
                    "offer.expired",
                    {
                        "offerId": offer.id,
                        "merchantId": offer.merchant_id,
                        "shopId": offer.shop_id,
                    },
                )
            )
        return

    if event_type == "offer.date_verified.rejected":
        reason = (
            payload.get("rejectionReason")
            or payload.get("reason")
            or "Date verification rejected"
        )
        _mark_offer_rejected(
            offer=offer,
            verification_event_id=verification_event_id,
            reason=reason,
            now=now,
        )
        return

    if event_type == "offer.manual_review":
        reason = payload.get("reason")
        logger.info("Offer %s flagged for manual review; remains PENDING_VERIFICATION (reason=%s)", offer_id, reason)
        return

    # event_type == "offer.date_verified"
    if payload.get("verified") is not True:
        reason = (
            payload.get("rejectionReason")
            or payload.get("reason")
            or "Verification check failed."
        )
        _mark_offer_rejected(
            offer=offer,
            verification_event_id=verification_event_id,
            reason=reason,
            now=now,
        )
        return

    if offer.product_type == ProductType.PACKAGED:
        raw_verified_date = payload.get("verifiedDate")
        verified_date = _normalize_algiers_date(raw_verified_date)
        expected_date = algiers_calendar_date(offer.product_expiry_date)
        if not verified_date or verified_date != expected_date:
            reason = (
                f"Date on package label ({verified_date}) does not match entered expiry date ({expected_date})."
                if verified_date
                else "Packaged product verification rejected: missing OCR verified date from label."
            )
            _mark_offer_rejected(
                offer=offer,
                verification_event_id=verification_event_id,
                reason=reason,
                now=now,
            )
            return

    published_count = Offer.objects.filter(
        pk=offer_id,
        status=OfferStatus.PENDING_VERIFICATION,
        verification_event_id=verification_event_id,
    ).update(
        status=OfferStatus.ACTIVE,
        published_at=now,
        rejection_reason=None,
        verification_event_id=None,
        updated_at=now,
    )
    if published_count == 1:
        publish_event(
            build_event(
                "offer.published",
                {
                    "offerId": offer.id,
                    "merchantId": offer.merchant_id,
                    "shopId": offer.shop_id,
                    "categoryId": offer.category_id,
                },
            )
        )


# ---------------------------------------------------------------------------
# 4. Reservation events (ms2.reservation.events)
# ---------------------------------------------------------------------------
def handle_reservation_event(event_type: str, payload: dict[str, Any]) -> None:
    if event_type != "reservation.picked_up":
        logger.warning("Ignoring unknown reservation event type: %s", event_type)
        return

    reservation_id = payload.get("reservationId")
    offer_id = payload.get("offerId")
    if not reservation_id or not offer_id:
        raise ConsumerValidationError("reservation.picked_up requires reservationId and offerId.")

    with transaction.atomic():
        reserve_movement = StockMovement.objects.filter(
            reservation_id=reservation_id,
            movement_type=MovementType.RESERVE,
        ).first()

        existing_pickup = StockMovement.objects.filter(
            reservation_id=reservation_id,
            movement_type=MovementType.PICKUP,
        ).first()
        if existing_pickup is not None:
            expected_qty = reserve_movement.quantity if reserve_movement is not None else existing_pickup.quantity
            if existing_pickup.offer_id == offer_id and existing_pickup.quantity == expected_qty:
                logger.info(
                    "reservation.picked_up already recorded for reservation %s (idempotent).",
                    reservation_id,
                )
                return
            raise ConsumerValidationError(
                f"Conflicting duplicate pickup for reservation {reservation_id}."
            )

        release_movement = StockMovement.objects.filter(
            reservation_id=reservation_id,
            movement_type=MovementType.RELEASE,
        ).first()
        if release_movement is not None:
            raise ConsumerValidationError(
                f"Cannot record pickup: reservation {reservation_id} was cancelled/released."
            )

        if reserve_movement is None or reserve_movement.offer_id != offer_id:
            raise ConsumerValidationError(
                f"Cannot record pickup: no matching RESERVE movement for reservation {reservation_id} and offer {offer_id}."
            )

        offer = Offer.objects.filter(pk=offer_id).first()
        if offer is None:
            raise ConsumerValidationError(
                f"Cannot record pickup: offer {offer_id} does not exist."
            )

        payload_shop_id = payload.get("shopId")
        if payload_shop_id and offer.shop_id != payload_shop_id:
            raise ConsumerValidationError(
                f"Cannot record pickup: offer {offer_id} shopId mismatch ({offer.shop_id} != {payload_shop_id})."
            )

        try:
            with transaction.atomic():
                StockMovement.objects.create(
                    offer_id=offer_id,
                    reservation_id=reservation_id,
                    movement_type=MovementType.PICKUP,
                    quantity=reserve_movement.quantity,
                )
        except IntegrityError as exc:
            concurrent_pickup = StockMovement.objects.filter(
                reservation_id=reservation_id,
                movement_type=MovementType.PICKUP,
            ).first()
            if (
                concurrent_pickup is not None
                and concurrent_pickup.offer_id == offer_id
                and concurrent_pickup.quantity == reserve_movement.quantity
            ):
                logger.info(
                    "reservation.picked_up concurrent duplicate ignored for reservation %s.",
                    reservation_id,
                )
                return
            raise ConsumerValidationError(
                f"Conflicting concurrent pickup for reservation {reservation_id}."
            ) from exc

        ShopSnapshot.objects.filter(pk=offer.shop_id).update(
            sales_count=F("sales_count") + 1,
            updated_at=timezone.now(),
        )


# ---------------------------------------------------------------------------
# Queue dispatch & pika consumer loop
# ---------------------------------------------------------------------------
QUEUE_HANDLERS: dict[str, Callable[[str, dict[str, Any]], None]] = {
    "ms2.merchant.events": handle_merchant_event,
    "ms2.shop.events": handle_shop_event,
    "ms2.offer.verified": handle_offer_verified_event,
    "ms2.reservation.events": handle_reservation_event,
}


def dispatch_queue_message(queue_name: str, raw_body: bytes | str) -> None:
    """Validate envelope and invoke the handler registered for ``queue_name``."""
    handler = QUEUE_HANDLERS.get(queue_name)
    if handler is None:
        raise ConsumerValidationError(f"No consumer handler registered for queue {queue_name!r}.")

    event_type, payload, _ = extract_event(raw_body)
    handler(event_type, payload)


def make_pika_callback(queue_name: str):
    """Build a pika ``on_message_callback`` that acks on success and DLQs on error."""

    def _on_message(channel: Any, method: Any, properties: Any, body: bytes) -> None:
        delivery_tag = getattr(method, "delivery_tag", None)
        try:
            dispatch_queue_message(queue_name, body)
        except Exception:
            logger.exception(
                "Error processing RabbitMQ message on queue %s (delivery_tag=%s); sending to DLQ.",
                queue_name,
                delivery_tag,
            )
            channel.basic_nack(delivery_tag=delivery_tag, requeue=False)
        else:
            channel.basic_ack(delivery_tag=delivery_tag)

    return _on_message


def run_consumer_session(url: str, stop_event: threading.Event | None = None) -> None:
    """Open one consumer connection/channel and consume until closed or stopped."""
    params = build_connection_parameters(url)
    connection = pika.BlockingConnection(params)
    channel = connection.channel()
    try:
        declare_topology(channel)
        channel.basic_qos(prefetch_count=int(getattr(settings, "RABBITMQ_PREFETCH", 10)))
        for queue_name, _ in QUEUE_SPECS:
            channel.basic_consume(
                queue=queue_name,
                on_message_callback=make_pika_callback(queue_name),
                auto_ack=False,
            )

        logger.info(
            "RabbitMQ consumers active on queues: %s",
            ", ".join(name for name, _ in QUEUE_SPECS),
        )

        if stop_event is None:
            channel.start_consuming()
        else:
            while not stop_event.is_set() and getattr(connection, "is_open", True):
                connection.process_data_events(time_limit=1)
    finally:
        try:
            if getattr(channel, "is_open", False):
                channel.stop_consuming()
                channel.close()
        except (pika.exceptions.AMQPError, OSError):
            pass
        try:
            if getattr(connection, "is_open", False):
                connection.close()
        except (pika.exceptions.AMQPError, OSError):
            pass


def start_consumers(
    stop_event: threading.Event | None = None,
    *,
    max_reconnects: int | None = None,
) -> None:
    """Run consumers with automatic reconnect backoff until stopped."""
    url = getattr(settings, "RABBITMQ_URL", "").strip()
    if not url:
        raise RuntimeError("RABBITMQ_URL is not configured; cannot start RabbitMQ consumers.")

    reconnect_delay = float(getattr(settings, "RABBITMQ_RECONNECT_DELAY_SECONDS", 5))
    attempts = 0
    while stop_event is None or not stop_event.is_set():
        try:
            run_consumer_session(url, stop_event=stop_event)
            if stop_event is not None and stop_event.is_set():
                break
        except (pika.exceptions.AMQPError, OSError) as exc:
            logger.error("RabbitMQ consumer connection lost: %s", exc)

        attempts += 1
        if max_reconnects is not None and attempts > max_reconnects:
            break

        if stop_event is not None:
            if stop_event.wait(reconnect_delay):
                break
        else:
            time.sleep(reconnect_delay)
