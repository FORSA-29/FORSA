"""
Response envelope helpers.

The existing API always wraps successful payloads:

    {"data": <payload>}                          (all success responses)
    {"data": [...], "pagination": {...}}         (paginated collections)
    {"error": {"code", "message", "details"?}}   (all errors — see errors.py)

Keeping these helpers in one place guarantees the contract stays identical
when views are added in later phases.
"""

from __future__ import annotations

from typing import Any

from rest_framework.response import Response


def ok(data: Any, status: int = 200) -> Response:
    """200 (or custom status) with the standard ``{"data": ...}`` envelope."""
    return Response({"data": data}, status=status)


def created(data: Any) -> Response:
    """201 Created, exactly as POST /api/offers and photo uploads return."""
    return Response({"data": data}, status=201)


def no_content() -> Response:
    """204 No Content with an empty body (DELETE /api/offers/{id})."""
    return Response(status=204)


def paginated(data: list, pagination: dict) -> Response:
    """Collection response: ``{"data": [...], "pagination": {...}}``.

    Normally produced by ``common.pagination.StandardResultsSetPagination``;
    exposed here so non-ORM listings can reuse the same shape.
    """
    return Response({"data": data, "pagination": pagination})
