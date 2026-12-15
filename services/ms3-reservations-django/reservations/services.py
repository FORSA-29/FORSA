"""
Reservation business logic (service layer) — Django translation of Node
``reservation.service.ts``.

Invariants preserved exactly:
  * concurrency-safe transitions via conditional ``update()`` on the current
    status inside ``transaction.atomic()`` (first-writer-wins; later events
    never rewrite status/reason and never release twice);
  * no-show counter increments **only** for ACCEPTED -> EXPIRED with
    ``CUSTOMER_NO_SHOW`` (threshold ``NO_SHOW_LIMIT``, default 3, 7-day block);
  * stock release (MS2) retried 3x on terminal states;
  * pickup-code uniqueness enforced by the DB, QR generated before persist;
  * server price (MS2 ``discountedPrice``) wins; pickup window from MS2
    ``expiresAt`` with a documented configurable fallback — never blocks.
"""

from __future__ import annotations

import logging
import secrets
import time
import uuid
from datetime import timedelta
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from common.errors import ApiError

from .events import publish_reservation_event
from .models import (
    CustomerNoShow,
    Reservation,
    ReservationStatus,
    ReservationStatusHistory,
)
from .ms2_client import fetch_offer_best_effort, release_stock, reserve_stock
from .suspensions import get_suspension, is_shop_suspended

logger = logging.getLogger(__name__)

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    ReservationStatus.PENDING: {
        ReservationStatus.ACCEPTED,
        ReservationStatus.REFUSED,
        ReservationStatus.CANCELLED,
        ReservationStatus.EXPIRED,
    },
    ReservationStatus.ACCEPTED: {
        ReservationStatus.PICKED_UP,
        ReservationStatus.CANCELLED,
        ReservationStatus.EXPIRED,
    },
}

TERMINAL_RELEASE = {
    ReservationStatus.REFUSED,
    ReservationStatus.CANCELLED,
    ReservationStatus.EXPIRED,
}

REASONS = {
    "CUSTOMER_CANCELLED",
    "MERCHANT_REFUSED",
    "CUSTOMER_NO_SHOW",
    "DEADLINE_PASSED",
    "MERCHANT_SUSPENDED",
    "OFFER_WITHDRAWN",
    "OFFER_EXPIRED",
}


def _bad_request(message: str) -> ApiError:
    return ApiError(message, code="BAD_REQUEST", status=400)


def _forbidden(message: str) -> ApiError:
    return ApiError(message, code="FORBIDDEN", status=403)


def _not_found(message: str) -> ApiError:
    return ApiError(message, code="NOT_FOUND", status=404)


def generate_pickup_code() -> str:
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
    return "FRS-" + "".join(secrets.choice(alphabet) for _ in range(6))


def _parse_dt(value):
    from datetime import datetime

    if value is None:
        return None
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    else:
        return None
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone.utc)
    return parsed


def _can_create(customer_id: str) -> None:
    record = CustomerNoShow.objects.filter(customer_id=customer_id).first()
    limit = int(getattr(settings, "NO_SHOW_LIMIT", 3))
    if (
        record
        and record.total_no_shows >= limit
        and record.blocked_until
        and record.blocked_until > timezone.now()
    ):
        raise _forbidden("Customer is suspended from creating reservations")


def _release_with_retries(offer_id: str, reservation_id: str, quantity: int) -> None:
    last_error: Exception | None = None
    for attempt in range(3):
        try:
            release_stock(offer_id, reservation_id, quantity)
            return
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            if attempt < 2:
                time.sleep(0.1 * (attempt + 1))
    assert last_error is not None
    raise last_error


