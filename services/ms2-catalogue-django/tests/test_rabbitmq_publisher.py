"""Unit & integration tests for RabbitMQ transport, confirms, retries, and health."""

from __future__ import annotations

import json
from unittest.mock import MagicMock, patch

import pika
import pika.exceptions
from django.test import TestCase, override_settings

from common.events import build_event, publish_event
from inventory.models import MovementType, StockMovement
from inventory.services import reserve_stock
from messaging import rabbitmq
from messaging.rabbitmq import QUEUE_SPECS, close_rabbitmq, declare_topology, publish_to_exchange
from tests.api_helpers import make_category, make_offer, make_shop


def _fake_connection_factory():
    connection = MagicMock()
    channel = MagicMock()
    connection.is_open = True
    channel.is_open = True
    connection.channel.return_value = channel
    return connection, channel


class RabbitMQTopologyAndPublisherTests(TestCase):
    def tearDown(self) -> None:
        close_rabbitmq()

    def test_declare_topology_matches_node_exchanges_queues_dlq_and_ttl(self) -> None:
        channel = MagicMock()
        declare_topology(channel)

        channel.exchange_declare.assert_any_call(
            exchange="forsa.events", exchange_type="topic", durable=True
        )
        channel.exchange_declare.assert_any_call(
            exchange="forsa.events.dlx", exchange_type="topic", durable=True
        )

        for queue_name, routing_keys in QUEUE_SPECS:
            dlq_name = f"{queue_name}.dlq"
            channel.queue_declare.assert_any_call(queue=dlq_name, durable=True)
            channel.queue_declare.assert_any_call(
                queue=queue_name,
                durable=True,
                arguments={
                    "x-dead-letter-exchange": "forsa.events.dlx",
                    "x-message-ttl": 86400000,
                },
            )
            for rk in routing_keys:
                channel.queue_bind.assert_any_call(
                    queue=queue_name, exchange="forsa.events", routing_key=rk
                )
                channel.queue_bind.assert_any_call(
                    queue=dlq_name, exchange="forsa.events.dlx", routing_key=rk
                )

    @override_settings(RABBITMQ_URL="amqp://forsa:forsa@localhost:5672")
    @patch("messaging.rabbitmq.pika.BlockingConnection")
    def test_publish_uses_confirms_persistent_properties_and_wire_envelope(
        self, mock_conn_cls
    ) -> None:
        connection, channel = _fake_connection_factory()
        mock_conn_cls.return_value = connection

        event = build_event(
            "offer.published",
            {"offerId": "o-1", "merchantId": "m-1", "shopId": "s-1", "categoryId": "c-1"},
            event_id="evt-123",
            correlation_id="corr-99",
        )
        ok = publish_event(event)

        self.assertTrue(ok)
        channel.confirm_delivery.assert_called_once()
        channel.basic_publish.assert_called_once()

        kwargs = channel.basic_publish.call_args.kwargs
        self.assertEqual(kwargs["exchange"], "forsa.events")
        self.assertEqual(kwargs["routing_key"], "offer.published")
        self.assertFalse(kwargs["mandatory"])

        props = kwargs["properties"]
        self.assertEqual(props.delivery_mode, 2)
        self.assertEqual(props.content_type, "application/json")
        self.assertEqual(props.message_id, "evt-123")
        self.assertEqual(props.correlation_id, "corr-99")

        wire = json.loads(kwargs["body"].decode("utf-8"))
        self.assertEqual(wire["eventId"], "evt-123")
        self.assertEqual(wire["type"], "offer.published")
        self.assertEqual(wire["payload"], event["payload"])
        self.assertEqual(wire["data"], event["payload"])

    @override_settings(
        RABBITMQ_URL="amqp://forsa:forsa@localhost:5672",
        RABBITMQ_PUBLISH_RETRIES=2,
        RABBITMQ_RETRY_DELAY_SECONDS=0.0,
    )
    @patch("messaging.rabbitmq.pika.BlockingConnection")
    def test_publish_retries_after_nack_or_connection_error(self, mock_conn_cls) -> None:
        conn1, chan1 = _fake_connection_factory()
        chan1.basic_publish.side_effect = pika.exceptions.NackError([])
        conn2, chan2 = _fake_connection_factory()

        mock_conn_cls.side_effect = [conn1, conn2]

        ok = publish_to_exchange(build_event("offer.expired", {"offerId": "o-2"}))
        self.assertTrue(ok)
        self.assertEqual(mock_conn_cls.call_count, 2)
        chan2.basic_publish.assert_called_once()

    @override_settings(
        RABBITMQ_URL="amqp://forsa:forsa@localhost:5672",
        RABBITMQ_PUBLISH_RETRIES=1,
        RABBITMQ_RETRY_DELAY_SECONDS=0.0,
    )
    @patch(
        "messaging.rabbitmq.pika.BlockingConnection",
        side_effect=pika.exceptions.AMQPConnectionError("broker down"),
    )
    def test_reserve_stock_survives_rabbitmq_outage_after_commit(self, _mock_conn) -> None:
        shop = make_shop()
        category = make_category()
        offer = make_offer(shop, category, quantity_available=2, quantity_initial=2)

        result = reserve_stock(
            offer.id,
            quantity=2,
            reservation_id="99999999-9999-4999-8999-999999999999",
        )
        self.assertEqual(result, {"reserved": True, "idempotent": False})

        offer.refresh_from_db()
        self.assertEqual(offer.quantity_available, 0)
        self.assertEqual(offer.status, "SOLD_OUT")
        self.assertTrue(
            StockMovement.objects.filter(
                reservation_id="99999999-9999-4999-8999-999999999999",
                movement_type=MovementType.RESERVE,
            ).exists()
        )

    @override_settings(RABBITMQ_URL="amqp://forsa:forsa@localhost:5672")
    @patch("messaging.rabbitmq.pika.BlockingConnection")
    def test_health_ready_reflects_live_and_broken_broker(self, mock_conn_cls) -> None:
        conn, _chan = _fake_connection_factory()
        mock_conn_cls.return_value = conn

        ready_ok = self.client.get("/health/ready")
        self.assertEqual(ready_ok.status_code, 200)
        self.assertEqual(ready_ok.json()["rabbitmq"], "connected")

        close_rabbitmq()
        mock_conn_cls.side_effect = pika.exceptions.AMQPConnectionError("down")
        rabbitmq._last_connect_failure = None

        health_live = self.client.get("/health")
        ready_down = self.client.get("/health/ready")
        self.assertEqual(health_live.status_code, 200)
        self.assertEqual(health_live.json()["rabbitmq"], "disconnected")
        self.assertEqual(ready_down.status_code, 503)
        self.assertEqual(ready_down.json()["rabbitmq"], "disconnected")
