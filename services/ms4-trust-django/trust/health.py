"""Health endpoints — Node MS4 shape preserved on ``/health``.

    GET /health        -> {"status": "UP", "service": "ms4-trust",
                           "rabbitmqConnected": bool, "timestamp": ...}
    GET /health/live   -> {"status": "alive"}
    GET /health/ready  -> DB + RabbitMQ readiness (Consul probe)
"""

from __future__ import annotations

from django.conf import settings
from django.http import HttpRequest, JsonResponse

from common import health as health_checks


def _json(payload: dict, http_status: int = 200) -> JsonResponse:
    return JsonResponse(
        payload,
        status=http_status,
        json_dumps_params={"separators": (",", ":")},
    )


def health_live(request: HttpRequest) -> JsonResponse:
    return _json({"status": "alive"}, 200)


def health_ready(request: HttpRequest) -> JsonResponse:
    db_status = health_checks.database_status()
    mq_status = health_checks.rabbitmq_status()
    is_ready = db_status == "connected" and mq_status == "connected"
    return _json(
        {
            "status": "ready" if is_ready else "unready",
            "service": settings.SERVICE_NAME,
            "timestamp": health_checks.iso_now(),
            "database": db_status,
            "rabbitmq": mq_status,
            "authKey": health_checks.auth_key_status(),
        },
        200 if is_ready else 503,
    )


def health(request: HttpRequest) -> JsonResponse:
    """Node MS4 contract: always reports UP/DOWN with rabbitmqConnected flag."""
    db_status = health_checks.database_status()
    is_up = db_status == "connected"
    return _json(
        {
            "status": "UP" if is_up else "DOWN",
            "service": settings.SERVICE_NAME,
            "rabbitmqConnected": health_checks.rabbitmq_status() == "connected",
            "timestamp": health_checks.iso_now(),
        },
        200 if is_up else 503,
    )
