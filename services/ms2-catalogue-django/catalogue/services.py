"""
Business logic for the offer lifecycle, stock adjustments and merchant
dashboard.

This module is a line-by-line translation of the Express controllers.  Views
stay thin (HTTP concerns only) and call these functions, which makes the
business rules testable without going through the URL layer.
"""

from __future__ import annotations

import base64
import json
import logging
import urllib.error
import urllib.request
import uuid
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse

from django.conf import settings
from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone

from common.algiers import algiers_calendar_date, is_same_day_in_algiers
from common.auth import MS1Claims
from common.errors import ApiError
from common.events import build_event, publish_event
from common.values import calc_discount, iso_z, js_number

from .models import Category, Offer, OfferPhoto, OfferStatus, ProductType
from .presenters import offer_to_dict, public_media_url
from shops.models import ShopSnapshot
from inventory.models import MovementType, StockMovement

logger = logging.getLogger(__name__)


def _normalize_algiers_date_value(raw_date: object) -> str | None:
    if not isinstance(raw_date, str):
        return None
    cleaned = raw_date.strip()
    if not cleaned:
        return None
    if len(cleaned) == 10 and cleaned[4] == "-" and cleaned[7] == "-":
        return cleaned
    try:
        parsed = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
    except ValueError:
        return None
    if timezone.is_naive(parsed):
        parsed = parsed.replace(tzinfo=timezone.utc)
    return algiers_calendar_date(parsed)


def mark_offer_rejected(
    *,
    offer: Offer,
    verification_event_id: str | None,
    reason: str,
    now: datetime,
    publish_fn=None,
) -> bool:
    """Transition a pending offer to REJECTED and emit offer.rejected once."""
    emit = publish_fn or publish_event
    filters: dict[str, Any] = {
        "pk": offer.id,
        "status": OfferStatus.PENDING_VERIFICATION,
    }
    if verification_event_id is not None:
        filters["verification_event_id"] = verification_event_id

    rejected_count = Offer.objects.filter(**filters).update(
        status=OfferStatus.REJECTED,
        rejection_reason=reason,
        verification_event_id=None,
        updated_at=now,
    )
    if rejected_count == 1:
        emit(
            build_event(
                "offer.rejected",
                {
                    "offerId": offer.id,
                    "merchantId": offer.merchant_id,
                    "shopId": offer.shop_id,
                },
            )
        )
        return True
    return False


