"""Enregistrement Consul pour MS5."""
from __future__ import annotations

import logging
import threading
import time
import uuid

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

SERVICE_NAME = "ms5-notifications"
_registered = False
_lock = threading.Lock()


def is_registered() -> bool:
    return _registered


def _service_id() -> str:
    host = (settings.SERVICE_HOST or "127.0.0.1").replace(".", "-")
    return f"{SERVICE_NAME}-{host}-{settings.SERVICE_PORT}"


def register() -> bool:
    global _registered
    url = f"http://{settings.CONSUL_HOST}:{settings.CONSUL_PORT}/v1/agent/service/register"
    payload = {
        "ID": _service_id(),
        "Name": SERVICE_NAME,
        "Address": settings.SERVICE_HOST,
        "Port": settings.SERVICE_PORT,
        "Tags": [
            "traefik.enable=true",
            "traefik.http.routers.ms5-notifications.rule=PathPrefix(`/api/notifications`)",
            "traefik.http.routers.ms5-notifications.entrypoints=web",
        ],
        "Check": {
            "HTTP": f"http://{settings.SERVICE_HOST}:{settings.SERVICE_PORT}/health",
            "Interval": "10s",
            "Timeout": "3s",
            "DeregisterCriticalServiceAfter": "1m",
        },
    }
    try:
        response = requests.put(url, json=payload, timeout=3)
        response.raise_for_status()
        with _lock:
            _registered = True
        logger.info("Service %s enregistré dans Consul", _service_id())
        return True
    except Exception as exc:  # noqa: BLE001
        with _lock:
            _registered = False
        logger.warning("Échec enregistrement Consul MS5: %s", exc)
        return False


def register_forever() -> None:
    attempt = 0
    while True:
        if register():
            attempt = 0
            time.sleep(60)
            if register():
                continue
        attempt += 1
        time.sleep(min(30, (2 ** min(attempt, 5))) + (uuid.uuid4().int % 500) / 1000)


def deregister() -> None:
    global _registered
    url = f"http://{settings.CONSUL_HOST}:{settings.CONSUL_PORT}/v1/agent/service/deregister/{_service_id()}"
    try:
        requests.put(url, timeout=3)
    except Exception as exc:  # noqa: BLE001
        logger.warning("Échec désenregistrement Consul MS5: %s", exc)
    finally:
        with _lock:
            _registered = False
