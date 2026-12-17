"""RabbitMQ connection, topology declaration, and reliable publisher transport.

Uses ``pika.BlockingConnection`` with topic exchange ``forsa.events``,
dead-letter exchange ``forsa.events.dlx``, durable queues, publisher confirms
(``confirm_delivery()``), persistent messages, retries, and graceful shutdown.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from typing import Any

import pika
import pika.exceptions
from django.conf import settings

logger = logging.getLogger(__name__)

# Matches services/ms2-catalogue/src/messaging/connection.ts QUEUES exactly.
QUEUE_SPECS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "ms2.merchant.events",
        (
            "merchant.approved",
            "merchant.rejected",
            "merchant.suspended",
            "merchant.reactivated",
        ),
    ),
    (
        "ms2.shop.events",
        (
            "shop.created",
            "shop.updated",
            "shop.rating_updated",
            "shop.status_changed",
        ),
    ),
    (
        "ms2.offer.verified",
        (
            "offer.date_verified",
            "offer.date_verified.rejected",
            "offer.manual_review",
        ),
    ),
    (
        "ms2.reservation.events",
        ("reservation.picked_up",),
    ),
)

_lock = threading.Lock()
_connection: pika.BlockingConnection | None = None
_channel: Any = None
_last_connect_failure: float | None = None


def build_connection_parameters(url: str) -> pika.URLParameters:
    """Parse ``RABBITMQ_URL`` and apply timeouts and heartbeat defaults."""
    timeout = max(1, int(getattr(settings, "RABBITMQ_CONNECT_TIMEOUT", 5)))
    params = pika.URLParameters(url)
    params.socket_timeout = timeout
    params.blocked_connection_timeout = timeout
    if not params.heartbeat:
        params.heartbeat = 30
    return params


def declare_topology(
    channel: Any,
    *,
    exchange: str | None = None,
    dlx: str | None = None,
    message_ttl_ms: int | None = None,
) -> None:
    """Declare exchanges, dead-letter queues, primary queues, and bindings."""
    exchange_name = exchange or getattr(settings, "RABBITMQ_EXCHANGE", "forsa.events")
    dlx_name = dlx or getattr(settings, "RABBITMQ_DLX", "forsa.events.dlx")
    ttl_ms = (
        message_ttl_ms
        if message_ttl_ms is not None
        else int(getattr(settings, "RABBITMQ_MESSAGE_TTL_MS", 86400000))
    )

    channel.exchange_declare(
        exchange=exchange_name,
        exchange_type="topic",
        durable=True,
    )
    channel.exchange_declare(
        exchange=dlx_name,
        exchange_type="topic",
        durable=True,
    )

    for queue_name, routing_keys in QUEUE_SPECS:
        dlq_name = f"{queue_name}.dlq"
        channel.queue_declare(queue=dlq_name, durable=True)
        for routing_key in routing_keys:
            channel.queue_bind(queue=dlq_name, exchange=dlx_name, routing_key=routing_key)

        channel.queue_declare(
            queue=queue_name,
            durable=True,
            arguments={
                "x-dead-letter-exchange": dlx_name,
                "x-message-ttl": ttl_ms,
            },
        )
        for routing_key in routing_keys:
            channel.queue_bind(queue=queue_name, exchange=exchange_name, routing_key=routing_key)


def _reset_connection_unlocked() -> None:
    global _connection, _channel
    channel = _channel
    connection = _connection
    _channel = None
    _connection = None

    if channel is not None:
        try:
            if getattr(channel, "is_open", False):
                channel.close()
        except (pika.exceptions.AMQPError, OSError):
            pass

    if connection is not None:
        try:
            if getattr(connection, "is_open", False):
                connection.close()
        except (pika.exceptions.AMQPError, OSError):
            pass


def _ensure_publisher_channel_unlocked() -> Any:
    global _connection, _channel, _last_connect_failure

    url = getattr(settings, "RABBITMQ_URL", "").strip()
    if not url:
        return None

    if (
        _connection is not None
        and getattr(_connection, "is_open", False)
        and _channel is not None
        and getattr(_channel, "is_open", False)
    ):
        return _channel

    _reset_connection_unlocked()
    params = build_connection_parameters(url)
    connection = pika.BlockingConnection(params)
    channel = connection.channel()
    channel.confirm_delivery()
    declare_topology(channel)

    _connection = connection
    _channel = channel
    _last_connect_failure = None
    logger.info("Connected to RabbitMQ publisher channel and declared topology.")
    return channel


def is_rabbitmq_connected() -> bool:
    """Return True when RabbitMQ is configured and the connection is healthy."""
    global _last_connect_failure

    url = getattr(settings, "RABBITMQ_URL", "").strip()
    if not url:
        return False

    reconnect_cooldown = float(getattr(settings, "RABBITMQ_RECONNECT_DELAY_SECONDS", 5))
    with _lock:
        if (
            _connection is not None
            and getattr(_connection, "is_open", False)
            and _channel is not None
            and getattr(_channel, "is_open", False)
        ):
            try:
                _connection.process_data_events(time_limit=0)
                if getattr(_connection, "is_open", False) and getattr(_channel, "is_open", False):
                    return True
            except (pika.exceptions.AMQPError, OSError, Exception):
                _reset_connection_unlocked()
                return False

        if (
            _last_connect_failure is not None
            and (time.monotonic() - _last_connect_failure) < reconnect_cooldown
        ):
            return False

        try:
            _ensure_publisher_channel_unlocked()
            return True
        except (pika.exceptions.AMQPError, OSError, Exception) as exc:
            _last_connect_failure = time.monotonic()
            _reset_connection_unlocked()
            logger.warning("RabbitMQ readiness probe failed: %s", exc)
            return False


def publish_to_exchange(event: dict[str, Any]) -> bool:
    """Publish a domain event to ``forsa.events`` with broker confirms and retries.

    Never raises on broker outage so already-committed DB mutations remain intact.
    """
    global _last_connect_failure

    url = getattr(settings, "RABBITMQ_URL", "").strip()
    if not url:
        logger.warning(
            "RabbitMQ URL is not configured; skipping publish for event %s",
            event.get("type"),
        )
        return False

    routing_key = str(event.get("type") or event.get("event") or "").strip()
    if not routing_key:
        logger.error("Cannot publish domain event without an event type: %s", event)
        return False

    payload_data = event.get("payload")
    if payload_data is None:
        payload_data = event.get("data")
    if payload_data is None:
        payload_data = {}

    wire_payload = {
        **event,
        "payload": payload_data,
        "data": payload_data,
    }
    body = json.dumps(wire_payload, default=str).encode("utf-8")

    props_kwargs: dict[str, Any] = {
        "delivery_mode": 2,
        "content_type": "application/json",
        "timestamp": int(time.time()),
    }
    event_id = event.get("eventId")
    if event_id:
        props_kwargs["message_id"] = str(event_id)
    correlation_id = event.get("correlationId")
    if correlation_id:
        props_kwargs["correlation_id"] = str(correlation_id)
    properties = pika.BasicProperties(**props_kwargs)

    exchange_name = getattr(settings, "RABBITMQ_EXCHANGE", "forsa.events")
    max_retries = max(0, int(getattr(settings, "RABBITMQ_PUBLISH_RETRIES", 2)))
    retry_delay = max(0.0, float(getattr(settings, "RABBITMQ_RETRY_DELAY_SECONDS", 0.2)))

    for attempt in range(max_retries + 1):
        try:
            with _lock:
                channel = _ensure_publisher_channel_unlocked()
                if channel is None:
                    return False
                channel.basic_publish(
                    exchange=exchange_name,
                    routing_key=routing_key,
                    body=body,
                    properties=properties,
                    mandatory=False,
                )
            return True
        except (pika.exceptions.AMQPError, OSError) as exc:
            with _lock:
                _last_connect_failure = time.monotonic()
                _reset_connection_unlocked()
            logger.warning(
                "RabbitMQ publish failed for %s (attempt %s/%s): %s",
                routing_key,
                attempt + 1,
                max_retries + 1,
                exc,
            )
            if attempt < max_retries and retry_delay > 0:
                time.sleep(retry_delay * (attempt + 1))

    logger.error(
        "Exhausted RabbitMQ publish retries for %s (eventId=%s)",
        routing_key,
        event.get("eventId"),
    )
    return False


def close_rabbitmq() -> None:
    """Close the cached publisher channel and connection cleanly."""
    with _lock:
        _reset_connection_unlocked()
