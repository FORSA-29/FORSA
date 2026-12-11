"""X-Request-Id propagation (Team Plan §6: one request id across services).

Reads ``X-Request-Id`` from the incoming request (or generates a UUID),
stores it in a context variable so outbound MS2 calls can propagate it,
echoes it on the response, and logs one line per request.
"""

from __future__ import annotations

import contextvars
import logging
import uuid

logger = logging.getLogger("forsa.request")

_request_id_var: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "forsa_request_id", default=None
)


def get_current_request_id() -> str | None:
    return _request_id_var.get()


class RequestIdMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request_id = request.headers.get("X-Request-Id") or str(uuid.uuid4())
        token = _request_id_var.set(request_id)
        request.request_id = request_id
        try:
            response = self.get_response(request)
            response["X-Request-Id"] = request_id
            logger.info(
                "%s %s -> %s (request_id=%s)",
                request.method,
                request.get_full_path(),
                response.status_code,
                request_id,
            )
            return response
        finally:
            _request_id_var.reset(token)
