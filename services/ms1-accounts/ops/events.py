"""Bus d'événements RabbitMQ (pika) — enveloppe et topologie FORSA."""
from __future__ import annotations

import json
import logging
import threading
import time
import uuid
from collections import OrderedDict
from datetime import datetime, timezone
from typing import Callable

import pika
from django.conf import settings

logger = logging.getLogger(__name__)

DLX_EXCHANGE = "forsa.dlq.exchange"
DLQ_QUEUE = "forsa.dlq.queue"


class BrokerUnavailable(RuntimeError):
    pass


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _json_default(value):
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    return str(value)


class EventBus:
    def __init__(self) -> None:
        self.driver = str(settings.EVENT_BUS_DRIVER or "rabbitmq").lower()
        self.url = settings.RABBITMQ_URL
        self.exchange = settings.RABBITMQ_EXCHANGE
        self._connection = None
        self._channel = None
        self._lock = threading.RLock()
        self._memory_handlers: dict[str, list[Callable]] = {}

    def connect(self) -> None:
        if self.driver == "memory":
            return
        with self._lock:
            if self._channel is not None and self._channel.is_open:
                return
            params = pika.URLParameters(self.url)
            params.connection_attempts = 1
            params.socket_timeout = 3
            params.blocked_connection_timeout = 3
            params.heartbeat = 0
            connection = pika.BlockingConnection(params)
            channel = connection.channel()
            channel.exchange_declare(exchange=self.exchange, exchange_type="topic", durable=True)
            channel.exchange_declare(exchange=DLX_EXCHANGE, exchange_type="fanout", durable=True)
            channel.queue_declare(queue=DLQ_QUEUE, durable=True)
            channel.queue_bind(queue=DLQ_QUEUE, exchange=DLX_EXCHANGE, routing_key="")
            self._connection = connection
            self._channel = channel
            logger.info("RabbitMQ connecté (%s)", self.exchange)

    def connect_silently(self) -> None:
        if self.driver == "memory":
            return
        for attempt in range(30):
            try:
                self.connect()
                return
            except Exception as exc:  # noqa: BLE001
                logger.warning("RabbitMQ indisponible (tentative %s): %s", attempt + 1, exc)
                time.sleep(min(30, 2 ** min(attempt, 5)))

    def is_broker_up(self) -> bool:
        if self.driver == "memory":
            return True
        return bool(
            self._channel
            and self._channel.is_open
            and self._connection
            and self._connection.is_open
        )

    def get_status(self) -> str:
        if self.driver == "memory":
            return "disabled"
        return "up" if self.is_broker_up() else "down"

    def close(self) -> None:
        with self._lock:
            for resource in (self._channel, self._connection):
                try:
                    if resource and resource.is_open:
                        resource.close()
                except Exception:  # noqa: BLE001
                    pass
            self._channel = None
            self._connection = None

    def publish(
        self,
        name: str,
        payload: dict,
        *,
        expiration_ms: int | None = None,
        headers: dict | None = None,
    ) -> str:
        event_id = str(uuid.uuid4())
        envelope = {
            "eventId": event_id,
            "type": name,
            "name": name,
            "occurredAt": _utc_iso(),
            "data": payload,
            "payload": payload,
        }

        if self.driver == "memory":
            for handler in list(self._memory_handlers.get(name, [])):
                try:
                    handler(envelope)
                except Exception:  # noqa: BLE001
                    logger.exception("Erreur handler mémoire %s", name)
            return event_id

        if name == "telegram.send.otp" and expiration_ms is None:
            expiration_ms = settings.OTP_TTL_SECONDS * 1000

        last_exc: Exception | None = None
        for attempt in range(2):
            try:
                with self._lock:
                    if not self.is_broker_up():
                        self.connect()
                    else:
                        self._connection.process_data_events(time_limit=0)
                        if not self.is_broker_up():
                            self.connect()
                    properties = pika.BasicProperties(
                        delivery_mode=2,
                        message_id=event_id,
                        timestamp=int(time.time()),
                        content_type="application/json",
                        headers=headers or {},
                        expiration=str(expiration_ms) if expiration_ms else None,
                    )
                    self._channel.basic_publish(
                        exchange=self.exchange,
                        routing_key=name,
                        body=json.dumps(envelope, default=_json_default).encode("utf-8"),
                        properties=properties,
                    )
                last_exc = None
                break
            except Exception as exc:  # noqa: BLE001
                last_exc = exc
                self.close()
                if attempt == 0:
                    logger.warning("Reconnexion RabbitMQ avant nouvelle tentative (%s): %s", name, exc)
                    continue

        if last_exc is not None:
            raise BrokerUnavailable(f"BROKER_UNAVAILABLE: {last_exc}") from last_exc

        logger.info("Publié: %s (eventId=%s)", name, event_id)
        return event_id

    def subscribe_memory(self, names: list[str], handler: Callable) -> None:
        for name in names:
            self._memory_handlers.setdefault(name, []).append(handler)


