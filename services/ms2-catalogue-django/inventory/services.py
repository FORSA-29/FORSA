"""Transactional business logic for internal stock operations (Phase 3.4).

Direct Django ORM translation of ``src/controllers/stockController.ts``.
Preserves PostgreSQL row-level locking, the unique idempotency constraint on
``(reservation_id, movement_type)``, exact sequence guards, status
transitions, and rollback safety.
"""

from __future__ import annotations

from django.db import IntegrityError, transaction
from django.db.models import F, Q, Sum
from django.utils import timezone

from catalogue.models import Offer, OfferStatus
from common.errors import ApiError
from common.events import build_event, publish_event
from shops.models import ShopSnapshot, ShopStatus

from .models import MovementType, StockMovement


def reserved_quantity_for_offer(offer_id: str) -> int:
    """Return the number of units still held by open MS3 reservations.

    A reservation contributes ``RESERVE - RELEASE - PICKUP``: released stock is
    back on sale and picked-up stock has left the shop, so neither is still
    "reserved".  The result is clamped at zero; inconsistencies in historical
    data must not make the internal endpoint return a negative quantity.
    """
    totals = StockMovement.objects.filter(offer_id=offer_id).aggregate(
        reserved=Sum("quantity", filter=Q(movement_type=MovementType.RESERVE)),
        released=Sum("quantity", filter=Q(movement_type=MovementType.RELEASE)),
        picked_up=Sum("quantity", filter=Q(movement_type=MovementType.PICKUP)),
    )
    return max(
        0,
        (totals["reserved"] or 0)
        - (totals["released"] or 0)
        - (totals["picked_up"] or 0),
    )


def _find_movement(reservation_id: str, movement_type: str) -> StockMovement | None:
    return StockMovement.objects.filter(
        reservation_id=reservation_id,
        movement_type=movement_type,
    ).first()


def _movement_matches(movement: StockMovement, offer_id: str, quantity: int) -> bool:
    return movement.offer_id == offer_id and movement.quantity == quantity


def _resolve_duplicate_or_conflict(
    *,
    reservation_id: str,
    movement_type: str,
    offer_id: str,
    quantity: int,
    result_key: str,
    mismatch_message: str,
) -> dict:
    existing = _find_movement(reservation_id, movement_type)
    if existing is None:
        raise ApiError("Internal stock operation failed.", code="INTERNAL_ERROR", status=500)
    if not _movement_matches(existing, offer_id, quantity):
        raise ApiError(mismatch_message, code="CONFLICT", status=409)
    return {result_key: True, "idempotent": True}


