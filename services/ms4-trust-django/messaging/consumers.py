"""
RabbitMQ consumers for MS4 Trust & Moderation.

Django translation of Node ``messaging/handlers.ts`` + ``rabbitmq.service.ts``
(MS2-style pika loop, same retry/DLQ contract as MS3 Django):

  * ``q.ms4-trust.merchants``   : merchant.submitted / shop.created /
                                  shop.documents_uploaded
  * ``q.ms4-trust.ocr``         : offer.needs_verification
  * ``q.ms4-trust.reservations``: reservation.created / picked_up / cancelled /
                                  expired / refused

Every handler is idempotent via the ``processed_events`` table: side-effects
and the ProcessedEvent row commit in ONE transaction, so a duplicate eventId
rolls back cleanly and a failed handler leaves no trace for the retry.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from datetime import datetime, timezone
from typing import Any, Callable

import pika
import pika.exceptions
from django.conf import settings
from django.db import IntegrityError, connection, transaction

from messaging.rabbitmq import build_connection_parameters, declare_topology
from trust.events import publish_trust_event
from trust.models import (
    DateCheck,
    EligibleReservation,
    EligibleReservationStatus,
    ProcessedEvent,
    VerificationRequest,
    VerificationStatus,
)
from trust.ocr import normalize_typed_date, verify_offer_date_image

logger = logging.getLogger(__name__)

QUEUE_SPECS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "q.ms4-trust.merchants",
        ("merchant.submitted", "shop.created", "shop.documents_uploaded"),
    ),
    ("q.ms4-trust.ocr", ("offer.needs_verification",)),
    (
        "q.ms4-trust.reservations",
        (
            "reservation.created",
            "reservation.picked_up",
            "reservation.cancelled",
            "reservation.expired",
            "reservation.refused",
        ),
    ),
)

RESERVATION_EVENT_STATUS = {
    "reservation.created": EligibleReservationStatus.CREATED,
    "reservation.picked_up": EligibleReservationStatus.PICKED_UP,
    "reservation.cancelled": EligibleReservationStatus.CANCELLED,
    "reservation.expired": EligibleReservationStatus.EXPIRED,
    "reservation.refused": EligibleReservationStatus.REFUSED,
}
TERMINAL_NON_PICKUP_STATUSES = {
    EligibleReservationStatus.CANCELLED,
    EligibleReservationStatus.EXPIRED,
    EligibleReservationStatus.REFUSED,
}


class ConsumerValidationError(ValueError):
    pass


def extract_event(raw_body: bytes | str) -> tuple[str, dict[str, Any], dict[str, Any]]:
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


def _non_empty_string(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    trimmed = value.strip()
    return trimmed or None


def _parse_completed_at(raw: Any, reservation_id: str) -> datetime:
    if raw is None or raw == "":
        return datetime.now(timezone.utc)
    if isinstance(raw, datetime):
        parsed = raw
    elif isinstance(raw, str):
        try:
            parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            logger.warning(
                '[MS4-Consumer] completedAt malformé ("%s") pour réservation %s; horodatage courant utilisé.',
                raw,
                reservation_id,
            )
            return datetime.now(timezone.utc)
    else:
        logger.warning(
            "[MS4-Consumer] completedAt invalide (type %s) pour réservation %s; horodatage courant utilisé.",
            type(raw).__name__,
            reservation_id,
        )
        return datetime.now(timezone.utc)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def run_idempotent_in_transaction(
    event_id: str | None,
    event_type: str,
    work: Callable[[], None],
) -> bool:
    """Run side-effects + ProcessedEvent insert in one transaction (Node parity)."""
    try:
        with transaction.atomic():
            if event_id:
                ProcessedEvent.objects.create(event_id=event_id, event_type=event_type)
            work()
        return True
    except IntegrityError:
        if event_id and ProcessedEvent.objects.filter(event_id=event_id).exists():
            logger.info("[MS4-Consumer] Événement dupliqué ignoré (%s): %s", event_type, event_id)
            return False
        raise


def _advisory_lock_reservation(reservation_id: str) -> None:
    if connection.vendor == "postgresql":
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT pg_advisory_xact_lock(hashtext('eligible_reservation'), hashtext(%s))",
                [reservation_id],
            )


# ---------------------------------------------------------------------------
# Handlers
# ---------------------------------------------------------------------------
def handle_merchant_event(event_type: str, payload: dict[str, Any], envelope: dict[str, Any]) -> None:
    shop_id = _non_empty_string(payload.get("shopId"))
    user_id = _non_empty_string(payload.get("userId"))
    if not shop_id or not user_id:
        return

    shop_name = payload.get("shopName") or payload.get("name") or "Boutique sans nom"
    docs = payload.get("documents") if isinstance(payload.get("documents"), list) else None
    docs_count = payload.get("documentsCount")
    if docs_count is None and docs is not None:
        docs_count = len(docs)

    def work() -> None:
        existing = VerificationRequest.objects.filter(shop_id=shop_id).first()
        if existing is None:
            VerificationRequest.objects.create(
                shop_id=shop_id,
                user_id=user_id,
                shop_name=shop_name,
                address=payload.get("address"),
                latitude=payload.get("latitude"),
                longitude=payload.get("longitude"),
                phone=payload.get("phone"),
                documents=docs or [],
                documents_count=docs_count or 0,
                status=VerificationStatus.PENDING,
            )
            return

        update_fields: list[str] = []
        existing.user_id = user_id
        update_fields.append("user_id")
        if payload.get("shopName") or payload.get("name"):
            existing.shop_name = shop_name
            update_fields.append("shop_name")
        if "address" in payload:
            existing.address = payload.get("address")
            update_fields.append("address")
        if "latitude" in payload:
            existing.latitude = payload.get("latitude")
            update_fields.append("latitude")
        if "longitude" in payload:
            existing.longitude = payload.get("longitude")
            update_fields.append("longitude")
        if "phone" in payload:
            existing.phone = payload.get("phone")
            update_fields.append("phone")
        if docs is not None:
            existing.documents = docs
            update_fields.append("documents")
        if docs_count is not None:
            existing.documents_count = docs_count
            update_fields.append("documents_count")
        update_fields.append("updated_at")
        existing.save(update_fields=update_fields)

    processed = run_idempotent_in_transaction(envelope.get("eventId"), event_type, work)
    if processed:
        logger.info("[MS4-Consumer] Dossier boutique synchronisé (%s): %s", event_type, shop_id)


def handle_offer_needs_verification(
    event_type: str, payload: dict[str, Any], envelope: dict[str, Any]
) -> None:
    offer_id = _non_empty_string(payload.get("offerId"))
    if not offer_id:
        return

    event_id = envelope.get("eventId")
    if event_id and ProcessedEvent.objects.filter(event_id=event_id).exists():
        logger.info("[MS4-Consumer] Événement dupliqué ignoré (%s): %s", event_type, event_id)
        return

    shop_id = payload.get("shopId") or payload.get("merchantId") or "unknown-shop"
    verification_event_id = payload.get("verificationEventId")
    raw_typed_date = payload.get("typedExpiryDate") or payload.get("productExpiryDate") or ""
    typed_date = normalize_typed_date(str(raw_typed_date))
    photo_url = payload.get("photoUrl")
    if photo_url is None:
        photo_url = payload.get("datePhotoUrl") or ""

    # OCR runs outside the DB transaction (no lock held during recognition).
    outcome = verify_offer_date_image(photo_url=photo_url or None, typed_date=typed_date)

    def work() -> None:
        values = {
            "shop_id": shop_id,
            "verification_event_id": verification_event_id,
            "title": payload.get("title"),
            "typed_date": typed_date,
            "photo_url": photo_url,
            "extracted_date": outcome["extractedDate"],
            "raw_ocr_text": outcome["rawOcrText"],
            "confidence": outcome["confidence"],
            "result": outcome["result"],
            "status": outcome["status"],
        }
        rejection_reason = outcome.get("rejectionReason")
        if rejection_reason is not None:
            values["decision_note"] = rejection_reason

        existing = DateCheck.objects.filter(offer_id=offer_id).first()
        if existing is None:
            DateCheck.objects.create(offer_id=offer_id, **values)
            return
        for field_name, value in values.items():
            setattr(existing, field_name, value)
        existing.save(update_fields=[*values.keys(), "updated_at"])

    processed = run_idempotent_in_transaction(event_id, event_type, work)
    if not processed:
        return

    event_body = {
        "offerId": offer_id,
        "shopId": shop_id,
        "verificationEventId": verification_event_id,
        "result": outcome["result"],
        "confidence": outcome["confidence"],
        "extractedDate": outcome["extractedDate"],
        "typedDate": outcome["typedDate"],
    }

    if outcome["result"] == "MATCH":
        publish_trust_event(
            "offer.date_verified",
            {
                **event_body,
                "verified": True,
                "verifiedDate": outcome["extractedDate"] or outcome["typedDate"],
            },
        )
    elif outcome["result"] == "UNCERTAIN":
        publish_trust_event("offer.manual_review", event_body)
    else:
        publish_trust_event(
            "offer.date_verified.rejected",
            {
                **event_body,
                "verified": False,
                "rejectionReason": outcome.get("rejectionReason"),
            },
        )


def handle_reservation_event(
    event_type: str, payload: dict[str, Any], envelope: dict[str, Any]
) -> None:
    target_status = RESERVATION_EVENT_STATUS.get(event_type)
    if target_status is None:
        return

    reservation_id = _non_empty_string(payload.get("reservationId"))
    customer_id = _non_empty_string(payload.get("customerId"))
    shop_id = _non_empty_string(payload.get("shopId"))

    if not reservation_id or not customer_id or not shop_id:
        logger.warning(
            "[MS4-Consumer] Événement %s ignoré : reservationId, customerId ou shopId manquant/invalide.",
            event_type,
        )
        return

    incoming_offer_id = _non_empty_string(payload.get("offerId"))
    next_email = _non_empty_string(payload.get("customerEmail"))
    next_name = _non_empty_string(payload.get("customerName"))

    def work() -> None:
        _advisory_lock_reservation(reservation_id)

        existing = EligibleReservation.objects.filter(reservation_id=reservation_id).first()

        if existing is not None:
            offer_mismatch = bool(
                incoming_offer_id
                and existing.offer_id
                and existing.offer_id != "unknown-offer"
                and existing.offer_id != incoming_offer_id
            )
            if (
                existing.customer_id != customer_id
                or existing.shop_id != shop_id
                or offer_mismatch
            ):
                logger.warning(
                    "[MS4-Consumer] Conflit d'identité/offre détecté pour %s sur réservation %s "
                    "(existant: customer=%s, shop=%s, offer=%s; reçu: customer=%s, shop=%s, offer=%s). Événement ignoré.",
                    event_type,
                    reservation_id,
                    existing.customer_id,
                    existing.shop_id,
                    existing.offer_id,
                    customer_id,
                    shop_id,
                    incoming_offer_id or "none",
                )
                return

        current_status: str | None = None
        if existing is not None:
            current_status = existing.status or (
                EligibleReservationStatus.PICKED_UP if existing.picked_up else EligibleReservationStatus.CREATED
            )

        metadata_patch: dict[str, Any] = {}
        if existing is not None and not _non_empty_string(existing.customer_email) and next_email:
            metadata_patch["customer_email"] = next_email
        if existing is not None and not _non_empty_string(existing.customer_name) and next_name:
            metadata_patch["customer_name"] = next_name
        if existing is not None and existing.offer_id == "unknown-offer" and incoming_offer_id:
            metadata_patch["offer_id"] = incoming_offer_id

        resolved_offer_id = incoming_offer_id or "unknown-offer"

        def upsert(update_values: dict[str, Any], create_values: dict[str, Any]) -> None:
            if existing is None:
                EligibleReservation.objects.create(
                    reservation_id=reservation_id,
                    customer_id=customer_id,
                    shop_id=shop_id,
                    **create_values,
                )
                return
            for field_name, value in {**update_values, **metadata_patch}.items():
                setattr(existing, field_name, value)
            existing.save(update_fields=[*update_values.keys(), *metadata_patch.keys(), "updated_at"])

        if target_status == EligibleReservationStatus.CREATED:
            if current_status and current_status != EligibleReservationStatus.CREATED:
                logger.warning(
                    "[MS4-Consumer] Événement tardif %s ignoré sur réservation %s (statut actuel: %s)",
                    event_type,
                    reservation_id,
                    current_status,
                )
            upsert(
                update_values={},
                create_values={
                    "customer_email": next_email,
                    "customer_name": next_name,
                    "offer_id": resolved_offer_id,
                    "status": EligibleReservationStatus.CREATED,
                    "picked_up": False,
                    "completed_at": None,
                },
            )
            return

        if target_status == EligibleReservationStatus.PICKED_UP:
            if current_status in TERMINAL_NON_PICKUP_STATUSES:
                logger.warning(
                    "[MS4-Consumer] Événement %s ignoré sur réservation %s déjà en statut terminal %s",
                    event_type,
                    reservation_id,
                    current_status,
                )
                return

            completed_at = _parse_completed_at(payload.get("completedAt"), reservation_id)
            upsert(
                update_values={
                    "status": EligibleReservationStatus.PICKED_UP,
                    "picked_up": True,
                    "completed_at": completed_at,
                },
                create_values={
                    "customer_email": next_email,
                    "customer_name": next_name,
                    "offer_id": resolved_offer_id,
                    "status": EligibleReservationStatus.PICKED_UP,
                    "picked_up": True,
                    "completed_at": completed_at,
                },
            )
            return

        # Terminal non-pickup events: CANCELLED, EXPIRED, REFUSED
        if current_status == EligibleReservationStatus.PICKED_UP or (existing is not None and existing.picked_up):
            logger.warning(
                "[MS4-Consumer] Événement %s ignoré sur réservation %s déjà retirée (PICKED_UP)",
                event_type,
                reservation_id,
            )
            return

        if current_status in TERMINAL_NON_PICKUP_STATUSES:
            if current_status != target_status:
                logger.warning(
                    "[MS4-Consumer] Événement terminal conflictuel %s ignoré sur réservation %s (statut actuel: %s)",
                    event_type,
                    reservation_id,
                    current_status,
                )
            return

        upsert(
            update_values={
                "status": target_status,
                "picked_up": False,
                "completed_at": None,
            },
            create_values={
                "customer_email": next_email,
                "customer_name": next_name,
                "offer_id": resolved_offer_id,
                "status": target_status,
                "picked_up": False,
                "completed_at": None,
            },
        )

    run_idempotent_in_transaction(envelope.get("eventId"), event_type, work)


QUEUE_HANDLERS: dict[str, Callable[[str, dict[str, Any], dict[str, Any]], None]] = {
    "q.ms4-trust.merchants": handle_merchant_event,
    "q.ms4-trust.ocr": handle_offer_needs_verification,
    "q.ms4-trust.reservations": handle_reservation_event,
}


def dispatch_queue_message(queue_name: str, raw_body: bytes | str) -> None:
    handler = QUEUE_HANDLERS.get(queue_name)
    if handler is None:
        raise ConsumerValidationError(f"No consumer handler registered for queue {queue_name!r}.")
    event_type, payload, envelope = extract_event(raw_body)
    handler(event_type, payload, envelope)


def _retry_count(properties: Any) -> int:
    headers = getattr(properties, "headers", None) or {}
    try:
        return max(0, int(headers.get("x-retry-count", 0)))
    except (TypeError, ValueError):
        return 0


def _republish_for_retry(channel: Any, method: Any, properties: Any, body: bytes, retry_count: int) -> bool:
    """Republish a failed delivery with ``x-retry-count`` incremented."""
    headers = dict(getattr(properties, "headers", None) or {})
    headers["x-retry-count"] = retry_count + 1
    new_properties = pika.BasicProperties(
        delivery_mode=2,
        content_type=getattr(properties, "content_type", None) or "application/json",
        headers=headers,
        message_id=getattr(properties, "message_id", None),
        correlation_id=getattr(properties, "correlation_id", None),
        timestamp=int(time.time()),
    )
    channel.basic_publish(
        exchange=getattr(settings, "RABBITMQ_EXCHANGE", "forsa.events"),
        routing_key=getattr(method, "routing_key", "") or "",
        body=body,
        properties=new_properties,
    )
    return True


def make_pika_callback(queue_name: str):
    def _on_message(channel: Any, method: Any, properties: Any, body: bytes) -> None:
        delivery_tag = getattr(method, "delivery_tag", None)
        try:
            dispatch_queue_message(queue_name, body)
        except Exception:
            # Frozen contract (docs/events.md): dead-letter only after 3 failed
            # attempts (1 try + 2 retries via republish with x-retry-count).
            max_attempts = max(1, int(getattr(settings, "RABBITMQ_CONSUMER_MAX_ATTEMPTS", 3)))
            retry_count = _retry_count(properties)
            if retry_count + 1 < max_attempts:
                try:
                    if _republish_for_retry(channel, method, properties, body, retry_count):
                        logger.warning(
                            "Handler failed on queue %s (attempt %s/%s); republished for retry (delivery_tag=%s).",
                            queue_name,
                            retry_count + 1,
                            max_attempts,
                            delivery_tag,
                        )
                        channel.basic_ack(delivery_tag=delivery_tag)
                        return
                except Exception:
                    logger.exception(
                        "Failed to republish message for retry on queue %s; sending to DLQ.",
                        queue_name,
                    )
            else:
                logger.exception(
                    "Handler failed on queue %s after %s attempt(s) (delivery_tag=%s); sending to DLQ.",
                    queue_name,
                    max_attempts,
                    delivery_tag,
                )
            channel.basic_nack(delivery_tag=delivery_tag, requeue=False)
        else:
            channel.basic_ack(delivery_tag=delivery_tag)

    return _on_message


def _declare_ms4_topology(channel: Any) -> None:
    """Declare MS4 queues on the shared forsa.events topology.

    Matches the Node @forsa/common declaration (DLX ``forsa.dlq.exchange``
    fanout + single ``forsa.dlq.queue``, no TTL) so redeclaring queues first
    created by the Node service cannot PRECONDITION_FAILED.
    """
    exchange_name = getattr(settings, "RABBITMQ_EXCHANGE", "forsa.events")
    dlx_name = "forsa.dlq.exchange"

    channel.exchange_declare(exchange=exchange_name, exchange_type="topic", durable=True)
    channel.exchange_declare(exchange=dlx_name, exchange_type="fanout", durable=True)

    channel.queue_declare(queue="forsa.dlq.queue", durable=True)
    channel.queue_bind(queue="forsa.dlq.queue", exchange=dlx_name, routing_key="")

    for queue_name, routing_keys in QUEUE_SPECS:
        channel.queue_declare(
            queue=queue_name,
            durable=True,
            arguments={"x-dead-letter-exchange": dlx_name},
        )
        for routing_key in routing_keys:
            channel.queue_bind(queue=queue_name, exchange=exchange_name, routing_key=routing_key)


def run_consumer_session(url: str, stop_event: threading.Event | None = None) -> None:
    params = build_connection_parameters(url)
    connection = pika.BlockingConnection(params)
    channel = connection.channel()
    try:
        _declare_ms4_topology(channel)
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


def _publisher_channel():
    params = build_connection_parameters(getattr(settings, "RABBITMQ_URL", ""))
    connection = pika.BlockingConnection(params)
    return connection.channel()


def start_consumers(
    stop_event: threading.Event | None = None,
    *,
    max_reconnects: int | None = None,
) -> None:
    url = getattr(settings, "RABBITMQ_URL", "").strip()
    if not url:
        raise RuntimeError("RABBITMQ_URL is not configured; cannot start RabbitMQ consumers.")

    reconnect_delay = float(getattr(settings, "RABBITMQ_RECONNECT_DELAY_SECONDS", 5))
    attempts = 0
    while stop_event is None or not stop_event.is_set():
        try:
            try:
                declare_topology(_publisher_channel())
            except Exception:  # noqa: BLE001 - topology is redeclared in-session anyway
                pass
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
