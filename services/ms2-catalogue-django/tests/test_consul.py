"""Tests for Consul service registration, Traefik Catalog tags, retries, and health state."""

from __future__ import annotations

import importlib.util
import json
import tempfile
import urllib.error
from pathlib import Path
from unittest.mock import MagicMock, patch

from django.conf import settings as django_settings
from django.test import TestCase, override_settings

from common import consul


def _ok_http_response():
    resp = MagicMock()
    resp.status = 200
    resp.__enter__.return_value = resp
    resp.__exit__.return_value = False
    return resp


class ConsulRegistrationTests(TestCase):
    def tearDown(self) -> None:
        consul._stop_background_retry()
        consul._set_registered(False)

    @override_settings(
        SERVICE_NAME="ms2-catalogue",
        SERVICE_ADDRESS="10.10.2.20",
        PORT=3002,
    )
    def test_build_registration_preserves_node_identity_traefik_tags_and_ready_check(self) -> None:
        reg = consul.build_registration()

        self.assertEqual(reg["ID"], "ms2-catalogue-10.10.2.20-3002")
        self.assertEqual(reg["Name"], "ms2-catalogue")
        self.assertEqual(reg["Address"], "10.10.2.20")
        self.assertEqual(reg["Port"], 3002)

        tags = reg["Tags"]
        self.assertIn("ms2", tags)
        self.assertIn("catalogue", tags)
        self.assertIn("search", tags)
        self.assertIn("traefik.enable=true", tags)
        self.assertIn(
            "traefik.http.routers.ms2.rule=PathPrefix(`/api/offers`) || PathPrefix(`/api/categories`) || PathPrefix(`/api/merchant`) || PathPrefix(`/media`)",
            tags,
        )
        self.assertIn("traefik.http.routers.ms2.entrypoints=web", tags)
        self.assertIn("traefik.http.services.ms2.loadbalancer.server.port=3002", tags)

        # Verify internal & health endpoints are never included in Traefik routing rules.
        router_rules = [t for t in tags if t.startswith("traefik.http.routers.")]
        for rule in router_rules:
            self.assertNotIn("/internal", rule)
            self.assertNotIn("/health", rule)

        self.assertEqual(
            reg["Check"],
            {
                "HTTP": "http://10.10.2.20:3002/health/ready",
                "Interval": "10s",
                "Timeout": "5s",
                "DeregisterCriticalServiceAfter": "1m",
            },
        )

    @override_settings(DEBUG=False, SERVICE_ADDRESS="")
    def test_production_requires_service_address_without_hardcoded_fallback(self) -> None:
        # get_service_address() falls back to os.environ : neutraliser aussi
        # l'environnement du process (le test doit passer même SERVICE_ADDRESS défini).
        with patch.dict("os.environ", {"SERVICE_ADDRESS": ""}):
            with self.assertRaises(RuntimeError):
                consul.get_service_address()

    @override_settings(
        CONSUL_ENABLED=True,
        CONSUL_HOST="consul-s0",
        CONSUL_PORT=8500,
        SERVICE_ADDRESS="10.10.2.20",
        PORT=3002,
    )
    @patch("common.consul.urllib.request.urlopen")
    def test_register_and_deregister_updates_health_consul_status(self, mock_urlopen) -> None:
        mock_urlopen.return_value = _ok_http_response()

        ok = consul.register_with_consul(max_retries=2, base_delay=0.0, background_interval=0.0)
        self.assertTrue(ok)
        self.assertTrue(consul.is_consul_registered())

        # Inspect sent registration request
        req = mock_urlopen.call_args.args[0]
        self.assertEqual(req.full_url, "http://consul-s0:8500/v1/agent/service/register")
        self.assertEqual(req.get_method(), "PUT")
        body = json.loads(req.data.decode("utf-8"))
        self.assertEqual(body["ID"], "ms2-catalogue-10.10.2.20-3002")

        health_up = self.client.get("/health").json()
        self.assertEqual(health_up["consul"], "registered")

        dereg_ok = consul.deregister_from_consul()
        self.assertTrue(dereg_ok)
        self.assertFalse(consul.is_consul_registered())
        dereg_req = mock_urlopen.call_args.args[0]
        self.assertEqual(
            dereg_req.full_url,
            "http://consul-s0:8500/v1/agent/service/deregister/ms2-catalogue-10.10.2.20-3002",
        )
        self.assertEqual(dereg_req.get_method(), "PUT")

        health_down = self.client.get("/health").json()
        self.assertEqual(health_down["consul"], "unregistered")

    @override_settings(
        CONSUL_ENABLED=True,
        CONSUL_HOST="consul-s0",
        CONSUL_PORT=8500,
        SERVICE_ADDRESS="10.10.2.20",
        PORT=3002,
    )
    @patch("common.consul.urllib.request.urlopen")
    def test_register_retries_and_survives_temporary_consul_outage(self, mock_urlopen) -> None:
        mock_urlopen.side_effect = [
            urllib.error.URLError("consul booting"),
            _ok_http_response(),
        ]
        self.assertTrue(
            consul.register_with_consul(max_retries=3, base_delay=0.0, background_interval=0.0)
        )
        self.assertEqual(mock_urlopen.call_count, 2)

        mock_urlopen.reset_mock()
        mock_urlopen.side_effect = urllib.error.URLError("consul unreachable")
        self.assertFalse(
            consul.register_with_consul(max_retries=2, base_delay=0.0, background_interval=0.0)
        )
        self.assertFalse(consul.is_consul_registered())
        # Liveness remains 200 even when Consul is unavailable.
        self.assertEqual(self.client.get("/health/live").status_code, 200)

    @override_settings(
        CONSUL_ENABLED=False,
        CONSUL_HOST="consul-s0",
        SERVICE_ADDRESS="10.10.2.20",
    )
    @patch("common.consul.urllib.request.urlopen")
    def test_disabled_consul_never_registers_worker_instances(self, mock_urlopen) -> None:
        self.assertFalse(consul.register_with_consul())
        mock_urlopen.assert_not_called()

    @override_settings(
        CONSUL_ENABLED=True,
        CONSUL_HOST="consul-s0",
        SERVICE_ADDRESS="10.10.2.20",
    )
    @patch("common.consul.urllib.request.urlopen")
    def test_state_file_shares_consul_status_across_gunicorn_workers(self, mock_urlopen) -> None:
        mock_urlopen.return_value = _ok_http_response()
        with tempfile.TemporaryDirectory() as tmp:
            state_path = str(Path(tmp) / "ms2_consul_state")
            with override_settings(CONSUL_STATE_FILE=state_path):
                consul.register_with_consul(max_retries=1, base_delay=0.0, background_interval=0.0)
                # Simulate a separate worker process that did not register in its own memory
                with consul._state_lock:
                    consul._is_registered = False
                self.assertTrue(consul.is_consul_registered())
                self.assertEqual(self.client.get("/health").json()["consul"], "registered")

    @patch("django.setup")
    @patch("common.consul.deregister_from_consul", return_value=True)
    @patch("common.consul.register_with_consul", return_value=True)
    def test_gunicorn_hooks_register_and_deregister(
        self, mock_register, mock_deregister, _mock_setup
    ) -> None:
        conf_path = Path(django_settings.BASE_DIR) / "gunicorn.conf.py"
        spec = importlib.util.spec_from_file_location("gunicorn_conf_test", conf_path)
        module = importlib.util.module_from_spec(spec)
        assert spec and spec.loader
        spec.loader.exec_module(module)

        module.when_ready(MagicMock())
        mock_register.assert_called_once()

        module.on_exit(MagicMock())
        mock_deregister.assert_called_once()