def create_reservation(*, customer_id, customer_email, customer_name,
                       shop_id, offer_id, quantity, unit_price) -> Reservation:
    if not isinstance(quantity, int) or isinstance(quantity, bool) or quantity <= 0:
        raise _bad_request("Quantity must be a positive number")
    try:
        price_num = Decimal(str(unit_price))
    except (InvalidOperation, ValueError):
        raise _bad_request("unitPrice must be a non-negative decimal string")
    if price_num < 0:
        raise _bad_request("unitPrice must be a non-negative decimal string")

    _can_create(customer_id)

    # Best-effort MS2 lookup: authoritative window + price when available.
    offer_data = fetch_offer_best_effort(offer_id) or {}
    window = timedelta(minutes=int(getattr(settings, "DEFAULT_PICKUP_WINDOW_MINUTES", 120)))
    now = timezone.now()
    pickup_start = now
    pickup_end = now + window

    start_raw = _parse_dt(offer_data.get("pickupStart"))
    end_raw = _parse_dt(offer_data.get("pickupEnd") or offer_data.get("expiresAt"))
    if start_raw is not None:
        pickup_start = start_raw
    if end_raw is not None:
        pickup_end = end_raw
    if pickup_end <= pickup_start:
        pickup_end = pickup_start + window

    server_price_raw = (
        offer_data.get("discountedPrice")
        if offer_data.get("discountedPrice") is not None
        else offer_data.get("discounted_price")
        if offer_data.get("discounted_price") is not None
        else offer_data.get("price")
    )
    effective_price = price_num
    if server_price_raw is not None:
        try:
            effective_price = Decimal(str(server_price_raw))
        except (InvalidOperation, ValueError):
            logger.warning("MS2 price not numeric for offer %s — using client price.", offer_id)
    else:
        logger.warning("Price not verifiable for offer %s — using client-supplied unitPrice.", offer_id)

    reservation_id = str(uuid.uuid4())
    reserve_stock(offer_id, reservation_id, quantity)

    pickup_code = None
    for _ in range(5):
        candidate = generate_pickup_code()
        if not Reservation.objects.filter(pickup_code=candidate).exists():
            pickup_code = candidate
            break
    if not pickup_code:
        try:
            release_stock(offer_id, reservation_id, quantity)
        except Exception:  # noqa: BLE001
            pass
        raise ApiError("Unable to generate unique pickup code", code="INTERNAL_ERROR", status=500)

    qr_code_data = _make_qr_data_url(pickup_code, offer_id, reservation_id, quantity)

    total_price = (effective_price * quantity).quantize(Decimal("0.01"))
    current_code = pickup_code
    for attempt in range(3):
        try:
            with transaction.atomic():
                reservation = Reservation.objects.create(
                    id=reservation_id,
                    customer_id=customer_id,
                    customer_email=customer_email,
                    customer_name=customer_name or None,
                    shop_id=shop_id,
                    offer_id=offer_id,
                    quantity=quantity,
                    total_price=total_price,
                    status=ReservationStatus.PENDING,
                    pickup_code=current_code,
                    qr_code_data=qr_code_data,
                    pickup_start=pickup_start,
                    pickup_end=pickup_end,
                )
                ReservationStatusHistory.objects.create(
                    reservation=reservation,
                    from_status=None,
                    to_status=ReservationStatus.PENDING,
                    actor_role="CUSTOMER",
                )
        except IntegrityError:
            # pickup_code collision — regenerate and retry (stock stays reserved).
            current_code = generate_pickup_code()
            if attempt == 2:
                _release_with_retries(offer_id, reservation_id, quantity)
                raise ApiError(
                    "Failed to create reservation after retries",
                    code="INTERNAL_ERROR", status=500,
                )
            continue

        try:
            publish_reservation_event(
                "reservation.created",
                {
                    "reservationId": reservation_id,
                    "customerId": customer_id,
                    "customerEmail": customer_email,
                    "customerName": customer_name or None,
                    "shopId": shop_id,
                    "offerId": offer_id,
                    "quantity": quantity,
                    "totalPrice": format(total_price, "f"),
                    "pickupCode": current_code,
                    "code": current_code,
                    "pickupStart": _iso(pickup_start),
                    "pickupEnd": _iso(pickup_end),
                },
            )
        except Exception:  # noqa: BLE001 - best-effort, like Node
            pass
        return reservation

    _release_with_retries(offer_id, reservation_id, quantity)
    raise ApiError("Failed to create reservation after retries", code="INTERNAL_ERROR", status=500)


def _make_qr_data_url(pickup_code: str, offer_id: str, reservation_id: str, quantity: int) -> str:
    try:
        import io

        import qrcode

        buffer = io.BytesIO()
        qrcode.make(pickup_code).save(buffer, format="PNG")
        import base64

        return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")
    except Exception:  # noqa: BLE001
        try:
            release_stock(offer_id, reservation_id, quantity)
        except Exception:  # noqa: BLE001
            pass
        raise ApiError("QR code generation failed", code="INTERNAL_ERROR", status=500)


