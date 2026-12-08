"""Enregistrement Consul + tags Traefik v3 pour MS1."""
from __future__ import annotations

import logging
import threading
import time
import uuid

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

SERVICE_NAME = "ms1-accounts"
_registered = False
_registered_lock = threading.Lock()


def is_registered() -> bool:
    return _registered


def _service_id() -> str:
    host = (settings.SERVICE_HOST or "localhost").replace(".", "-")
    return f"{SERVICE_NAME}-{host}-{settings.SERVICE_PORT}"


def _payload() -> dict:
    path_rule = " || ".join(
        f"PathPrefix(`{prefix}`)" for prefix in ("/api/auth", "/api/users", "/api/shops")
    )
    tags = [
        "traefik.enable=true",
        f"traefik.http.routers.{SERVICE_NAME}.rule={path_rule}",
        f"traefik.http.routers.{SERVICE_NAME}.entrypoints=web",
        "traefik.http.routers.ms1-accounts-start.rule=Path(`/api/auth/telegram/start`)",
        "traefik.http.routers.ms1-accounts-start.entrypoints=web",
        "traefik.http.routers.ms1-accounts-start.priority=100",
        "traefik.http.routers.ms1-accounts-start.middlewares=ms1-start-ratelimit",
        (
            "traefik.http.middlewares.ms1-start-ratelimit.ratelimit.average="
            f"{settings.TRAEFIK_START_RATE_LIMIT_AVERAGE}"
        ),
        (
            "traefik.http.middlewares.ms1-start-ratelimit.ratelimit.burst="
            f"{settings.TRAEFIK_START_RATE_LIMIT_BURST}"
        ),
        "traefik.http.middlewares.ms1-start-ratelimit.ratelimit.period=1m",
        "traefik.http.routers.ms1-accounts-recovery.rule=Path(`/api/auth/recovery/start`)",
        "traefik.http.routers.ms1-accounts-recovery.entrypoints=web",
        "traefik.http.routers.ms1-accounts-recovery.priority=100",
        "traefik.http.routers.ms1-accounts-recovery.middlewares=ms1-recovery-ratelimit",
        (
            "traefik.http.middlewares.ms1-recovery-ratelimit.ratelimit.average="
            f"{settings.TRAEFIK_RECOVERY_RATE_LIMIT_AVERAGE}"
        ),
        (
            "traefik.http.middlewares.ms1-recovery-ratelimit.ratelimit.burst="
            f"{settings.TRAEFIK_RECOVERY_RATE_LIMIT_BURST}"
        ),
        "traefik.http.middlewares.ms1-recovery-ratelimit.ratelimit.period=1m",
    ]
    return {
        "ID": _service_id(),
        "Name": SERVICE_NAME,
        "Address": settings.SERVICE_HOST,
        "Port": settings.SERVICE_PORT,
        "Tags": tags,
        "Check": {
            "HTTP": f"http://{settings.SERVICE_HOST}:{settings.SERVICE_PORT}/health",
            "Interval": "10s",
            "Timeout": "3s",
            "DeregisterCriticalServiceAfter": "1m",
        },
    }


def register() -> bool:
    global _registered
    url = f"http://{settings.CONSUL_HOST}:{settings.CONSUL_PORT}/v1/agent/service/register"
    try:
        response = requests.put(url, json=_payload(), timeout=3)
        response.raise_for_status()
        with _registered_lock:
            _registered = True
        logger.info("Service %s enregistré dans Consul", _service_id())
        return True
    except Exception as exc:  # noqa: BLE001
        with _registered_lock:
            _registered = False
        logger.warning("Échec enregistrement Consul: %s", exc)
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
        logger.warning("Échec désenregistrement Consul: %s", exc)
    finally:
        with _registered_lock:
            _registered = False
