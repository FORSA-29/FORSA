"""MS2 internal client (reserve / release / fetch offer).

Direct translation of ``services/ms3-reservations/src/services/ms2.service.ts``:
every call carries ``X-Internal-Api-Key`` (shared secret, constant-time checked
on the Django MS2 side) and unwraps ``{ data: {...} }`` envelopes.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from typing import Any

from django.conf import settings

from common.errors import ApiError
from common.middleware import get_current_request_id

logger = logging.getLogger(__name__)


def _ms2_url(path: str) -> str:
    base = (getattr(settings, "MS2_URL", "http://localhost:3002") or "http://localhost:3002").rstrip("/")
    return f"{base}{path}"


def _request(method: str, path: str, payload: dict | None = None) -> Any:
    url = _ms2_url(path)
    timeout = float(getattr(settings, "MS2_TIMEOUT_SECONDS", 5))
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "Content-Type": "application/json",
        "X-Internal-Api-Key": getattr(settings, "INTERNAL_API_KEY", "") or "",
    }
    # Propagate the incoming X-Request-Id to MS2 (Team Plan §6 logging).
    current_request_id = get_current_request_id()
    if current_request_id:
        headers["X-Request-Id"] = current_request_id
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers=headers,
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", 200)
            raw = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        # Surface MS2's message when available (409 insufficient stock, etc.).
        body = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
        message = body
        try:
            parsed = json.loads(body)
            message = (
                parsed.get("error", {}).get("message")
                or parsed.get("message")
                or body
            )
        except (ValueError, AttributeError):
            pass
        raise ApiError(
            f"MS2 error: {message or exc.reason}",
            code="BAD_REQUEST",
            status=400,
        ) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise ApiError(
            f"MS2 unavailable: {exc}",
            code="BAD_REQUEST",
            status=400,
        ) from exc

    if status != 200:
        raise ApiError("MS2 request failed", code="BAD_REQUEST", status=400)
    try:
        parsed = json.loads(raw) if raw else {}
    except ValueError:
        return {}
    # MS2 envelopes: { "data": {...} } — unwrap one level like Node did.
    if isinstance(parsed, dict) and "data" in parsed:
        return parsed["data"]
    return parsed


def reserve_stock(offer_id: str, reservation_id: str, quantity: int) -> Any:
    return _request(
        "POST",
        f"/internal/offers/{offer_id}/reserve",
        {"reservationId": reservation_id, "quantity": quantity},
    )


def release_stock(offer_id: str, reservation_id: str, quantity: int) -> Any:
    return _request(
        "POST",
        f"/internal/offers/{offer_id}/release",
        {"reservationId": reservation_id, "quantity": quantity},
    )


def fetch_offer(offer_id: str) -> Any:
    """Best-effort offer snapshot; raises ApiError on 404/unavailable."""
    return _request("GET", f"/internal/offers/{offer_id}")


def fetch_offer_best_effort(offer_id: str) -> dict | None:
    """Return the offer dict, or None (logged) so creation is never blocked."""
    try:
        data = fetch_offer(offer_id)
        return data if isinstance(data, dict) else None
    except ApiError:
        logger.warning(
            "MS2 offer lookup unavailable for %s — falling back to configured pickup window.",
            offer_id,
        )
        return None