def _iso(value) -> str:
    from common.values import iso_z

    return iso_z(value) or ""


def change_status(*, reservation_id: str, to_status: str, actor_id: str,
                  actor_role: str, reason: str | None = None) -> bool:
    reservation = Reservation.objects.filter(pk=reservation_id).first()
    if reservation is None:
        raise _bad_request("Reservation not found")

    current = reservation.status
    allowed = ALLOWED_TRANSITIONS.get(current, set())
    if to_status not in allowed:
        raise _forbidden(f"Transition from {current} to {to_status} not allowed")

    now = timezone.now()
    updates: dict = {"status": to_status}
    if to_status == ReservationStatus.ACCEPTED:
        updates["accepted_at"] = now
    elif to_status == ReservationStatus.REFUSED:
        updates["refused_at"] = now
    elif to_status == ReservationStatus.CANCELLED:
        updates["cancelled_at"] = now
    elif to_status == ReservationStatus.PICKED_UP:
        updates["picked_up_at"] = now
    elif to_status == ReservationStatus.EXPIRED:
        updates["expired_at"] = now

    if reason:
        if to_status == ReservationStatus.REFUSED:
            updates["refusal_reason"] = reason
        elif to_status == ReservationStatus.CANCELLED:
            updates["cancel_reason"] = reason
        elif to_status == ReservationStatus.EXPIRED:
            updates["expiry_reason"] = reason

    with transaction.atomic():
        updated = Reservation.objects.filter(pk=reservation_id, status=current).update(**updates)
        if updated != 1:
            raise _bad_request("Reservation status changed concurrently")

        ReservationStatusHistory.objects.create(
            reservation_id=reservation_id,
            from_status=current,
            to_status=to_status,
            reason=reason,
            actor_id=actor_id,
            actor_role=actor_role,
        )

        if (
            to_status == ReservationStatus.EXPIRED
            and current == ReservationStatus.ACCEPTED
            and reason == "CUSTOMER_NO_SHOW"
        ):
            _increment_no_show(reservation.customer_id)

    event_payload: dict = {
        "reservationId": reservation_id,
        "customerId": reservation.customer_id,
        "customerEmail": reservation.customer_email,
        "customerName": reservation.customer_name,
        "shopId": reservation.shop_id,
        "offerId": reservation.offer_id,
        "quantity": reservation.quantity,
    }
    if to_status == ReservationStatus.PICKED_UP:
        event_payload["completedAt"] = _iso(now)
        event_payload["code"] = reservation.pickup_code
    if reason:
        event_payload["reason"] = reason

    try:
        publish_reservation_event(f"reservation.{str(to_status).lower()}", event_payload)
    except Exception:  # noqa: BLE001 - best-effort after commit, like Node
        pass

    if to_status in TERMINAL_RELEASE:
        _release_with_retries(reservation.offer_id, reservation.id, reservation.quantity)

    return True


def _increment_no_show(customer_id: str) -> None:
    from django.db.models import F

    limit = int(getattr(settings, "NO_SHOW_LIMIT", 3))
    now = timezone.now()
    updated = CustomerNoShow.objects.filter(customer_id=customer_id).update(
        total_no_shows=F("total_no_shows") + 1,
        last_no_show_at=now,
    )
    if updated == 0:
        CustomerNoShow.objects.create(
            customer_id=customer_id, total_no_shows=1, last_no_show_at=now
        )
        return
    record = CustomerNoShow.objects.filter(customer_id=customer_id).first()
    if record and record.total_no_shows >= limit:
        CustomerNoShow.objects.filter(customer_id=customer_id).update(
            blocked_until=now + timedelta(days=7)
        )


def expire_overdue_reservations() -> int:
    now = timezone.now()
    overdue = list(
        Reservation.objects.filter(
            status__in=[ReservationStatus.PENDING, ReservationStatus.ACCEPTED],
            pickup_end__lt=now,
        )
    )
    expired = 0
    for reservation in overdue:
        try:
            reason = "DEADLINE_PASSED"
            if reservation.status == ReservationStatus.ACCEPTED:
                reason = (
                    "MERCHANT_SUSPENDED"
                    if is_shop_suspended(reservation.shop_id)
                    else "CUSTOMER_NO_SHOW"
                )
            change_status(
                reservation_id=reservation.id,
                to_status=ReservationStatus.EXPIRED,
                actor_id="ms3-reservations",
                actor_role="SYSTEM",
                reason=reason,
            )
            expired += 1
        except Exception as exc:  # noqa: BLE001
            logger.error("Failed to expire reservation %s: %s", reservation.id, exc)
    return expired


