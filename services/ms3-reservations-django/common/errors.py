"""
Error handling — single source of truth for the error envelope.

Contract preserved from the Express service:

    HTTP 400 -> {"error": {"code": "BAD_REQUEST",       "message": ...}}
    HTTP 401 -> {"error": {"code": "UNAUTHORIZED",      "message": ...}}
    HTTP 403 -> {"error": {"code": "FORBIDDEN",         "message": ...}}
    HTTP 404 -> {"error": {"code": "NOT_FOUND",         "message": ...}}
    HTTP 409 -> {"error": {"code": "CONFLICT",          "message": ...}}
    HTTP 429 -> {"error": {"code": "TOO_MANY_REQUESTS", "message": ...}}
    HTTP 500 -> {"error": {"code": "INTERNAL_ERROR",    "message": ...}}

``details`` is only present when a view supplies structured information.
"""

from __future__ import annotations

import logging
from typing import Any

from django.http import Http404, JsonResponse
from rest_framework import status
from rest_framework.exceptions import (
    AuthenticationFailed,
    MethodNotAllowed,
    NotAuthenticated,
    NotFound,
    ParseError,
    PermissionDenied,
    Throttled,
    UnsupportedMediaType,
    ValidationError,
)
from rest_framework.response import Response

logger = logging.getLogger(__name__)


class ApiError(Exception):
    """Business error raised by views/services and rendered by the handler.

    Usage (later phases)::

        raise ApiError("Offer not found.", code="NOT_FOUND", status=404)
    """

    def __init__(
        self,
        message: str,
        *,
        code: str = "INTERNAL_ERROR",
        status: int = status.HTTP_500_INTERNAL_SERVER_ERROR,
        details: Any | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.status = status
        self.details = details
        self.headers = headers


def error_body(code: str, message: str, details: Any | None = None) -> dict:
    """Build the ``{"error": {...}}`` dict (details omitted when None)."""
    error: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        error["details"] = details
    return {"error": error}


def error_response(
    code: str,
    message: str,
    http_status: int,
    details: Any | None = None,
    headers: dict[str, str] | None = None,
) -> Response:
    return Response(
        error_body(code, message, details),
        status=http_status,
        headers=headers,
    )


def api_exception_handler(exc: Exception, context: dict) -> Response:
    """DRF ``EXCEPTION_HANDLER`` — converts every exception to our envelope."""

    # 1. Business errors raised explicitly by our code.
    if isinstance(exc, ApiError):
        return error_response(
            exc.code, exc.message, exc.status, exc.details, headers=exc.headers
        )

    # 2. Django 404 (get_object_or_404, etc.).
    if isinstance(exc, Http404):
        return error_response("NOT_FOUND", "Resource not found", status.HTTP_404_NOT_FOUND)

    # 3. DRF validation / protocol errors.
    if isinstance(exc, ValidationError):
        details = exc.detail
        message = details if isinstance(details, str) else "Validation failed."
        return error_response(
            "BAD_REQUEST", str(message), status.HTTP_400_BAD_REQUEST, details
        )

    if isinstance(exc, ParseError):
        return error_response(
            "BAD_REQUEST", "Malformed request body.", status.HTTP_400_BAD_REQUEST
        )

    if isinstance(exc, UnsupportedMediaType):
        # Express only parsed JSON/form bodies; anything else reached the
        # controller as an empty body and failed validation with a 400.
        return error_response(
            "BAD_REQUEST", "Unsupported media type.", status.HTTP_400_BAD_REQUEST
        )

    if isinstance(exc, NotAuthenticated):
        return error_response(
            "UNAUTHORIZED", "Authentication required", status.HTTP_401_UNAUTHORIZED
        )

    if isinstance(exc, AuthenticationFailed):
        return error_response(
            "UNAUTHORIZED", "Invalid token", status.HTTP_401_UNAUTHORIZED
        )

    if isinstance(exc, PermissionDenied):
        return error_response("FORBIDDEN", "Access denied", status.HTTP_403_FORBIDDEN)

    if isinstance(exc, NotFound):
        return error_response("NOT_FOUND", "Resource not found", status.HTTP_404_NOT_FOUND)

    if isinstance(exc, MethodNotAllowed):
        # Express had no per-method fallback: an unmatched method fell through
        # to the global 404 handler. Preserve that exact behaviour.
        return error_response("NOT_FOUND", "Route not found.", status.HTTP_404_NOT_FOUND)

    if isinstance(exc, Throttled):
        return error_response(
            "TOO_MANY_REQUESTS",
            "Too many requests",
            status.HTTP_429_TOO_MANY_REQUESTS,
            {"retryAfter": exc.wait} if exc.wait else None,
        )

    # 4. Anything else is an unexpected server error.
    logger.exception("Unhandled exception in API view", exc_info=exc)
    return error_response(
        "INTERNAL_ERROR",
        "An unexpected error occurred.",
        status.HTTP_500_INTERNAL_SERVER_ERROR,
    )


# ---------------------------------------------------------------------------
# Django-level handlers (URL not matched / crash outside DRF)
# ---------------------------------------------------------------------------
def handler404(request, exception=None) -> JsonResponse:
    """Unmatched route — same body as Express' global 404 middleware."""
    return JsonResponse(error_body("NOT_FOUND", "Route not found."), status=404)


def handler500(request) -> JsonResponse:
    """Uncaught exception outside a DRF view."""
    logger.error("Unhandled server error on %s", getattr(request, "path", "unknown"))
    return JsonResponse(
        error_body("INTERNAL_ERROR", "An unexpected error occurred."), status=500
    )
