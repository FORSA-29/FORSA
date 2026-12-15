"""HashiCorp Consul service registration and deregistration for Django MS2.

Direct port of ``services/ms2-catalogue/src/services/consulService.ts`` using
Python's standard library ``urllib.request``. Only the Gunicorn API process invokes
``register_with_consul()`` / ``deregister_from_consul()``; background consumer
and expiration workers intentionally never register as HTTP instances.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from django.conf import settings

logger = logging.getLogger(__name__)

_state_lock = threading.Lock()
_is_registered = False
_stop_retry_event: threading.Event | None = None
_retry_thread: threading.Thread | None = None


def _state_file_path() -> Path | None:
    raw = (
        getattr(settings, "CONSUL_STATE_FILE", "")
        or os.environ.get("CONSUL_STATE_FILE", "")
    ).strip()
    return Path(raw) if raw else None


def _set_registered(value: bool) -> None:
    global _is_registered
    with _state_lock:
        _is_registered = value
    state_file = _state_file_path()
    if state_file is not None:
        try:
            state_file.write_text("registered" if value else "unregistered", encoding="utf-8")
        except OSError as exc:
            logger.debug("Could not write Consul state file %s: %s", state_file, exc)


def is_consul_registered() -> bool:
    """Return True if the API service currently holds an active Consul registration."""
    state_file = _state_file_path()
    if state_file is not None and state_file.exists():
        try:
            return state_file.read_text(encoding="utf-8").strip() == "registered"
        except OSError:
            pass
    with _state_lock:
        return _is_registered


def get_service_address() -> str:
    """Return the routable address advertised to Consul (never hardcoded IP)."""
    addr = (
        getattr(settings, "SERVICE_ADDRESS", "")
        or os.environ.get("SERVICE_ADDRESS", "")
    ).strip()
    if not addr:
        if not getattr(settings, "DEBUG", False):
            raise RuntimeError(
                "SERVICE_ADDRESS environment variable is required in production for Consul registration."
            )
        return "localhost"
    return addr


def get_consul_service_id() -> str:
    service_name = getattr(settings, "SERVICE_NAME", "ms2-catalogue")
    port = int(getattr(settings, "PORT", 3002))
    return f"{service_name}-{get_service_address()}-{port}"


def build_registration() -> dict[str, Any]:
    """Build the Consul agent registration payload matching Node ``consulService.ts``."""
    service_name = getattr(settings, "SERVICE_NAME", "ms2-catalogue")
    service_address = get_service_address()
    port = int(getattr(settings, "PORT", 3002))
    service_id = f"{service_name}-{service_address}-{port}"

    return {
        "ID": service_id,
        "Name": service_name,
        "Tags": [
            "ms2",
            "catalogue",
            "search",
            "traefik.enable=true",
            "traefik.http.routers.ms2.rule=PathPrefix(`/api/offers`) || PathPrefix(`/api/categories`) || PathPrefix(`/api/merchant`) || PathPrefix(`/media`)",
            "traefik.http.routers.ms2.entrypoints=web",
            f"traefik.http.services.ms2.loadbalancer.server.port={port}",
        ],
        "Address": service_address,
        "Port": port,
        "Check": {
            "HTTP": f"http://{service_address}:{port}/health/ready",
            "Interval": "10s",
            "Timeout": "5s",
            "DeregisterCriticalServiceAfter": "1m",
        },
    }


def _consul_put(path: str, body: dict[str, Any] | None = None, timeout: float = 5.0) -> None:
    consul_host = getattr(settings, "CONSUL_HOST", "").strip()
    consul_port = int(getattr(settings, "CONSUL_PORT", 8500))
    if not consul_host:
        raise RuntimeError("CONSUL_HOST is not configured.")

    url = f"http://{consul_host}:{consul_port}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else b""
    headers = {"Content-Type": "application/json"} if body is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method="PUT")

    with urllib.request.urlopen(req, timeout=timeout) as resp:
        status_code = getattr(resp, "status", 200)
        if status_code < 200 or status_code >= 300:
            raise RuntimeError(f"Consul responded with HTTP {status_code}")


def _stop_background_retry() -> None:
    global _stop_retry_event, _retry_thread
    with _state_lock:
        event = _stop_retry_event
        thread = _retry_thread
        _stop_retry_event = None
        _retry_thread = None

    if event is not None:
        event.set()
    if thread is not None and thread.is_alive() and thread is not threading.current_thread():
        thread.join(timeout=2.0)


def _schedule_background_retry(interval: float = 30.0) -> None:
    global _stop_retry_event, _retry_thread
    with _state_lock:
        if _retry_thread is not None and _retry_thread.is_alive():
            return
        stop_event = threading.Event()
        _stop_retry_event = stop_event

        def _retry_loop() -> None:
            while not stop_event.wait(interval):
                try:
                    registration = build_registration()
                    _consul_put("/v1/agent/service/register", registration)
                    _set_registered(True)
                    logger.info(
                        "Background Consul registration succeeded (ID=%s)",
                        registration["ID"],
                    )
                    return
                except (urllib.error.URLError, TimeoutError, OSError, RuntimeError) as exc:
                    _set_registered(False)
                    logger.debug("Background Consul registration attempt failed: %s", exc)

        thread = threading.Thread(
            target=_retry_loop,
            name="consul-registration-retry",
            daemon=True,
        )
        _retry_thread = thread
        thread.start()


def register_with_consul(
    *,
    max_retries: int = 5,
    base_delay: float = 1.0,
    background_interval: float = 30.0,
) -> bool:
    """Register MS2 with Consul, retrying on failure and scheduling background recovery."""
    if not getattr(settings, "CONSUL_ENABLED", True):
        logger.info("Consul registration disabled via CONSUL_ENABLED=false.")
        return False

    consul_host = getattr(settings, "CONSUL_HOST", "").strip()
    if not consul_host:
        logger.warning("CONSUL_HOST is not configured; skipping Consul registration.")
        return False

    registration = build_registration()
    service_id = registration["ID"]

    attempts = max(1, max_retries)
    for attempt in range(attempts):
        try:
            _consul_put("/v1/agent/service/register", registration)
            _stop_background_retry()
            _set_registered(True)
            logger.info(
                "Registered with Consul successfully (ID=%s, Address=%s, Port=%s)",
                service_id,
                registration["Address"],
                registration["Port"],
            )
            return True
        except (urllib.error.URLError, TimeoutError, OSError, RuntimeError) as exc:
            _set_registered(False)
            is_last = attempt == attempts - 1
            if is_last:
                logger.error(
                    "Could not register with Consul after %s attempt(s); scheduling background retry every %ss: %s",
                    attempts,
                    background_interval,
                    exc,
                )
                if background_interval > 0:
                    _schedule_background_retry(interval=background_interval)
                return False

            delay = min(base_delay * (2**attempt), 10.0) if base_delay > 0 else 0.0
            logger.warning(
                "Consul registration attempt %s/%s failed: %s. Retrying in %.1fs...",
                attempt + 1,
                attempts,
                exc,
                delay,
            )
            if delay > 0:
                time.sleep(delay)

    return False


def deregister_from_consul() -> bool:
    """Deregister MS2 from Consul on graceful shutdown and stop retry timers."""
    _stop_background_retry()

    if not getattr(settings, "CONSUL_ENABLED", True):
        _set_registered(False)
        return False

    consul_host = getattr(settings, "CONSUL_HOST", "").strip()
    if not consul_host:
        _set_registered(False)
        return False

    try:
        service_id = get_consul_service_id()
        encoded_id = urllib.parse.quote(service_id, safe="")
        _consul_put(f"/v1/agent/service/deregister/{encoded_id}")
        _set_registered(False)
        logger.info("Deregistered from Consul successfully (ID=%s)", service_id)
        return True
    except (urllib.error.URLError, TimeoutError, OSError, RuntimeError) as exc:
        _set_registered(False)
        logger.warning("Failed to deregister from Consul on shutdown: %s", exc)
        return False