def cancel_reservations(*, where: dict, reason: str, statuses: list[str]) -> int:
    queryset = Reservation.objects.filter(status__in=statuses, **where)
    cancelled = 0
    for reservation in list(queryset):
        try:
            change_status(
                reservation_id=reservation.id,
                to_status=ReservationStatus.CANCELLED,
                actor_id="ms3-reservations",
                actor_role="SYSTEM",
                reason=reason,
            )
            cancelled += 1
        except Exception as exc:  # noqa: BLE001
            logger.error("Failed to cancel reservation %s (%s): %s", reservation.id, reason, exc)
    return cancelled


def cancel_shop_reservations(shop_id: str, reason: str, statuses=None) -> int:
    return cancel_reservations(
        where={"shop_id": shop_id},
        reason=reason,
        statuses=statuses or [ReservationStatus.PENDING],
    )


def cancel_offer_reservations(offer_id: str, reason: str, statuses=None) -> int:
    return cancel_reservations(
        where={"offer_id": offer_id},
        reason=reason,
        statuses=statuses or [ReservationStatus.PENDING],
    )


def republish_picked_up(reservation_id: str) -> dict:
    reservation = Reservation.objects.filter(pk=reservation_id).first()
    if reservation is None:
        raise _not_found("Reservation not found")
    if reservation.status != ReservationStatus.PICKED_UP or not reservation.picked_up_at:
        raise _bad_request("Reservation is not PICKED_UP")
    envelope = publish_reservation_event(
        "reservation.picked_up",
        {
            "reservationId": reservation.id,
            "customerId": reservation.customer_id,
            "customerEmail": reservation.customer_email,
            "customerName": reservation.customer_name,
            "shopId": reservation.shop_id,
            "offerId": reservation.offer_id,
            "quantity": reservation.quantity,
            "code": reservation.pickup_code,
            "completedAt": _iso(reservation.picked_up_at),
        },
    )
    return {
        "eventId": envelope["eventId"],
        "type": envelope["type"],
        "occurredAt": envelope["occurredAt"],
        "published": True,
    }


def pickup(reservation_id: str, merchant_shop_id: str) -> bool:
    reservation = Reservation.objects.filter(pk=reservation_id).first()
    if reservation is None:
        raise _bad_request("Reservation not found")
    if reservation.shop_id != merchant_shop_id:
        raise _forbidden("Reservation does not belong to this shop")
    if reservation.status != ReservationStatus.ACCEPTED:
        raise _forbidden("Only ACCEPTED reservations can be picked up")
    if not reservation.pickup_start or not reservation.pickup_end:
        raise _bad_request("Pickup window not defined – integration blocker")

    now = timezone.now()
    if now < reservation.pickup_start:
        raise _forbidden("Pickup not yet allowed")
    if now > reservation.pickup_end:
        raise _forbidden("Pickup window has passed")

    suspension = get_suspension(merchant_shop_id)
    currently_suspended = bool(
        suspension
        and not suspension.reactivated_at
        and suspension.suspended_at <= now
    )
    if currently_suspended:
        if not reservation.accepted_at or reservation.accepted_at >= suspension.suspended_at:
            raise _forbidden(
                "Pickup not allowed: reservation was not accepted before the merchant suspension"
            )

    change_status(
        reservation_id=reservation.id,
        to_status=ReservationStatus.PICKED_UP,
        actor_id=merchant_shop_id,
        actor_role="MERCHANT",
    )
    return True


def pickup_by_code(pickup_code: str, merchant_shop_id: str) -> bool:
    if not pickup_code or not isinstance(pickup_code, str):
        raise _bad_request("Pickup code is required")
    reservation = Reservation.objects.filter(pickup_code=pickup_code).first()
    if reservation is None:
        raise _bad_request("Invalid pickup code")
    if reservation.shop_id != merchant_shop_id:
        raise _forbidden("Reservation does not belong to this shop")
    return pickup(reservation.id, merchant_shop_id)
