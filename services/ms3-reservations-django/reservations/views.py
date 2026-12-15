"""HTTP layer for the MS3 business API (``/api/reservations[...]``).

Each view mirrors one Node route. Authentication/authorization runs before
body validation where the Express middleware chain did so (401/403 vs 400).
"""

from __future__ import annotations

from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Prefetch

from common.api import created, no_content, ok
from common.auth import require_customer, require_merchant_role
from common.drf import EnvelopeAPIView
from common.errors import ApiError
from common.pagination import StandardResultsSetPagination
from common.validation import raise_validation_error

from .models import CartItem, Reservation, ReservationStatus, ReservationStatusHistory
from .presenters import cart_item_to_dict, reservation_to_dict
from .serializers import (
    CreateReservationSerializer,
    PickupByCodeSerializer,
    RefuseReservationSerializer,
)
from .services import change_status, pickup, pickup_by_code, create_reservation
from .suspensions import is_shop_suspended


def _paginator():
    return StandardResultsSetPagination()


def _bad_request(message: str, details=None) -> ApiError:
    return ApiError(message, code="BAD_REQUEST", status=400, details=details)


def _forbidden(message: str) -> ApiError:
    return ApiError(message, code="FORBIDDEN", status=403)


def _not_found(message: str) -> ApiError:
    return ApiError(message, code="NOT_FOUND", status=404)


def _require_approved_merchant(claims, *, allow_suspended: bool = False) -> str:
    shop_id = claims.shop_id
    if not shop_id:
        raise _bad_request("Merchant has no shopId")

    approved = str(getattr(claims, "shop_status", "") or "").lower() == "approved"
    # MS1 also sends merchantStatus in some tokens; accept either spelling.
    if not approved:
        ms = str(getattr(claims, "merchant_status", "") or "").lower()
        approved = ms == "approved"

    if allow_suspended:
        suspended = is_shop_suspended(shop_id)
        if not approved and not suspended:
            raise _forbidden("Merchant is not approved")
        return shop_id

    if not approved:
        raise _forbidden("Merchant is not approved")
    if is_shop_suspended(shop_id):
        raise _forbidden("Merchant is suspended")
    return shop_id


class ReservationRootView(EnvelopeAPIView):
    """GET /api/reservations/ descriptor + POST creates (same path, Node parity).

    GET is public (descriptor); POST must run DRF authentication so the
    delegated creation handler sees the MS1 claims.
    """

    def initialize_request(self, request, *args, **kwargs):
        req = super().initialize_request(request, *args, **kwargs)
        if req.method == "GET":
            req.authenticators = ()
        return req

    def get(self, request):
        return ok({
            "status": "OK",
            "service": "ms3-reservations",
            "message": "Reservation router mounted",
        })

    def post(self, request):
        # Delegate to the creation flow (auth already resolved by DRF).
        return CreateReservationView().post(request)


class CreateReservationView(EnvelopeAPIView):
    """POST /api/reservations — customer creates a PENDING reservation."""

    def post(self, request):
        claims = require_customer(request)

        serializer = CreateReservationSerializer(data=request.data)
        if not serializer.is_valid():
            raise_validation_error(serializer.errors, message="Invalid reservation payload")
        data = serializer.validated_data

        if claims.email_verified is not True:
            raise _forbidden("Verified email required")
        if not claims.sub:
            raise _forbidden("Customer id required")

        shop_id = data["shopId"]
        if is_shop_suspended(shop_id):
            raise _forbidden("Shop is suspended")

        reservation = create_reservation(
            customer_id=claims.sub,
            customer_email=claims.email or "",
            customer_name=claims.full_name,
            shop_id=shop_id,
            offer_id=data["offerId"],
            quantity=data["quantity"],
            unit_price=str(data["unitPrice"]),
        )
        return created(reservation_to_dict(reservation))


class MyReservationsView(EnvelopeAPIView):
    """GET /api/reservations/mine — customer's reservations (+ history)."""

    def get(self, request):
        claims = require_customer(request)
        queryset = (
            Reservation.objects.filter(customer_id=claims.sub)
            .prefetch_related(
                Prefetch(
                    "status_history",
                    queryset=ReservationStatusHistory.objects.order_by("created_at"),
                )
            )
            .order_by("-created_at")
        )
        paginator = _paginator()
        page = paginator.paginate_queryset(queryset, request)
        return paginator.get_paginated_response(
            [reservation_to_dict(r, include_history=True) for r in page]
        )


