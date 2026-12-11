"""HTTP views for internal stock endpoints (Phase 3.4)."""

from __future__ import annotations

from catalogue.models import Offer
from catalogue.presenters import internal_offer_to_dict
from common.api import ok
from common.auth import require_internal_key
from common.drf import EnvelopeAPIView
from common.errors import ApiError
from common.validation import raise_validation_error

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