class BoundedIdempotencyCache:
    def __init__(self, max_size: int = 10000, ttl_seconds: int = 86400):
        self.max_size = max_size
        self.ttl = ttl_seconds
        self._data: OrderedDict[str, float] = OrderedDict()
        self._lock = threading.Lock()

    def seen(self, event_id: str | None) -> bool:
        if not event_id:
            return False
        now = time.time()
        with self._lock:
            timestamp = self._data.get(event_id)
            if timestamp is None:
                return False
            if now - timestamp > self.ttl:
                self._data.pop(event_id, None)
                return False
            return True

    def add(self, event_id: str | None) -> None:
        if not event_id:
            return
        with self._lock:
            self._data[event_id] = time.time()
            self._data.move_to_end(event_id)
            while len(self._data) > self.max_size:
                self._data.popitem(last=False)


def consume_queue(
    queue: str,
    routing_keys: list[str],
    handler: Callable[[dict], None],
    *,
    prefetch: int = 1,
) -> None:
    """Boucle de consommation résiliente pika (une connexion dédiée par thread)."""
    if str(settings.EVENT_BUS_DRIVER).lower() == "memory":
        return

    idempotency = BoundedIdempotencyCache()
    max_retries = int(getattr(settings, "RABBITMQ_MAX_RETRIES", 3))

    while True:
        connection = None
        try:
            params = pika.URLParameters(settings.RABBITMQ_URL)
            params.connection_attempts = 1
            params.socket_timeout = 5
            params.heartbeat = 30
            connection = pika.BlockingConnection(params)
            channel = connection.channel()
            channel.exchange_declare(
                exchange=settings.RABBITMQ_EXCHANGE, exchange_type="topic", durable=True
            )
            channel.exchange_declare(exchange=DLX_EXCHANGE, exchange_type="fanout", durable=True)
            channel.queue_declare(queue=DLQ_QUEUE, durable=True)
            channel.queue_bind(queue=DLQ_QUEUE, exchange=DLX_EXCHANGE, routing_key="")
            channel.queue_declare(
                queue=queue,
                durable=True,
                arguments={"x-dead-letter-exchange": DLX_EXCHANGE},
            )
            for key in routing_keys:
                channel.queue_bind(queue=queue, exchange=settings.RABBITMQ_EXCHANGE, routing_key=key)
            channel.basic_qos(prefetch_count=prefetch)

            def on_message(ch, method, properties, body):
                attempt = int((properties.headers or {}).get("x-retry-count", 1))
                try:
                    envelope = json.loads(body.decode("utf-8"))
                except Exception:  # noqa: BLE001
                    ch.basic_nack(method.delivery_tag, requeue=False)
                    return

                expiration = properties.expiration
                if expiration:
                    try:
                        occurred = datetime.fromisoformat(
                            str(envelope.get("occurredAt", "")).replace("Z", "+00:00")
                        ).timestamp()
                        if occurred and time.time() > occurred + int(expiration) / 1000:
                            logger.warning("Message expiré ignoré (eventId=%s)", envelope.get("eventId"))
                            ch.basic_ack(method.delivery_tag)
                            return
                    except (ValueError, TypeError):
                        pass

                event_id = envelope.get("eventId")
                if idempotency.seen(event_id):
                    logger.info("Événement déjà traité (eventId=%s), ignoré", event_id)
                    ch.basic_ack(method.delivery_tag)
                    return

                try:
                    handler(envelope)
                    idempotency.add(event_id)
                    ch.basic_ack(method.delivery_tag)
                except Exception:  # noqa: BLE001
                    logger.exception("Erreur traitement %s (tentative %s/%s)", queue, attempt, max_retries)
                    if attempt >= max_retries:
                        ch.basic_nack(method.delivery_tag, requeue=False)
                    else:
                        new_headers = dict(properties.headers or {})
                        new_headers.update({"x-retry-count": attempt + 1, "x-attempt": attempt + 1})
                        ch.basic_publish(
                            exchange="",
                            routing_key=queue,
                            body=body,
                            properties=pika.BasicProperties(
                                delivery_mode=2,
                                message_id=event_id,
                                headers=new_headers,
                                expiration=properties.expiration,
                                content_type=properties.content_type,
                            ),
                        )
                        ch.basic_ack(method.delivery_tag)

            channel.basic_consume(queue=queue, on_message_callback=on_message)
            logger.info("Consommation active sur %s pour %s", queue, routing_keys)
            channel.start_consuming()
        except Exception as exc:  # noqa: BLE001
            logger.warning("Consommateur %s interrompu: %s", queue, exc)
            time.sleep(3)
        finally:
            try:
                if connection and connection.is_open:
                    connection.close()
            except Exception:  # noqa: BLE001
                pass


bus = EventBus()
