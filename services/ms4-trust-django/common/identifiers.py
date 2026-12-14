"""Shared identifier helpers."""

from __future__ import annotations

import uuid


def generate_uuid() -> str:
    """Return a new UUID v4 as a string.

    The original Prisma schema stores identifiers as ``TEXT`` and generates
    UUIDs in the application layer (``@default(uuid())``), not in PostgreSQL.
    This helper reproduces that behaviour exactly.
    """
    return str(uuid.uuid4())