def apply_offer_verification_decision(
    *,
    offer_id: str,
    event_type: str,
    payload: dict[str, Any],
    publish_fn=None,
) -> bool:
    """Apply an OCR or admin moderation decision to a PENDING_VERIFICATION offer."""
    emit = publish_fn or publish_event
    verification_event_id = payload.get("verificationEventId")
    offer = Offer.objects.filter(pk=offer_id).first()
    if offer is None:
        logger.warning("Ignoring %s: offer %s does not exist.", event_type, offer_id)
        return False

    if offer.status != OfferStatus.PENDING_VERIFICATION:
        logger.info(
            "Ignoring stale %s for offer %s (current status=%s).",
            event_type,
            offer_id,
            offer.status,
        )
        return False

    if verification_event_id and offer.verification_event_id != verification_event_id:
        logger.info(
            "Ignoring stale %s for offer %s (expected verificationEventId=%s, got=%s).",
            event_type,
            offer_id,
            offer.verification_event_id,
            verification_event_id,
        )
        return False

    effective_verif_id = verification_event_id or offer.verification_event_id
    now = timezone.now()
    if offer.expires_at <= now or offer.product_expiry_date <= now:
        expired_filters: dict[str, Any] = {
            "pk": offer_id,
            "status": OfferStatus.PENDING_VERIFICATION,
        }
        if effective_verif_id is not None:
            expired_filters["verification_event_id"] = effective_verif_id
        expired_count = Offer.objects.filter(**expired_filters).update(
            status=OfferStatus.EXPIRED,
            expired_at=now,
            verification_event_id=None,
            updated_at=now,
        )
        if expired_count == 1:
            emit(
                build_event(
                    "offer.expired",
                    {
                        "offerId": offer.id,
                        "merchantId": offer.merchant_id,
                        "shopId": offer.shop_id,
                    },
                )
            )
        return expired_count == 1

    if event_type == "offer.date_verified.rejected":
        reason = (
            payload.get("rejectionReason")
            or payload.get("reason")
            or "Date verification rejected"
        )
        return mark_offer_rejected(
            offer=offer,
            verification_event_id=effective_verif_id,
            reason=reason,
            now=now,
            publish_fn=emit,
        )

    if event_type == "offer.manual_review":
        logger.info(
            "Offer %s flagged for manual review; remains PENDING_VERIFICATION (reason=%s)",
            offer_id,
            payload.get("reason"),
        )
        return False

    if payload.get("verified") is not True:
        reason = (
            payload.get("rejectionReason")
            or payload.get("reason")
            or "Verification check failed."
        )
        return mark_offer_rejected(
            offer=offer,
            verification_event_id=effective_verif_id,
            reason=reason,
            now=now,
            publish_fn=emit,
        )

    if offer.product_type == ProductType.PACKAGED:
        raw_verified_date = payload.get("verifiedDate")
        verified_date = _normalize_algiers_date_value(raw_verified_date)
        expected_date = algiers_calendar_date(offer.product_expiry_date)
        if not verified_date or verified_date != expected_date:
            reason = (
                f"Date on package label ({verified_date}) does not match entered expiry date ({expected_date})."
                if verified_date
                else "Packaged product verification rejected: missing OCR verified date from label."
            )
            return mark_offer_rejected(
                offer=offer,
                verification_event_id=effective_verif_id,
                reason=reason,
                now=now,
                publish_fn=emit,
            )

    pub_filters: dict[str, Any] = {
        "pk": offer_id,
        "status": OfferStatus.PENDING_VERIFICATION,
    }
    if effective_verif_id is not None:
        pub_filters["verification_event_id"] = effective_verif_id
    published_count = Offer.objects.filter(**pub_filters).update(
        status=OfferStatus.ACTIVE,
        published_at=now,
        rejection_reason=None,
        verification_event_id=None,
        updated_at=now,
    )
    if published_count == 1:
        emit(
            build_event(
                "offer.published",
                {
                    "offerId": offer.id,
                    "merchantId": offer.merchant_id,
                    "shopId": offer.shop_id,
                    "categoryId": offer.category_id,
                },
            )
        )
        return True
    return False


def _read_local_date_photo_base64(date_photo_url: str | None) -> str | None:
    if not date_photo_url:
        return None
    try:
        parsed_path = urlparse(date_photo_url).path if "://" in date_photo_url else date_photo_url
        filename = Path(parsed_path).name
        if not filename:
            return None
        media_root = Path(settings.MEDIA_ROOT).resolve()
        candidate = (media_root / filename).resolve()
        if candidate.parent != media_root or not candidate.is_file():
            return None
        raw = candidate.read_bytes()
        if len(raw) > 512 * 1024:
            return None
        return base64.b64encode(raw).decode("ascii")
    except OSError:
        return None


def _request_ms4_ocr_verification(event_payload: dict[str, Any]) -> dict[str, Any] | None:
    ms4_base = str(getattr(settings, "MS4_BASE_URL", "") or "").strip().rstrip("/")
    internal_key = str(getattr(settings, "INTERNAL_API_KEY", "") or "").strip()
    if not ms4_base or not internal_key:
        return None

    ocr_budget = float(getattr(settings, "OCR_TIMEOUT_SECONDS", 5.0))
    body_payload = {
        **event_payload,
        "timeoutSeconds": ocr_budget,
    }
    encoded_photo = _read_local_date_photo_base64(event_payload.get("datePhotoUrl"))
    if encoded_photo:
        body_payload["imageBase64"] = encoded_photo

    req = urllib.request.Request(
        f"{ms4_base}/internal/ocr/verify",
        data=json.dumps(body_payload, default=str).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "X-Internal-API-Key": internal_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=ocr_budget + 1.5) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))
    except Exception as exc:  # noqa: BLE001 - timeout (>5s) or transient outage -> stay PENDING_VERIFICATION for admin
        logger.warning("[MS2-OCR] OCR synchrone indisponible/délai > 5s pour %s: %s", event_payload.get("offerId"), exc)
        return None


# ---------------------------------------------------------------------------
# Ownership rules (Binding decisions D1/D2, legacy branch included)
# ---------------------------------------------------------------------------
def is_shop_owned_by_merchant(shop: ShopSnapshot, claims: MS1Claims) -> bool:
    if claims.role != "MERCHANT" or not claims.sub or not claims.shop_id:
        return False
    return shop.merchant_id == claims.sub and shop.id == claims.shop_id


