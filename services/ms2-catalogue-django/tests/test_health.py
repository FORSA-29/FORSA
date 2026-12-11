"""Health probes — body shape, status codes and truthfulness."""

import re
from unittest.mock import patch

from django.test import TestCase

ISO_UTC = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")


class HealthLiveTests(TestCase):
    def test_live_returns_200_and_alive_body(self):
        response = self.client.get("/health/live")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "alive"})
        self.assertIn("application/json", response["Content-Type"])

    def test_live_body_is_compact_json(self):
        response = self.client.get("/health/live")
        self.assertEqual(response.content, b'{"status":"alive"}')


class HealthTests(TestCase):
    def test_health_returns_200_with_exact_keys(self):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(
            list(payload.keys()),
            [
                "status",
                "service",
                "version",
                "timestamp",
                "database",
                "rabbitmq",
                "consul",
                "authKey",
            ],
        )
        self.assertEqual(payload["status"], "healthy")
        self.assertEqual(payload["service"], "ms2-catalogue")
        self.assertEqual(payload["version"], "1.0.0")
        self.assertEqual(payload["database"], "connected")
        self.assertEqual(payload["rabbitmq"], "disconnected")
        self.assertEqual(payload["consul"], "unregistered")
        self.assertEqual(payload["authKey"], "missing")
        self.assertRegex(payload["timestamp"], ISO_UTC)

    def test_health_is_not_enveloped(self):
        payload = self.client.get("/health").json()
        self.assertNotIn("data", payload)

    @patch("common.health.database_status", return_value="disconnected")
    def test_health_is_503_when_database_is_down(self, _db):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 503)
        payload = response.json()
        self.assertEqual(payload["status"], "unhealthy")
        self.assertEqual(payload["database"], "disconnected")


class HealthReadyTests(TestCase):
    def test_ready_is_503_until_rabbitmq_is_wired(self):
        response = self.client.get("/health/ready")
        self.assertEqual(response.status_code, 503)
        payload = response.json()
        self.assertEqual(
            list(payload.keys()),
            ["status", "service", "timestamp", "database", "rabbitmq", "authKey"],
        )
        self.assertEqual(payload["status"], "unready")
        self.assertEqual(payload["database"], "connected")
        self.assertEqual(payload["rabbitmq"], "disconnected")
        self.assertEqual(payload["authKey"], "missing")
        self.assertRegex(payload["timestamp"], ISO_UTC)

    @patch("common.health.rabbitmq_status", return_value="connected")
    def test_ready_is_200_when_database_and_broker_are_up(self, _mq):
        response = self.client.get("/health/ready")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "ready")

    @patch("common.health.database_status", return_value="disconnected")
    @patch("common.health.rabbitmq_status", return_value="connected")
    def test_ready_is_503_when_database_is_down(self, _mq, _db):
        response = self.client.get("/health/ready")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["status"], "unready")