def _parse_cart_items(raw) -> list[dict]:
    """Validate a whole-cart payload (PUT replacement semantics)."""
    if not isinstance(raw, list):
        raise _bad_request("items doit être un tableau")
    if len(raw) > 100:
        raise _bad_request("Panier trop volumineux (100 articles maximum)")
    parsed: dict[str, dict] = {}
    for entry in raw:
        if not isinstance(entry, dict):
            raise _bad_request("Chaque article du panier doit être un objet")
        offer_id = entry.get("offerId")
        shop_id = entry.get("shopId")
        if not isinstance(offer_id, str) or not offer_id.strip():
            raise _bad_request("offerId est requis pour chaque article")
        if not isinstance(shop_id, str) or not shop_id.strip():
            raise _bad_request("shopId est requis pour chaque article")
        quantity = entry.get("quantity", 1)
        if isinstance(quantity, bool) or not isinstance(quantity, int) or quantity < 1:
            raise _bad_request("quantity doit être un entier >= 1")
        quantity_available = entry.get("quantityAvailable", 0)
        if (
            isinstance(quantity_available, bool)
            or not isinstance(quantity_available, int)
            or quantity_available < 0
        ):
            raise _bad_request("quantityAvailable doit être un entier >= 0")
        if quantity_available > 0:
            quantity = min(quantity, quantity_available)
        quantity = min(quantity, 999)
        try:
            unit_price = Decimal(str(entry.get("unitPrice", 0)))
        except InvalidOperation as exc:
            raise _bad_request("unitPrice doit être un nombre") from exc
        if unit_price < 0:
            raise _bad_request("unitPrice ne peut pas être négatif")

        def _opt_str(key: str):
            value = entry.get(key)
            return value if isinstance(value, str) and value else None

        parsed[offer_id] = {
            "offer_id": offer_id,
            "shop_id": shop_id,
            "offer_title": entry.get("offerTitle") if isinstance(entry.get("offerTitle"), str) else "",
            "shop_name": _opt_str("shopName"),
            "shop_address": _opt_str("shopAddress"),
            "photo_url": _opt_str("photoUrl"),
            "unit_price": unit_price,
            "quantity_available": quantity_available,
            "quantity": quantity,
        }
    return list(parsed.values())


class MyCartView(EnvelopeAPIView):
    """GET/PUT/DELETE /api/reservations/cart — customer's server-side cart.

    The cart follows the account (MS1 user id), so every browser/device of
    the same customer sees the same cart. PUT replaces the whole cart (the
    frontend store is optimistic and debounces writes).
    """

    def get(self, request):
        claims = require_customer(request)
        items = CartItem.objects.filter(customer_id=claims.sub).order_by("created_at")
        return ok({"items": [cart_item_to_dict(item) for item in items]})

    def put(self, request):
        claims = require_customer(request)
        body = request.data if isinstance(request.data, dict) else {}
        parsed = _parse_cart_items(body.get("items"))
        with transaction.atomic():
            CartItem.objects.filter(customer_id=claims.sub).delete()
            CartItem.objects.bulk_create(
                [CartItem(customer_id=claims.sub, **fields) for fields in parsed]
            )
        items = CartItem.objects.filter(customer_id=claims.sub).order_by("created_at")
        return ok({"items": [cart_item_to_dict(item) for item in items]})

    def delete(self, request):
        claims = require_customer(request)
        CartItem.objects.filter(customer_id=claims.sub).delete()
        return ok({"items": []})


class ShopReservationsView(EnvelopeAPIView):
    """GET /api/reservations/shop — merchant's shop reservations."""

    def get(self, request):
        claims = require_merchant_role(request)
        shop_id = _require_approved_merchant(claims)
        queryset = Reservation.objects.filter(shop_id=shop_id).order_by("-created_at")
        paginator = _paginator()
        page = paginator.paginate_queryset(queryset, request)
        return paginator.get_paginated_response(
            [reservation_to_dict(r) for r in page]
        )


