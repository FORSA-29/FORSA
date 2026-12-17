"""HTTP views for internal stock endpoints (Phase 3.4)."""

from __future__ import annotations

from catalogue.models import Offer, OfferStatus
from catalogue.presenters import internal_offer_to_dict, offer_to_dict
from catalogue.services import apply_offer_verification_decision
from common.api import ok
from common.auth import require_internal_key
from common.drf import EnvelopeAPIView
from common.errors import ApiError
from common.validation import raise_validation_error
from common.values import iso_z
from shops.models import ShopSnapshot, ShopStatus

from .serializers import StockOperationSerializer
from .services import (
    record_pickup,
    release_stock,
    reserved_quantity_for_offer,
    reserve_stock,
)


def _handle_stock_operation(request, offer_id: str, operation):
    require_internal_key(request)

    serializer = StockOperationSerializer(data=request.data)
    if not serializer.is_valid():
        raise_validation_error(
            serializer.errors, message="Invalid request body"
        )

    data = serializer.validated_data
    return ok(
        operation(
            offer_id,
            quantity=data["quantity"],
            reservation_id=data["reservationId"],
        )
    )


class InternalReserveView(EnvelopeAPIView):
    """POST /internal/offers/{id}/reserve."""

    authentication_classes = ()

    def post(self, request, offer_id: str):
        return _handle_stock_operation(request, offer_id, reserve_stock)


class InternalReleaseView(EnvelopeAPIView):
    """POST /internal/offers/{id}/release."""

    authentication_classes = ()

    def post(self, request, offer_id: str):
        return _handle_stock_operation(request, offer_id, release_stock)


class InternalPickupView(EnvelopeAPIView):
    """POST /internal/offers/{id}/pickup."""

    authentication_classes = ()

    def post(self, request, offer_id: str):
        return _handle_stock_operation(request, offer_id, record_pickup)


class InternalOfferDetailView(EnvelopeAPIView):
    """GET /internal/offers/{id} — snapshot consumed by MS3.

    Unlike the public ``GET /api/offers/{id}``, this endpoint also returns
    non-public offers (DRAFT, PENDING_VERIFICATION, HIDDEN, ...) and exposes
    the quantity currently held by open reservations.  MS3 needs that data to
    decide whether a reservation can be created; hiding an offer is the
    verification workflow's job, not this read endpoint's.
    """

    authentication_classes = ()

    def get(self, request, offer_id: str):
        require_internal_key(request)

        offer = Offer.objects.filter(pk=offer_id).first()
        if offer is None:
            raise ApiError("Offer not found.", code="NOT_FOUND", status=404)

        return ok(
            internal_offer_to_dict(
                offer, reserved_quantity_for_offer(offer.id)
            )
        )


class InternalPendingVerificationOffersView(EnvelopeAPIView):
    """GET /internal/offers/pending-verification — offers waiting for OCR/admin check."""

    authentication_classes = ()

    def get(self, request):
        require_internal_key(request)
        pending = (
            Offer.objects.filter(status=OfferStatus.PENDING_VERIFICATION)
            .order_by("updated_at")[:100]
        )
        return ok(
            [
                {
                    "offerId": offer.id,
                    "shopId": offer.shop_id,
                    "merchantId": offer.merchant_id,
                    "title": offer.name,
                    "productType": offer.product_type,
                    "productExpiryDate": iso_z(offer.product_expiry_date),
                    "typedExpiryDate": iso_z(offer.product_expiry_date),
                    "datePhotoUrl": offer.date_photo_url,
                    "verificationEventId": offer.verification_event_id,
                }
                for offer in pending
            ]
        )


class InternalOfferVerificationDecisionView(EnvelopeAPIView):
    """POST /internal/offers/{id}/verification-decision — decision sync from MS4."""

    authentication_classes = ()

    def post(self, request, offer_id: str):
        require_internal_key(request)
        data = request.data if isinstance(request.data, dict) else {}
        event_type = data.get("type")
        payload = data.get("payload")
        if not isinstance(event_type, str) or not isinstance(payload, dict):
            raise ApiError("Invalid verification decision payload.", code="BAD_REQUEST", status=400)

        applied = apply_offer_verification_decision(
            offer_id=offer_id,
            event_type=event_type,
            payload=payload,
        )
        offer = (
            Offer.objects.select_related("category", "shop")
            .prefetch_related("photos")
            .filter(pk=offer_id)
            .first()
        )
        if offer is None:
            raise ApiError("Offer not found.", code="NOT_FOUND", status=404)
        return ok({"applied": applied, "offer": offer_to_dict(offer)})


class InternalShopStatusView(EnvelopeAPIView):
    """POST /internal/shops/{id}/status — ShopSnapshot sync from MS4 moderation."""

    authentication_classes = ()

    def post(self, request, shop_id: str):
        require_internal_key(request)
        data = request.data if isinstance(request.data, dict) else {}
        raw_status = str(data.get("status") or "").strip().upper()
        mapped = {
            "APPROVED": ShopStatus.ACTIVE,
            "ACTIVE": ShopStatus.ACTIVE,
            "SUSPENDED": ShopStatus.SUSPENDED,
            "REJECTED": ShopStatus.CLOSED,
            "CLOSED": ShopStatus.CLOSED,
        }.get(raw_status)
        if mapped is None:
            raise ApiError("Invalid shop status.", code="BAD_REQUEST", status=400)

        existing = ShopSnapshot.objects.filter(pk=shop_id).first()
        if existing is None:
            merchant_id = str(data.get("merchantId") or data.get("userId") or "")
            if not merchant_id:
                return ok({"synced": False})
            snap = ShopSnapshot.objects.create(
                id=shop_id,
                name=str(data.get("shopName") or "Boutique"),
                address=str(data.get("address") or ""),
                latitude=float(data.get("latitude") or 0.0),
                longitude=float(data.get("longitude") or 0.0),
                status=mapped,
                merchant_id=merchant_id,
            )
            return ok({"synced": True, "shopId": snap.id, "status": snap.status})

        existing.status = mapped
        update_fields = ["status", "updated_at"]
        if data.get("shopName"):
            existing.name = str(data["shopName"])
            update_fields.append("name")
        existing.save(update_fields=update_fields)
        return ok({"synced": True, "shopId": existing.id, "status": existing.status})
