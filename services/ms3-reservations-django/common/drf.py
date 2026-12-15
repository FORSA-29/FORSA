"""Shared DRF base view."""

from __future__ import annotations

import logging

from django.http import Http404
from rest_framework.exceptions import APIException
from rest_framework.views import APIView

from common.errors import ApiError, error_response

logger = logging.getLogger(__name__)


class EnvelopeAPIView(APIView):
    """APIView that renders unexpected crashes like the Express controllers.

    The Node controllers wrapped their bodies in ``try/catch`` and answered
    ``500 {"error": {"code": "INTERNAL_ERROR", "message": "Internal server
    error"}}``.  DRF would otherwise use the process-wide handler message.
    Expected API exceptions (validation, permission, 404, ...) still go through
    ``common.errors.api_exception_handler``.
    """

    def handle_exception(self, exc):
        if isinstance(exc, (APIException, ApiError, Http404)):
            return super().handle_exception(exc)

        logger.exception("Unhandled exception in %s", self.__class__.__name__)
        return error_response(
            "INTERNAL_ERROR",
            "Internal server error",
            500,
        )