# ---------------------------------------------------------------------------
# Reserve
# ---------------------------------------------------------------------------
def reserve_stock(offer_id: str, *, quantity: int, reservation_id: str) -> dict:
    became_sold_out = False
    merchant_id: str | None = None

    try:
        with transaction.atomic():
            # 1. Check whether this reservation was already processed.
            existing = _find_movement(reservation_id, MovementType.RESERVE)
            if existing is not None:
                if not _movement_matches(existing, offer_id, quantity):
                    raise ApiError(
                        "This reservation ID was already used with different offer or quantity details.",
                        code="CONFLICT",
                        status=409,
                    )
                return {"reserved": True, "idempotent": True}

            # 2. Lock offer row and verify eligibility.
            offer = Offer.objects.select_for_update().filter(pk=offer_id).first()
            if offer is None:
                raise ApiError("Offer not found.", code="NOT_FOUND", status=404)

            shop = ShopSnapshot.objects.filter(pk=offer.shop_id).first()
            now = timezone.now()

            if offer.status != OfferStatus.ACTIVE:
                raise ApiError(
                    f"Offer is not active (status: {offer.status}).",
                    code="CONFLICT",
                    status=409,
                )
            if offer.expires_at <= now:
                raise ApiError(
                    "The pickup deadline for this offer has already passed.",
                    code="CONFLICT",
                    status=409,
                )
            if offer.product_expiry_date <= now:
                raise ApiError(
                    "The product has expired.",
                    code="CONFLICT",
                    status=409,
                )
            if shop is None or shop.status != ShopStatus.ACTIVE:
                raise ApiError(
                    "The merchant shop is currently not active.",
                    code="CONFLICT",
                    status=409,
                )

            # 3. Atomically decrement stock only if enough stock exists.
            updated_rows = Offer.objects.filter(
                pk=offer_id,
                quantity_available__gte=quantity,
                status=OfferStatus.ACTIVE,
            ).update(
                quantity_available=F("quantity_available") - quantity,
                updated_at=now,
            )
            if updated_rows == 0:
                raise ApiError(
                    "Insufficient stock available.",
                    code="CONFLICT",
                    status=409,
                )

            # 4. Record movement inside the same transaction.
            StockMovement.objects.create(
                offer_id=offer_id,
                reservation_id=reservation_id,
                movement_type=MovementType.RESERVE,
                quantity=quantity,
            )

            # 5. Transition ACTIVE -> SOLD_OUT when stock reaches zero.
            offer.refresh_from_db(fields=["quantity_available", "status", "merchant_id"])
            if offer.quantity_available == 0 and offer.status == OfferStatus.ACTIVE:
                Offer.objects.filter(pk=offer_id).update(
                    status=OfferStatus.SOLD_OUT,
                    updated_at=now,
                )
                became_sold_out = True
                merchant_id = offer.merchant_id

    except IntegrityError as exc:
        existing = _find_movement(reservation_id, MovementType.RESERVE)
        if existing is not None:
            return _resolve_duplicate_or_conflict(
                reservation_id=reservation_id,
                movement_type=MovementType.RESERVE,
                offer_id=offer_id,
                quantity=quantity,
                result_key="reserved",
                mismatch_message="This reservation ID was already used with different offer or quantity details.",
            )
        raise exc

    # Publish event only after transaction commits (transport wired in Phase 3.5).
    if became_sold_out:
        publish_event(
            build_event(
                "offer.sold_out",
                {
                    "offerId": offer_id,
                    "merchantId": merchant_id,
                },
            )
        )

    return {"reserved": True, "idempotent": False}


# ---------------------------------------------------------------------------
# Release
# ---------------------------------------------------------------------------
def release_stock(offer_id: str, *, quantity: int, reservation_id: str) -> dict:
    try:
        with transaction.atomic():
            # 1. Check duplicate release.
            existing_release = _find_movement(reservation_id, MovementType.RELEASE)
            if existing_release is not None:
                if not _movement_matches(existing_release, offer_id, quantity):
                    raise ApiError(
                        "This reservation ID was already released with different offer or quantity details.",
                        code="CONFLICT",
                        status=409,
                    )
                return {"released": True, "idempotent": True}

            # 2. Prevent release after confirmed pickup.
            if _find_movement(reservation_id, MovementType.PICKUP) is not None:
                raise ApiError(
                    "This reservation was already confirmed as picked up; stock cannot be released.",
                    code="CONFLICT",
                    status=409,
                )

            # 3. Verify original reservation exists and matches.
            reserve_movement = _find_movement(reservation_id, MovementType.RESERVE)
            if reserve_movement is None:
                raise ApiError(
                    "No matching reservation exists to release.",
                    code="BAD_REQUEST",
                    status=400,
                )
            if not _movement_matches(reserve_movement, offer_id, quantity):
                raise ApiError(
                    "The offer ID or quantity does not match the original reservation.",
                    code="CONFLICT",
                    status=409,
                )

            # 4. Lock offer row and restore stock bounded by quantity_initial.
            offer = Offer.objects.select_for_update().filter(pk=offer_id).first()
            if offer is None:
                raise ApiError("Offer not found.", code="NOT_FOUND", status=404)

            now = timezone.now()
            updated_rows = Offer.objects.filter(
                pk=offer_id,
                quantity_available__lte=F("quantity_initial") - quantity,
            ).update(
                quantity_available=F("quantity_available") + quantity,
                updated_at=now,
            )
            if updated_rows == 0:
                raise ApiError(
                    "Releasing this quantity would exceed the offer initial stock.",
                    code="CONFLICT",
                    status=409,
                )

            # 5. Record release movement inside the same transaction.
            StockMovement.objects.create(
                offer_id=offer_id,
                reservation_id=reservation_id,
                movement_type=MovementType.RELEASE,
                quantity=quantity,
            )

            # 6. Reactivate SOLD_OUT only when dates & shop remain valid.
            offer.refresh_from_db(
                fields=[
                    "status",
                    "expires_at",
                    "product_expiry_date",
                    "shop_id",
                    "quantity_available",
                ]
            )
            shop = ShopSnapshot.objects.filter(pk=offer.shop_id).first()
            if (
                offer.status == OfferStatus.SOLD_OUT
                and offer.expires_at > now
                and offer.product_expiry_date > now
                and shop is not None
                and shop.status == ShopStatus.ACTIVE
                and offer.quantity_available > 0
            ):
                Offer.objects.filter(pk=offer_id).update(
                    status=OfferStatus.ACTIVE,
                    updated_at=now,
                )

    except IntegrityError as exc:
        existing_release = _find_movement(reservation_id, MovementType.RELEASE)
        if existing_release is not None:
            return _resolve_duplicate_or_conflict(
                reservation_id=reservation_id,
                movement_type=MovementType.RELEASE,
                offer_id=offer_id,
                quantity=quantity,
                result_key="released",
                mismatch_message="This reservation ID was already released with different offer or quantity details.",
            )
        raise exc

    return {"released": True, "idempotent": False}