def is_offer_owned_by_merchant(offer: Offer, claims: MS1Claims) -> bool:
    if claims.role != "MERCHANT" or not claims.sub:
        return False
    if offer.merchant_id == claims.sub:
        return True
    # LEGACY branch: old rows stored the shop id in merchant_id.
    if (
        claims.shop_id
        and offer.merchant_id == claims.shop_id
        and offer.shop_id == claims.shop_id
    ):
        return True
    return False


def _offer_with_relations(offer_id: str) -> Offer:
    return (
        Offer.objects.select_related("category", "shop")
        .prefetch_related("photos")
        .get(pk=offer_id)
    )


def _get_offer(offer_id: str) -> Offer | None:
    return Offer.objects.filter(pk=offer_id).first()


# ---------------------------------------------------------------------------
# Create
# ---------------------------------------------------------------------------
def create_offer(claims: MS1Claims, data: dict) -> Offer:
    if claims.role != "MERCHANT" or not claims.sub or not claims.shop_id:
        raise ApiError(
            "Only merchants with a registered shop can perform this action.",
            code="FORBIDDEN",
            status=403,
        )

    now = timezone.now()
    expiry_date: datetime = data["productExpiryDate"]
    deadline: datetime = data["expiresAt"]

    if data["discountedPrice"] >= data["originalPrice"]:
        raise ApiError(
            "Discounted price must be strictly lower than the original price.",
            code="BAD_REQUEST",
            status=400,
        )
    if expiry_date <= now:
        raise ApiError(
            "Product expiry date cannot be in the past.",
            code="BAD_REQUEST",
            status=400,
        )
    if deadline <= now:
        raise ApiError(
            "Pickup deadline cannot be in the past.",
            code="BAD_REQUEST",
            status=400,
        )
    if deadline > expiry_date:
        raise ApiError(
            "Pickup deadline cannot be after the product expiry date.",
            code="BAD_REQUEST",
            status=400,
        )

    if data["sameDayExpiry"]:
        algiers_expiry_day = algiers_calendar_date(expiry_date)
        algiers_deadline_day = algiers_calendar_date(deadline)
        algiers_today = algiers_calendar_date(now)

        if not is_same_day_in_algiers(expiry_date, deadline):
            raise ApiError(
                "For same-day expiry offers, the product expiry date "
                f"({algiers_expiry_day}) and pickup deadline "
                f"({algiers_deadline_day}) must fall on the exact same "
                "calendar day in Algeria.",
                code="BAD_REQUEST",
                status=400,
            )
        if algiers_deadline_day < algiers_today:
            raise ApiError(
                "Same-day offers cannot be created for a past calendar date "
                "in Algeria.",
                code="BAD_REQUEST",
                status=400,
            )

    shop = ShopSnapshot.objects.filter(pk=data["shopId"]).first()
    if not shop or not is_shop_owned_by_merchant(shop, claims):
        raise ApiError(
            "You do not own this shop.", code="FORBIDDEN", status=403
        )
    if shop.status != "ACTIVE":
        raise ApiError("This shop is not active.", code="FORBIDDEN", status=403)

    category = Category.objects.filter(pk=data["categoryId"]).first()
    if not category:
        raise ApiError("Invalid category.", code="BAD_REQUEST", status=400)

    offer = Offer.objects.create(
        merchant_id=claims.sub,
        shop_id=data["shopId"],
        category_id=data["categoryId"],
        name=data["name"],
        description=data["description"],
        product_type=data["productType"],
        same_day_expiry=data["sameDayExpiry"],
        original_price=data["originalPrice"],
        discounted_price=data["discountedPrice"],
        discount_percent=calc_discount(
            data["originalPrice"], data["discountedPrice"]
        ),
        quantity_available=data["quantityAvailable"],
        quantity_initial=data["quantityAvailable"],
        expires_at=deadline,
        product_expiry_date=expiry_date,
        status=OfferStatus.DRAFT,
    )

    return _offer_with_relations(offer.pk)


# ---------------------------------------------------------------------------
# Update
# ---------------------------------------------------------------------------
def get_editable_offer(claims: MS1Claims, offer_id: str) -> Offer:
    existing = _get_offer(offer_id)
    if not existing:
        raise ApiError("Offer not found.", code="NOT_FOUND", status=404)
    if not is_offer_owned_by_merchant(existing, claims):
        raise ApiError(
            "You do not own this offer.", code="FORBIDDEN", status=403
        )
    if existing.status in {
        OfferStatus.EXPIRED,
        OfferStatus.SOLD_OUT,
        OfferStatus.REJECTED,
        OfferStatus.WITHDRAWN,
    }:
        raise ApiError(
            f"Cannot edit an offer with status '{existing.status}'.",
            code="BAD_REQUEST",
            status=400,
        )
    return existing


def update_offer(
    claims: MS1Claims,
    offer_id: str,
    data: dict,
    raw_data: dict,
    *,
    existing: Offer | None = None,
) -> Offer:
    if existing is None:
        existing = get_editable_offer(claims, offer_id)

    if "categoryId" in data:
        if not Category.objects.filter(pk=data["categoryId"]).exists():
            raise ApiError(
                "Specified category does not exist.",
                code="BAD_REQUEST",
                status=400,
            )

    new_original = data.get("originalPrice", existing.original_price)
    new_discounted = data.get("discountedPrice", existing.discounted_price)
    if new_discounted >= new_original:
        raise ApiError(
            "Discounted price must be strictly lower than the original price.",
            code="BAD_REQUEST",
            status=400,
        )

    now = timezone.now()
    expiry_date = data.get("productExpiryDate", existing.product_expiry_date)
    deadline = data.get("expiresAt", existing.expires_at)

    if "productExpiryDate" in data and expiry_date <= now:
        raise ApiError(
            "Product expiry date cannot be in the past.",
            code="BAD_REQUEST",
            status=400,
        )
    if "expiresAt" in data and deadline <= now:
        raise ApiError(
            "Pickup deadline cannot be in the past.",
            code="BAD_REQUEST",
            status=400,
        )
    if deadline > expiry_date:
        raise ApiError(
            "Pickup deadline cannot be after the product expiry date.",
            code="BAD_REQUEST",
            status=400,
        )

    is_same_day = data.get("sameDayExpiry", existing.same_day_expiry)
    if is_same_day:
        algiers_expiry_day = algiers_calendar_date(expiry_date)
        algiers_deadline_day = algiers_calendar_date(deadline)
        algiers_today = algiers_calendar_date(now)

        if not is_same_day_in_algiers(expiry_date, deadline):
            raise ApiError(
                "For same-day expiry offers, product expiry "
                f"({algiers_expiry_day}) and pickup deadline "
                f"({algiers_deadline_day}) must fall on the exact same "
                "calendar day in Algeria.",
                code="BAD_REQUEST",
                status=400,
            )
        if algiers_deadline_day < algiers_today:
            raise ApiError(
                "Same-day offers cannot be set for a past calendar date in "
                "Algeria.",
                code="BAD_REQUEST",
                status=400,
            )

    discount_percent = calc_discount(new_original, new_discounted)

    new_status = existing.status
    new_verification_event_id = existing.verification_event_id
    needs_verification_publish = False
    target_product_type = data.get("productType", existing.product_type)

    if existing.status == OfferStatus.PENDING_VERIFICATION:
        has_critical_change = any(
            key in data
            for key in ("productType", "productExpiryDate", "expiresAt")
        )
        if has_critical_change:
            new_status = OfferStatus.DRAFT
            new_verification_event_id = None

    elif existing.status == OfferStatus.ACTIVE:
        # Express compared the *raw* string sent by the client with the
        # canonical toISOString() of the stored value.
        changed_expiry = (
            "productExpiryDate" in data
            and raw_data.get("productExpiryDate")
            != iso_z(existing.product_expiry_date)
        )
        changed_type = (
            "productType" in data
            and data["productType"] != existing.product_type
        )
        if changed_expiry or changed_type:
            if (
                target_product_type == "PACKAGED"
                and not existing.date_photo_url
            ):
                new_status = OfferStatus.DRAFT
                new_verification_event_id = None
            else:
                new_status = OfferStatus.PENDING_VERIFICATION
                new_verification_event_id = str(uuid.uuid4())
                needs_verification_publish = True

    field_map = {
        "name": "name",
        "description": "description",
        "productType": "product_type",
        "sameDayExpiry": "same_day_expiry",
        "originalPrice": "original_price",
        "discountedPrice": "discounted_price",
        "expiresAt": "expires_at",
        "productExpiryDate": "product_expiry_date",
        "categoryId": "category_id",
    }
    for source, target in field_map.items():
        if source in data:
            setattr(existing, target, data[source])

    existing.discount_percent = discount_percent
    existing.status = new_status
    existing.verification_event_id = new_verification_event_id
    existing.updated_at = timezone.now()
    existing.save()

    updated = _offer_with_relations(existing.pk)

    if needs_verification_publish and new_verification_event_id:
        publish_event(
            build_event(
                "offer.needs_verification",
                {
                    "verificationEventId": new_verification_event_id,
                    "offerId": updated.id,
                    "merchantId": claims.sub,
                    "productType": updated.product_type,
                    "productExpiryDate": iso_z(updated.product_expiry_date),
                    "datePhotoUrl": public_media_url(updated.date_photo_url),
                    "freshnessInspectionNeeded": (
                        updated.product_type == "FRESH"
                    ),
                },
                event_id=new_verification_event_id,
            )
        )

    return updated


# ---------------------------------------------------------------------------
# Submit for verification
# ---------------------------------------------------------------------------
def submit_offer(claims: MS1Claims, offer_id: str) -> Offer:
    offer = (
        Offer.objects.select_related("category", "shop")
        .prefetch_related("photos")
        .filter(pk=offer_id)
        .first()
    )
    if not offer:
        raise ApiError("Offer not found.", code="NOT_FOUND", status=404)
    if not is_offer_owned_by_merchant(offer, claims):
        raise ApiError(
            "You do not own this offer.", code="FORBIDDEN", status=403
        )
    if offer.status not in {
        OfferStatus.DRAFT,
        OfferStatus.REJECTED,
    }:
        raise ApiError(
            f"Offer cannot be submitted from status '{offer.status}'.",
            code="BAD_REQUEST",
            status=400,
        )

    if not offer.photos.exists():
        raise ApiError(
            "At least one product photo must be uploaded before submitting.",
            code="BAD_REQUEST",
            status=400,
        )

    if offer.product_type == "PACKAGED" and not offer.date_photo_url:
        raise ApiError(
            "A date label photo is required for packaged products before "
            "submission.",
            code="BAD_REQUEST",
            status=400,
        )

    now = timezone.now()
    if offer.expires_at <= now or offer.product_expiry_date <= now:
        raise ApiError(
            "Cannot submit an offer whose pickup deadline or product expiry "
            "date has passed.",
            code="BAD_REQUEST",
            status=400,
        )

    original_status = offer.status
    verification_event_id = str(uuid.uuid4())
    offer.status = OfferStatus.PENDING_VERIFICATION
    offer.verification_event_id = verification_event_id
    offer.rejection_reason = None
    offer.updated_at = timezone.now()
    offer.save()

    updated = _offer_with_relations(offer.pk)

    verification_payload = {
        "verificationEventId": verification_event_id,
        "offerId": updated.id,
        "shopId": updated.shop_id,
        "merchantId": claims.sub,
        "title": updated.name,
        "productType": updated.product_type,
        "productExpiryDate": iso_z(updated.product_expiry_date),
        "typedExpiryDate": iso_z(updated.product_expiry_date),
        "datePhotoUrl": public_media_url(updated.date_photo_url),
        "freshnessInspectionNeeded": updated.product_type == "FRESH",
    }

    published = publish_event(
        build_event(
            "offer.needs_verification",
            verification_payload,
            event_id=verification_event_id,
        )
    )

    sync_result = _request_ms4_ocr_verification(verification_payload)

    if not published and sync_result is None:
        offer.status = original_status
        offer.verification_event_id = None
        offer.updated_at = timezone.now()
        offer.save()
        raise ApiError(
            "Unable to submit offer for verification due to messaging broker "
            "unavailability. Please try again.",
            code="INTERNAL_ERROR",
            status=500,
        )

    if isinstance(sync_result, dict):
        decision_type = sync_result.get("eventType")
        decision_payload = sync_result.get("payload")
        if (
            decision_type in {"offer.date_verified", "offer.date_verified.rejected"}
            and isinstance(decision_payload, dict)
        ):
            apply_offer_verification_decision(
                offer_id=updated.id,
                event_type=decision_type,
                payload=decision_payload,
            )
            return _offer_with_relations(offer.pk)

    return updated


# ---------------------------------------------------------------------------
# Withdraw / delete
# ---------------------------------------------------------------------------
def _ensure_withdrawable(offer: Offer, claims: MS1Claims) -> None:
    if not is_offer_owned_by_merchant(offer, claims):
        raise ApiError(
            "You do not own this offer.", code="FORBIDDEN", status=403
        )
    if offer.status == OfferStatus.WITHDRAWN:
        raise ApiError(
            "Offer is already withdrawn.", code="CONFLICT", status=409
        )
    if offer.status in {OfferStatus.EXPIRED, OfferStatus.SOLD_OUT}:
        raise ApiError(
            f"Cannot withdraw an offer with status '{offer.status}'.",
            code="BAD_REQUEST",
            status=400,
        )


def withdraw_offer(claims: MS1Claims, offer_id: str) -> Offer:
    offer = _get_offer(offer_id)
    if not offer:
        raise ApiError("Offer not found.", code="NOT_FOUND", status=404)
    _ensure_withdrawable(offer, claims)

    offer.status = OfferStatus.WITHDRAWN
    offer.verification_event_id = None
    offer.updated_at = timezone.now()
    offer.save()

    publish_event(
        build_event(
            "offer.withdrawn",
            {"offerId": offer.id, "merchantId": claims.sub},
        )
    )

    return _offer_with_relations(offer.pk)


def delete_offer(claims: MS1Claims, offer_id: str) -> None:
    offer = _get_offer(offer_id)
    if not offer:
        raise ApiError("Offer not found.", code="NOT_FOUND", status=404)
    _ensure_withdrawable(offer, claims)

    offer.status = OfferStatus.WITHDRAWN
    offer.verification_event_id = None
    offer.updated_at = timezone.now()
    offer.save()

    publish_event(
        build_event(
            "offer.withdrawn",
            {"offerId": offer.id, "merchantId": claims.sub},
        )
    )


# ---------------------------------------------------------------------------
# Stock adjustment
# ---------------------------------------------------------------------------
def adjust_stock(claims: MS1Claims, offer_id: str, data: dict) -> Offer:
    became_sold_out = False

    with transaction.atomic():
        offer = (
            Offer.objects.select_for_update().filter(pk=offer_id).first()
        )
        if not offer:
            raise ApiError("Offer not found.", code="NOT_FOUND", status=404)
        if not is_offer_owned_by_merchant(offer, claims):
            raise ApiError(
                "You do not own this offer.", code="FORBIDDEN", status=403
            )
        if offer.status in {
            OfferStatus.EXPIRED,
            OfferStatus.REJECTED,
            OfferStatus.HIDDEN,
            OfferStatus.WITHDRAWN,
        }:
            raise ApiError(
                f"Cannot adjust stock for an offer with status "
                f"'{offer.status}'.",
                code="BAD_REQUEST",
                status=400,
            )

        current_qty = offer.quantity_available
        if "newQuantity" in data:
            target_qty = data["newQuantity"]
            delta = target_qty - current_qty
        else:
            delta = data["quantityDelta"]
            target_qty = current_qty + delta

        if delta == 0:
            raise ApiError(
                "Stock adjustment must result in a change to available "
                "quantity.",
                code="BAD_REQUEST",
                status=400,
            )
        if target_qty < 0:
            raise ApiError(
                "Adjusted quantity cannot be negative.",
                code="BAD_REQUEST",
                status=400,
            )

        def movement_sum(movement_type: str) -> int:
            value = StockMovement.objects.filter(
                offer_id=offer_id, movement_type=movement_type
            ).aggregate(total=Sum("quantity"))["total"]
            return value or 0

        total_reserved = movement_sum(MovementType.RESERVE)
        total_released = movement_sum(MovementType.RELEASE)
        total_picked_up = movement_sum(MovementType.PICKUP)
        outstanding_reserved = max(
            0, total_reserved - total_released - total_picked_up
        )

        StockMovement.objects.create(
            offer_id=offer_id,
            movement_type=MovementType.ADJUSTMENT,
            quantity=abs(delta),
            reason=data["reason"],
        )

        new_status = offer.status
        now = timezone.now()

        if target_qty == 0 and offer.status == OfferStatus.ACTIVE:
            new_status = OfferStatus.SOLD_OUT
            became_sold_out = True
        elif (
            target_qty > 0
            and offer.status == OfferStatus.SOLD_OUT
            and offer.expires_at > now
            and offer.product_expiry_date > now
        ):
            shop = ShopSnapshot.objects.filter(pk=offer.shop_id).first()
            if shop and shop.status == "ACTIVE":
                new_status = OfferStatus.ACTIVE

        offer.quantity_available = target_qty
        offer.quantity_initial = target_qty + outstanding_reserved
        offer.status = new_status
        offer.updated_at = timezone.now()
        offer.save()

    if became_sold_out:
        publish_event(
            build_event(
                "offer.sold_out",
                {"offerId": offer_id, "merchantId": claims.sub},
            )
        )

    return _offer_with_relations(offer_id)


# ---------------------------------------------------------------------------
# Merchant dashboard
# ---------------------------------------------------------------------------
def merchant_offer_q(claims: MS1Claims) -> Q:
    if claims.shop_id:
        return Q(merchant_id=claims.sub) | Q(
            merchant_id=claims.shop_id, shop_id=claims.shop_id
        )
    return Q(merchant_id=claims.sub)


def merchant_dashboard(claims: MS1Claims) -> dict:
    offer_filter = merchant_offer_q(claims)

    def count(status: str) -> int:
        return Offer.objects.filter(offer_filter, status=status).count()

    statuses = [
        "ACTIVE",
        "EXPIRED",
        "PENDING_VERIFICATION",
        "SOLD_OUT",
        "HIDDEN",
        "WITHDRAWN",
    ]
    counts = {status: count(status) for status in statuses}
    total_offers = Offer.objects.filter(offer_filter).count()

    def movement_sum(movement_type: str) -> int:
        value = StockMovement.objects.filter(
            offer__in=Offer.objects.filter(offer_filter),
            movement_type=movement_type,
        ).aggregate(total=Sum("quantity"))["total"]
        return value or 0

    outstanding = max(
        0,
        movement_sum(MovementType.RESERVE)
        - movement_sum(MovementType.RELEASE)
        - movement_sum(MovementType.PICKUP),
    )
    pickups = StockMovement.objects.filter(
        offer__in=Offer.objects.filter(offer_filter),
        movement_type=MovementType.PICKUP,
    ).count()

    recent_offers = (
        Offer.objects.filter(offer_filter)
        .select_related("category")
        .prefetch_related("photos")
        .order_by("-updated_at")[:5]
    )

    shops = ShopSnapshot.objects.filter(
        Q(merchant_id=claims.sub)
        | Q(merchant_id=claims.shop_id, id=claims.shop_id)
        if claims.shop_id
        else Q(merchant_id=claims.sub)
    )

    return {
        "stats": {
            "totalOffers": total_offers,
            "activeOffers": counts["ACTIVE"],
            "expiredOffers": counts["EXPIRED"],
            "pendingVerification": counts["PENDING_VERIFICATION"],
            "soldOutOffers": counts["SOLD_OUT"],
            "hiddenOffers": counts["HIDDEN"],
            "withdrawnOffers": counts["WITHDRAWN"],
            "reservedProducts": outstanding,
            "pickups": pickups,
            "reviews": 0,
        },
        "recentOffers": [
            {
                "id": offer.id,
                "name": offer.name,
                "status": offer.status,
                "productType": offer.product_type,
                "sameDayExpiry": offer.same_day_expiry,
                "discountedPrice": js_number(offer.discounted_price),
                "discountPercent": offer.discount_percent,
                "expiresAt": iso_z(offer.expires_at),
                "updatedAt": iso_z(offer.updated_at),
                "category": {
                    "nameFr": offer.category.name_fr,
                    "icon": offer.category.icon,
                },
                "thumbnailUrl": (
                    public_media_url(offer.photos.all()[0].url)
                    if offer.photos.all()
                    else None
                ),
            }
            for offer in recent_offers
        ],
        "shops": [
            {
                "id": shop.id,
                "name": shop.name,
                "address": shop.address,
                "averageRating": js_number(shop.average_rating),
                "salesCount": js_number(shop.sales_count),
                "status": shop.status,
            }
            for shop in shops
        ],
    }
