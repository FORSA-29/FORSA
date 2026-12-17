"""
Health endpoints.

    GET /health/live   -> 200 {"status": "alive"}               (liveness)
    GET /health/ready  -> 200/503 readiness (DB + RabbitMQ)      (Consul probe)
    GET /health        -> 200/503 overall status (DB decides)   (legacy probe)

Bodies are byte-compatible with the Node service: same keys, same order,
same status values, compact JSON, ISO-8601 UTC timestamps.
"""

from __future__ import annotations

import os
from pathlib import Path

from django.conf import settings
from django.http import Http404, HttpRequest, HttpResponse, JsonResponse
from django.views.static import serve as static_serve

from common import health as health_checks


def _json(payload: dict, http_status: int = 200) -> JsonResponse:
    return JsonResponse(
        payload,
        status=http_status,
        json_dumps_params={"separators": (",", ":")},
    )


def health_live(request: HttpRequest) -> JsonResponse:
    """Process is up — no dependency checked."""
    return _json({"status": "alive"}, 200)


def health_ready(request: HttpRequest) -> JsonResponse:
    """Consul readiness probe: DB and broker must both be reachable."""
    db_status = health_checks.database_status()
    mq_status = health_checks.rabbitmq_status()
    is_ready = db_status == "connected" and mq_status == "connected"

    return _json(
        {
            "status": "ready" if is_ready else "unready",
            "service": health_checks.service_metadata()["service"],
            "timestamp": health_checks.iso_now(),
            "database": db_status,
            "rabbitmq": mq_status,
            "authKey": health_checks.auth_key_status(),
        },
        200 if is_ready else 503,
    )


def health(request: HttpRequest) -> JsonResponse:
    """Overall health: only the database is considered, as before."""
    db_status = health_checks.database_status()
    is_healthy = db_status == "connected"

    return _json(
        {
            "status": "healthy" if is_healthy else "unhealthy",
            "service": health_checks.service_metadata()["service"],
            "version": health_checks.service_metadata()["version"],
            "timestamp": health_checks.iso_now(),
            "database": db_status,
            "rabbitmq": health_checks.rabbitmq_status(),
            "consul": health_checks.consul_status(),
            "authKey": health_checks.auth_key_status(),
        },
        200 if is_healthy else 503,
    )


def media(request: HttpRequest, path: str):
    """Serve uploaded files from disk, falling back to StoredMedia in PostgreSQL."""
    try:
        response = static_serve(request, path, document_root=settings.MEDIA_ROOT)
    except Http404:
        clean_name = os.path.basename((path or "").strip("/"))
        if not clean_name or clean_name != (path or "").strip("/"):
            raise
        from django.db import DatabaseError, close_old_connections

        from catalogue.models import StoredMedia

        try:
            close_old_connections()
            asset = StoredMedia.objects.filter(filename=clean_name).first()
        except DatabaseError as exc:
            raise Http404("Media temporarily unavailable.") from exc
        if asset is None:
            raise
        raw = bytes(asset.content)
        try:
            cache_dir = Path(settings.MEDIA_ROOT)
            cache_dir.mkdir(parents=True, exist_ok=True)
            (cache_dir / clean_name).write_bytes(raw)
        except OSError:
            pass
        response = HttpResponse(raw, content_type=asset.mime_type or "image/jpeg")
        response["Cache-Control"] = "public, max-age=86400"
    response["Cross-Origin-Resource-Policy"] = "cross-origin"
    return response


def not_found(request: HttpRequest, *args, **kwargs) -> JsonResponse:
    """Catch-all 404 — mirrors Express' final ``app.use`` middleware.

    Registered last in the URLConf so the JSON body is returned even when
    ``DEBUG=True`` (Django would otherwise render an HTML debug page).
    """
    return _json({"error": {"code": "NOT_FOUND", "message": "Route not found."}}, 404)