# ---------------------------------------------------------------------------
# Pickup
# ---------------------------------------------------------------------------
def record_pickup(offer_id: str, *, quantity: int, reservation_id: str) -> dict:
    try:
        with transaction.atomic():
            # 1. Prevent pickup after cancellation/release.
            if _find_movement(reservation_id, MovementType.RELEASE) is not None:
                raise ApiError(
                    "This reservation was already cancelled and released; pickup cannot be recorded.",
                    code="CONFLICT",
                    status=409,
                )

            # 2. Check duplicate pickup.
            existing_pickup = _find_movement(reservation_id, MovementType.PICKUP)
            if existing_pickup is not None:
                if not _movement_matches(existing_pickup, offer_id, quantity):
                    raise ApiError(
                        "This reservation ID was already recorded with different pickup details.",
                        code="CONFLICT",
                        status=409,
                    )
                return {"pickedUp": True, "idempotent": True}

            # 3. Verify original reservation exists and matches.
            reserve_movement = _find_movement(reservation_id, MovementType.RESERVE)
            if reserve_movement is None:
                raise ApiError(
                    "No matching reservation exists for this pickup.",
                    code="BAD_REQUEST",
                    status=400,
                )
            if not _movement_matches(reserve_movement, offer_id, quantity):
                raise ApiError(
                    "The offer ID or quantity does not match the original reservation.",
                    code="CONFLICT",
                    status=409,
                )

            # 4. Lock offer, record pickup movement, increment shop sales_count by 1.
            offer = Offer.objects.select_for_update().filter(pk=offer_id).first()
            if offer is None:
                raise ApiError("Offer not found.", code="NOT_FOUND", status=404)

            StockMovement.objects.create(
                offer_id=offer_id,
                reservation_id=reservation_id,
                movement_type=MovementType.PICKUP,
                quantity=quantity,
            )

            ShopSnapshot.objects.filter(pk=offer.shop_id).update(
                sales_count=F("sales_count") + 1,
                updated_at=timezone.now(),
            )

    except IntegrityError as exc:
        existing_pickup = _find_movement(reservation_id, MovementType.PICKUP)
        if existing_pickup is not None:
            return _resolve_duplicate_or_conflict(
                reservation_id=reservation_id,
                movement_type=MovementType.PICKUP,
                offer_id=offer_id,
                quantity=quantity,
                result_key="pickedUp",
                mismatch_message="This reservation ID was already recorded with different pickup details.",
            )
        raise exc

    return {"pickedUp": True, "idempotent": False}
