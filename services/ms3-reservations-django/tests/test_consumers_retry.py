"""Consumer retry-to-DLQ (3 attempts) + X-Request-Id middleware tests."""

from types import SimpleNamespace
from unittest.mock import patch

from django.test import Client, TestCase

from messaging import consumers


class FakeChannel:
    def __init__(self):
        self.published = []
        self.acked = []
        self.nacked = []

    def basic_publish(self, exchange, routing_key, body, properties=None):
        self.published.append(
            {"exchange": exchange, "routing_key": routing_key, "body": body, "properties": properties}
        )

    def basic_ack(self, delivery_tag=None):
        self.acked.append(delivery_tag)

    def basic_nack(self, delivery_tag=None, requeue=False):
        self.nacked.append((delivery_tag, requeue))


def _method(retry_count=None):
    return SimpleNamespace(delivery_tag=7, routing_key="merchant.suspended", exchange="forsa.events")


def _properties(retry_count=None):
    headers = {}
    if retry_count is not None:
        headers["x-retry-count"] = retry_count
    return SimpleNamespace(
        headers=headers,
        content_type="application/json",
        message_id="evt-1",
        correlation_id=None,
    )


def _failing_handler(event_type, payload, envelope):
    raise RuntimeError("boom")


def _ok_handler(event_type, payload, envelope):
    return None


VALID_BODY = b'{"eventId":"evt-1","type":"merchant.suspended","payload":{"shopId":"shop-1"}}'


class ConsumerRetryTests(TestCase):
    def test_success_acks_without_publish(self):
        channel = FakeChannel()
        callback = consumers.make_pika_callback("ms3.shop.events")
        with patch.dict(consumers.QUEUE_HANDLERS, {"ms3.shop.events": _ok_handler}):
            callback(channel, _method(), _properties(0), VALID_BODY)
        self.assertEqual(channel.acked, [7])
        self.assertEqual(channel.published, [])
        self.assertEqual(channel.nacked, [])

    def test_first_failure_republishes_with_retry_count_1_and_acks(self):
        channel = FakeChannel()
        callback = consumers.make_pika_callback("ms3.shop.events")
        with patch.dict(consumers.QUEUE_HANDLERS, {"ms3.shop.events": _failing_handler}):
            callback(channel, _method(), _properties(0), VALID_BODY)
        self.assertEqual(len(channel.published), 1)
        self.assertEqual(channel.published[0]["routing_key"], "merchant.suspended")
        self.assertEqual(channel.published[0]["properties"].headers["x-retry-count"], 1)
        self.assertEqual(channel.acked, [7])
        self.assertEqual(channel.nacked, [])

    def test_third_failure_nacks_to_dlq_without_republish(self):
        # x-retry-count=2 means this delivery is attempt 3 of 3.
        channel = FakeChannel()
        callback = consumers.make_pika_callback("ms3.shop.events")
        with patch.dict(consumers.QUEUE_HANDLERS, {"ms3.shop.events": _failing_handler}):
            callback(channel, _method(), _properties(2), VALID_BODY)
        self.assertEqual(channel.published, [])
        self.assertEqual(channel.acked, [])
        self.assertEqual(channel.nacked, [(7, False)])


class RequestIdMiddlewareTests(TestCase):
    def test_health_echoes_incoming_request_id(self):
        response = Client().get("/health/live", HTTP_X_REQUEST_ID="req-test-123")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("X-Request-Id"), "req-test-123")

    def test_health_generates_request_id_when_absent(self):
        response = Client().get("/health/live")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers.get("X-Request-Id"))
