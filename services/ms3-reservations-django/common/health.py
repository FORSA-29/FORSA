"""
Health-check building blocks.

The probes are not part of the ``/api`` contract and are therefore rendered as
plain JSON (not wrapped in ``data``), exactly like the Express service.

Phase 3.1 only knows about the database. RabbitMQ, Consul and the MS1 public
key arrive in Phases 3.5 / 3.6 / 3.7; until then the probes report their real
state (``disconnected`` / ``unregistered`` / ``missing``) instead of lying.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone

from django.conf import settings
from django.db import Error as DjangoDbError
from django.db import connection

logger = logging.getLogger(__name__)


def iso_now() -> str:
    """UTC timestamp in the same format as JavaScript's ``Date#toISOString``."""
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def database_status() -> str:
    """Run a trivial query; mirrors ``prisma.$queryRaw`SELECT 1```."""
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
        return "connected"
    except (DjangoDbError, Exception) as exc:
        logger.warning("Database health probe failed (%s): %s", type(exc).__name__, exc)
        try:
            connection.close()
        except Exception:
            pass
        return "disconnected"


def rabbitmq_status() -> str:
    """Return ``connected`` when the RabbitMQ broker connection is live."""
    from messaging.rabbitmq import is_rabbitmq_connected

    return "connected" if is_rabbitmq_connected() else "disconnected"


def consul_status() -> str:
    """Return ``registered`` when the API holds an active Consul registration."""
    from common.consul import is_consul_registered

    return "registered" if is_consul_registered() else "unregistered"


def auth_key_status() -> str:
    """Return ``loaded`` when the MS1 RS256 public key is available."""
    from common.auth import has_ms1_public_key

    return "loaded" if has_ms1_public_key() else "missing"


def service_metadata() -> dict[str, str]:
    return {
        "service": settings.SERVICE_NAME,
        "version": settings.SERVICE_VERSION,
    }
