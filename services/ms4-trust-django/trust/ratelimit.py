"""Anti-spam rate limiting — Node ``rateLimit.middleware.ts`` parity.

express-rate-limit defaults: window 15 minutes keyed by client IP
(20 reviews / 10 reports). Responses keep the Node envelope:
``429 {"error": {"code": "RATE_LIMIT_EXCEEDED", "message": ...}}``.
Skipped under tests (``manage.py test``) like the Node limiter.
"""

from __future__ import annotations

import functools
import sys

from django.conf import settings
from django.core.cache import cache

from common.errors import ApiError


def _client_ip(request) -> str:
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR", "unknown")


def rate_limit(max_requests: int, message: str, *, bucket: str):
    def decorator(view):
        @functools.wraps(view)
        def wrapper(request, *args, **kwargs):
            if "test" in sys.argv:
                return view(request, *args, **kwargs)
            window = int(getattr(settings, "RATE_LIMIT_WINDOW_SECONDS", 15 * 60))
            key = f"ms4-rl:{bucket}:{_client_ip(request)}"
            try:
                count = cache.incr(key)
            except ValueError:
                cache.set(key, 1, timeout=window)
                count = 1
            if count > max_requests:
                raise ApiError(message, code="RATE_LIMIT_EXCEEDED", status=429)
            return view(request, *args, **kwargs)

        return wrapper

    return decorator