class ShopHistoryView(EnvelopeAPIView):
    """GET /api/reservations/shop/history — shop reservations with history."""

    def get(self, request):
        claims = require_merchant_role(request)
        shop_id = _require_approved_merchant(claims)
        queryset = (
            Reservation.objects.filter(shop_id=shop_id)
            .prefetch_related(
                Prefetch(
                    "status_history",
                    queryset=ReservationStatusHistory.objects.order_by("created_at"),
                )
            )
            .order_by("-created_at")
        )
        paginator = _paginator()
        page = paginator.paginate_queryset(queryset, request)
        return paginator.get_paginated_response(
            [reservation_to_dict(r, include_history=True) for r in page]
        )


class ReservationDetailView(EnvelopeAPIView):
    """GET /api/reservations/{id} — owner only, with history."""

    def get(self, request, reservation_id: str):
        claims = require_customer(request)
        reservation = Reservation.objects.filter(pk=reservation_id).first()
        if reservation is None:
            raise _not_found("Reservation not found")
        if reservation.customer_id != claims.sub:
            raise _forbidden("Access denied")
        return ok(reservation_to_dict(reservation, include_history=True))


class CancelReservationView(EnvelopeAPIView):
    """POST /api/reservations/{id}/cancel — customer cancellation."""

    def post(self, request, reservation_id: str):
        claims = require_customer(request)
        reservation = Reservation.objects.filter(pk=reservation_id).first()
        if reservation is None:
            raise _not_found("Reservation not found")
        if reservation.customer_id != claims.sub:
            raise _forbidden("Access denied")
        change_status(
            reservation_id=reservation.id,
            to_status=ReservationStatus.CANCELLED,
            actor_id=claims.sub,
            actor_role="CUSTOMER",
            reason="CUSTOMER_CANCELLED",
        )
        return no_content()


class AcceptReservationView(EnvelopeAPIView):
    """POST /api/reservations/{id}/accept — merchant acceptance."""

    def post(self, request, reservation_id: str):
        claims = require_merchant_role(request)
        shop_id = _require_approved_merchant(claims)
        reservation = Reservation.objects.filter(pk=reservation_id).first()
        if reservation is None:
            raise _not_found("Reservation not found")
        if reservation.shop_id != shop_id:
            raise _forbidden("Reservation does not belong to this shop")
        change_status(
            reservation_id=reservation.id,
            to_status=ReservationStatus.ACCEPTED,
            actor_id=shop_id,
            actor_role="MERCHANT",
        )
        return no_content()


class RefuseReservationView(EnvelopeAPIView):
    """POST /api/reservations/{id}/refuse — merchant refusal (optional reason)."""

    def post(self, request, reservation_id: str):
        claims = require_merchant_role(request)
        shop_id = _require_approved_merchant(claims)
        reservation = Reservation.objects.filter(pk=reservation_id).first()
        if reservation is None:
            raise _not_found("Reservation not found")
        if reservation.shop_id != shop_id:
            raise _forbidden("Reservation does not belong to this shop")

        reason = None
        if request.data:
            serializer = RefuseReservationSerializer(data=request.data)
            if not serializer.is_valid():
                raise_validation_error(serializer.errors, message="Invalid reservation payload")
            reason = serializer.validated_data.get("reason")

        change_status(
            reservation_id=reservation.id,
            to_status=ReservationStatus.REFUSED,
            actor_id=shop_id,
            actor_role="MERCHANT",
            reason=reason or "MERCHANT_REFUSED",
        )
        return no_content()


class PickupByIdView(EnvelopeAPIView):
    """POST /api/reservations/{id}/pickup — confirm pickup by id."""

    def post(self, request, reservation_id: str):
        claims = require_merchant_role(request)
        shop_id = _require_approved_merchant(claims, allow_suspended=True)
        reservation = Reservation.objects.filter(pk=reservation_id).first()
        if reservation is None:
            raise _not_found("Reservation not found")
        if reservation.shop_id != shop_id:
            raise _forbidden("Reservation does not belong to this shop")
        pickup(reservation.id, shop_id)
        return no_content()


class PickupByCodeView(EnvelopeAPIView):
    """POST /api/reservations/pickup — confirm pickup by typed/scanned code."""

    def post(self, request):
        claims = require_merchant_role(request)
        body = request.data or {}
        code = body.get("pickupCode") or body.get("code")
        if not code:
            raise _bad_request("pickupCode required")

        serializer = PickupByCodeSerializer(data=body)
        if not serializer.is_valid():
            raise_validation_error(serializer.errors, message="Invalid reservation payload")

        shop_id = _require_approved_merchant(claims, allow_suspended=True)
        pickup_by_code(code, shop_id)
        return no_content()
