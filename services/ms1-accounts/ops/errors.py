"""Erreurs métier et gestionnaire d'exceptions DRF au format FORSA."""
from __future__ import annotations

import logging
from typing import Any

from rest_framework import status
from rest_framework.response import Response

logger = logging.getLogger(__name__)


class ApiError(Exception):
    status_code = 400
    code = "BAD_REQUEST"
    default_message = "Requête invalide."

    def __init__(
        self,
        message: str | None = None,
        *,
        code: str | None = None,
        status_code: int | None = None,
        details: list[Any] | None = None,
        headers: dict[str, str] | None = None,
    ):
        self.message = message or self.default_message
        self.code = code or self.code
        self.status_code = status_code or self.status_code
        self.details = details or []
        self.headers = headers or {}
        super().__init__(self.message)


class BadRequestError(ApiError):
    status_code = 400
    code = "BAD_REQUEST"
    default_message = "Requête invalide."


class UnauthorizedError(ApiError):
    status_code = 401
    code = "UNAUTHORIZED"
    default_message = "Non authentifié. Token invalide ou absent."


class ForbiddenError(ApiError):
    status_code = 403
    code = "FORBIDDEN"
    default_message = "Accès interdit. Droits insuffisants."


class NotFoundError(ApiError):
    status_code = 404
    code = "NOT_FOUND"
    default_message = "Ressource introuvable."


class ConflictError(ApiError):
    status_code = 409
    code = "CONFLICT"
    default_message = "Conflit de ressource."


class RateLimitError(ApiError):
    status_code = 429
    code = "RATE_LIMITED"
    default_message = "Trop de requêtes, veuillez réessayer plus tard."


class BrokerUnavailableError(ApiError):
    status_code = 503
    code = "BROKER_UNAVAILABLE"
    default_message = "Le service de messagerie (broker) est indisponible."


def _first_message(detail: Any) -> str:
    if isinstance(detail, dict):
        for key, value in detail.items():
            msg = _first_message(value)
            if msg:
                return f"{key}: {msg}" if key not in {"detail", "non_field_errors"} else msg
        return "Requête invalide."
    if isinstance(detail, (list, tuple)):
        return "; ".join(str(_first_message(item)) for item in detail if item)
    return str(detail)


def drf_exception_handler(exc, context):
    from rest_framework.views import exception_handler as default_handler

    if isinstance(exc, ApiError):
        return Response(
            {"error": {"code": exc.code, "message": exc.message, "details": exc.details}},
            status=exc.status_code,
            headers=exc.headers,
        )

    response = default_handler(exc, context)
    if response is not None:
        code_by_status = {
            400: "BAD_REQUEST",
            401: "UNAUTHORIZED",
            403: "FORBIDDEN",
            404: "NOT_FOUND",
            405: "METHOD_NOT_ALLOWED",
            409: "CONFLICT",
            413: "FILE_TOO_LARGE",
            415: "UNSUPPORTED_MEDIA_TYPE",
            429: "RATE_LIMITED",
        }
        message = _first_message(response.data)
        return Response(
            {
                "error": {
                    "code": code_by_status.get(response.status_code, "ERROR"),
                    "message": message,
                    "details": [],
                }
            },
            status=response.status_code,
            headers=response.headers,
        )

    logger.exception("Erreur non gérée: %s", exc)
    return Response(
        {
            "error": {
                "code": "INTERNAL_SERVER_ERROR",
                "message": "Une erreur serveur inattendue est survenue.",
                "details": [],
            }
        },
        status=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )
