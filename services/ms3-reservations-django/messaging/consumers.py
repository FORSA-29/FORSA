"""
RabbitMQ consumers for MS3 Reservations.

Direct translation of Node ``rabbitmq.service.ts`` (MS2-style pika loop):
  * ``ms3.shop.events``  : merchant.suspended / merchant.reactivated
  * ``ms3.offer.events`` : offer.expired / offer.hidden / offer.rejected

Cancellation is idempotent first-writer-wins (see ``reservations.services``):
the conditional status update guarantees one cancellation + one MS2 release.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from typing import Any, Callable

import pika
import pika.exceptions
from django.conf import settings

from messaging.rabbitmq import build_connection_parameters, declare_topology
from reservations.models import ReservationStatus
from reservations.services import cancel_offer_reservations, cancel_shop_reservations
from reservations.suspensions import mark_shop_reactivated, mark_shop_suspended

logger = logging.getLogger(__name__)

QUEUE_SPECS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("ms3.shop.events", ("merchant.suspended", "merchant.reactivated")),
    ("ms3.offer.events", ("offer.expired", "offer.hidden", "offer.rejected")),
)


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


def handle_shop_event(event_type: str, payload: dict[str, Any], envelope: dict[str, Any]) -> None:
    shop_id = payload.get("shopId")
    if not shop_id:
        return
    if event_type == "merchant.suspended":
        mark_shop_suspended(
            shop_id=shop_id,
            reason=payload.get("reason") or "MERCHANT_SUSPENDED",
            suspended_at=payload.get("suspendedAt"),
            source_event_id=envelope.get("eventId"),
        )
        cancel_shop_reservations(shop_id, "MERCHANT_SUSPENDED", [ReservationStatus.PENDING])
    elif event_type == "merchant.reactivated":
        mark_shop_reactivated(
            shop_id=shop_id,
            reactivated_at=payload.get("reactivatedAt"),
            source_event_id=envelope.get("eventId"),
        )
    else:
        logger.warning("Ignoring unknown shop event type: %s", event_type)


def handle_offer_event(event_type: str, payload: dict[str, Any], envelope: dict[str, Any]) -> None:
    offer_id = payload.get("offerId")
    if not offer_id:
        return
    if event_type == "offer.expired":
        cancel_offer_reservations(offer_id, "OFFER_EXPIRED", [ReservationStatus.PENDING])
    elif event_type in {"offer.hidden", "offer.rejected"}:
        cancel_offer_reservations(
            offer_id,
            "OFFER_WITHDRAWN",
            [ReservationStatus.PENDING, ReservationStatus.ACCEPTED],
        )
    else:
        logger.warning("Ignoring unknown offer event type: %s", event_type)


QUEUE_HANDLERS: dict[str, Callable[[str, dict[str, Any], dict[str, Any]], None]] = {
    "ms3.shop.events": handle_shop_event,
    "ms3.offer.events": handle_offer_event,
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
    """Republish a failed delivery with ``x-retry-count`` incremented.

    Returns True when the copy was accepted by the broker (caller then acks
    the original); False lets the caller nack the original into the DLQ.
    """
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
            # Frozen contract (docs/events.md): a message is dead-lettered
            # only after 3 failed attempts (1 try + 2 retries). Retry by
            # republishing a copy carrying x-retry-count; on the last
            # attempt (or if republishing fails) nack without requeue so
            # the DLX routes the original to forsa.dlq.queue.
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


def run_consumer_session(url: str, stop_event: threading.Event | None = None) -> None:
    params = build_connection_parameters(url)
    connection = pika.BlockingConnection(params)
    channel = connection.channel()
    try:
        _declare_ms3_topology(channel)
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


def _declare_ms3_topology(channel: Any) -> None:
    """Declare MS3 queues on top of the shared forsa.events topology.

    MS2's ``declare_topology`` declares MS2 queues; MS3 needs its own durable
    queues (``ms3.shop.events`` / ``ms3.offer.events``) with DLQ bindings.

    DLX note: the Node service (``@forsa/common`` on develop) declares its
    queues with ``x-dead-letter-exchange=forsa.dlq.exchange`` and no TTL.
    MS2 Django uses ``forsa.events.dlx`` + TTL on *its* queues. To reuse the
    already-declared ``ms3.*.events`` queues without PRECONDITION_FAILED,
    MS3 Django declares the exact Node arguments here. (On a fresh broker,
    either value works as long as publisher and consumers agree.)
    """
    exchange_name = getattr(settings, "RABBITMQ_EXCHANGE", "forsa.events")
    # Node @forsa/common DLX name (existing ms3 queues were declared with it).
    dlx_name = "forsa.dlq.exchange"

    channel.exchange_declare(exchange=exchange_name, exchange_type="topic", durable=True)
    # Node @forsa/common declares the DLX as fanout (single forsa.dlq.queue).
    channel.exchange_declare(exchange=dlx_name, exchange_type="fanout", durable=True)

    queue_name_dlq = "forsa.dlq.queue"
    channel.queue_declare(queue=queue_name_dlq, durable=True)
    channel.queue_bind(queue=queue_name_dlq, exchange=dlx_name, routing_key="")

    for queue_name, routing_keys in QUEUE_SPECS:
        channel.queue_declare(
            queue=queue_name,
            durable=True,
            # No x-message-ttl: matches the Node @forsa/common declaration
            # (durable + x-dead-letter-exchange only). Redeclaring with a TTL
            # would PRECONDITION_FAILED on queues created by the Node service.
            arguments={"x-dead-letter-exchange": dlx_name},
        )
        for routing_key in routing_keys:
            channel.queue_bind(queue=queue_name, exchange=exchange_name, routing_key=routing_key)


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
            # Ensure shared topology (exchanges) exists before consuming.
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


def _publisher_channel():
    # declare_topology only needs a channel-like object; reuse a short-lived
    # blocking connection so MS3 consumer startup is self-sufficient.
    params = build_connection_parameters(getattr(settings, "RABBITMQ_URL", ""))
    connection = pika.BlockingConnection(params)
    return connection.channel()
