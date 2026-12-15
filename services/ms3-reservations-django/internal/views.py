"""Internal recovery endpoints (``/internal/**``).

Protected by ``X-Internal-Api-Key`` and **never** advertised through Traefik
(Consul tags only expose ``/api/reservations``). Translation of Node
``internal.routes.ts``: stable ``(completedAt, reservationId)`` cursor
pagination for the picked-up feed (``since`` kept deprecated) + republish.
"""

from __future__ import annotations

import base64
from datetime import datetime

from django.db.models import Q
from django.utils import timezone

from common.api import ok
from common.auth import require_internal_key
from common.drf import EnvelopeAPIView
from common.errors import ApiError
from common.values import iso_z

from reservations.models import Reservation, ReservationStatus
from reservations.services import republish_picked_up

DEFAULT_LIMIT = 50
MAX_LIMIT = 100
SEPARATOR = "|"


def _parse_limit(raw) -> int:
    try:
        value = int(str(raw)) if raw is not None else DEFAULT_LIMIT
    except (TypeError, ValueError):
        return DEFAULT_LIMIT
    if value <= 0:
        return DEFAULT_LIMIT
    return min(value, MAX_LIMIT)


def _encode_cursor(completed_at, reservation_id: str) -> str:
    text = f"{iso_z(completed_at)}{SEPARATOR}{reservation_id}"
    return base64.urlsafe_b64encode(text.encode("utf-8")).decode("ascii").rstrip("=")


def _decode_cursor(raw: str):
    try:
        padded = raw + "=" * (-len(raw) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
    except Exception:  # noqa: BLE001
        return None
    idx = decoded.find(SEPARATOR)
    if idx < 0:
        return None
    try:
        completed_at = datetime.fromisoformat(decoded[:idx].replace("Z", "+00:00"))
    except ValueError:
        return None
    reservation_id = decoded[idx + 1:]
    if not reservation_id:
        return None
    if timezone.is_naive(completed_at):
        completed_at = timezone.make_aware(completed_at, timezone.utc)
    return completed_at, reservation_id


def _parse_iso(raw: str):
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone.utc)
    return parsed


class PickedUpFeedView(EnvelopeAPIView):
    """GET /internal/reservations/picked-up?limit=&cursor=|since="""

    authentication_classes = ()

    def get(self, request):
        require_internal_key(request)
        params = request.query_params
        limit = _parse_limit(params.get("limit"))

        cursor_raw = params.get("cursor")
        cursor = _decode_cursor(cursor_raw) if cursor_raw else None
        if cursor_raw and cursor is None:
            raise ApiError(
                "cursor is malformed", code="INVALID_CURSOR", status=400, details=[]
            )

        since_raw = params.get("since")
        since = _parse_iso(since_raw) if since_raw else None
        if since_raw and since is None:
            raise ApiError(
                "since must be an ISO 8601 date", code="INVALID_SINCE", status=400, details=[]
            )

        queryset = Reservation.objects.filter(status=ReservationStatus.PICKED_UP)
        if cursor is not None:
            completed_at, reservation_id = cursor
            queryset = queryset.filter(
                Q(picked_up_at__gt=completed_at)
                | Q(picked_up_at=completed_at, id__gt=reservation_id)
            )
        elif since is not None:
            queryset = queryset.filter(picked_up_at__gt=since)

        rows = list(queryset.order_by("picked_up_at", "id")[: limit + 1])
        has_more = len(rows) > limit
        page = rows[:limit] if has_more else rows

        data = [
            {
                "reservationId": row.id,
                "customerId": row.customer_id,
                "customerEmail": row.customer_email,
                "customerName": row.customer_name,
                "shopId": row.shop_id,
                "offerId": row.offer_id,
                "quantity": row.quantity,
                "completedAt": iso_z(row.picked_up_at or row.updated_at),
            }
            for row in page
        ]
        next_cursor = None
        if page:
            last = page[-1]
            next_cursor = _encode_cursor(last.picked_up_at or last.updated_at, last.id)

        # Node shape is the payload itself: { data: [...], pagination: {...} }
        # (no extra envelope), so return it unwrapped.
        from rest_framework.response import Response

        return Response({
            "data": data,
            "pagination": {"limit": limit, "nextCursor": next_cursor, "hasMore": has_more},
        })


class RepublishPickedUpView(EnvelopeAPIView):
    """POST /internal/reservations/{id}/republish — same deterministic eventId."""

    authentication_classes = ()

    def post(self, request, reservation_id: str):
        require_internal_key(request)
        return ok(republish_picked_up(reservation_id))
