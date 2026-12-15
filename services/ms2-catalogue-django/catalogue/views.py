"""HTTP layer for the MS2 endpoints (Phase 3.3).

Each method mirrors one Express route.  Authentication/authorization is
checked *before* body validation where the Express middleware chain did so;
the order matters for the status code a caller sees (401/403 vs 400).
"""

from __future__ import annotations

from django.utils import timezone

from common.api import created, no_content, ok
from common.auth import require_merchant_read, require_merchant_write
from common.drf import EnvelopeAPIView
from common.errors import ApiError
from common.pagination import StandardResultsSetPagination
from common.validation import raise_validation_error

from .models import Category, Offer, OfferStatus
from .presenters import category_to_dict, offer_to_dict
from .search import (
    distance_ordered_offers,
    parse_search_params,
    visible_offers,
)
from .serializers import (
    CreateOfferSerializer,
    StockAdjustmentSerializer,
    UpdateOfferSerializer,
)
from .services import (
    adjust_stock,
    create_offer,
    delete_offer,
    get_editable_offer,
    merchant_dashboard,
    merchant_offer_q,
    submit_offer,
    update_offer,
    withdraw_offer,
)
from .uploads import add_offer_photos, set_date_photo


def _pagination():
    return StandardResultsSetPagination()


class CategoryListView(EnvelopeAPIView):
    """GET /api/categories — public, not paginated."""

    authentication_classes = ()

    def get(self, request):
        categories = Category.objects.all()  # Meta.ordering = ["sort_order"]
        return ok([category_to_dict(category) for category in categories])


class OfferListCreateView(EnvelopeAPIView):
    """GET /api/offers (public search) + POST /api/offers (merchant)."""

    def initialize_request(self, request, *args, **kwargs):
        req = super().initialize_request(request, *args, **kwargs)
        if req.method == "GET":
            req.authenticators = ()
        return req

    def get(self, request):
        params = parse_search_params(request.query_params)
        queryset = visible_offers(params)
        paginator = _pagination()

        if params.is_distance_mode:
            offers = distance_ordered_offers(queryset, params)
            page = paginator.paginate_queryset(offers, request)
        else:
            page = paginator.paginate_queryset(queryset, request)

        return paginator.get_paginated_response(
            [offer_to_dict(offer) for offer in page]
        )

    def post(self, request):
        claims = require_merchant_write(request)

        # Controller-level guard runs before Zod in the Node implementation.
        if claims.role != "MERCHANT" or not claims.sub or not claims.shop_id:
            raise ApiError(
                "Only merchants with a registered shop can perform this "
                "action.",
                code="FORBIDDEN",
                status=403,
            )

        serializer = CreateOfferSerializer(data=request.data)
        if not serializer.is_valid():
            raise_validation_error(serializer.errors)

        offer = create_offer(claims, serializer.validated_data)
        return created(offer_to_dict(offer))


class MyOffersView(EnvelopeAPIView):
    """GET /api/offers/mine — merchant's own offers."""

    def get(self, request):
        claims = require_merchant_read(request)
        queryset = (
            Offer.objects.filter(merchant_offer_q(claims))
            .select_related("category", "shop")
            .prefetch_related("photos")
            .order_by("-created_at")
        )

        paginator = _pagination()
        page = paginator.paginate_queryset(queryset, request)
        return paginator.get_paginated_response(
            [offer_to_dict(offer) for offer in page]
        )


class OfferDetailView(EnvelopeAPIView):
    """GET / PATCH / DELETE /api/offers/:id."""

    def initialize_request(self, request, *args, **kwargs):
        req = super().initialize_request(request, *args, **kwargs)
        if req.method == "GET":
            req.authenticators = ()
        return req

    def get(self, request, offer_id):
        offer = (
            Offer.objects.select_related("category", "shop")
            .prefetch_related("photos")
            .filter(pk=offer_id)
            .first()
        )
        if not offer:
            raise ApiError("Offer not found.", code="NOT_FOUND", status=404)

        now = timezone.now()
        if (
            offer.status not in {OfferStatus.ACTIVE, OfferStatus.SOLD_OUT}
            or offer.expires_at <= now
            or offer.product_expiry_date <= now
            or offer.shop.status != "ACTIVE"
        ):
            raise ApiError(
                "Offer not found or no longer available.",
                code="NOT_FOUND",
                status=404,
            )

        return ok(offer_to_dict(offer))

    def patch(self, request, offer_id):
        claims = require_merchant_write(request)

        # Express fetched and authorized the offer before parsing the body.
        existing = get_editable_offer(claims, offer_id)

        serializer = UpdateOfferSerializer(data=request.data)
        if not serializer.is_valid():
            raise_validation_error(serializer.errors)

        offer = update_offer(
            claims,
            offer_id,
            serializer.validated_data,
            request.data,
            existing=existing,
        )
        return ok(offer_to_dict(offer))

    def delete(self, request, offer_id):
        claims = require_merchant_write(request)
        delete_offer(claims, offer_id)
        return no_content()


class SubmitOfferView(EnvelopeAPIView):
    """POST /api/offers/:id/submit."""

    def post(self, request, offer_id):
        claims = require_merchant_write(request)
        offer = submit_offer(claims, offer_id)
        return ok(offer_to_dict(offer))


class WithdrawOfferView(EnvelopeAPIView):
    """POST /api/offers/:id/withdraw."""

    def post(self, request, offer_id):
        claims = require_merchant_write(request)
        offer = withdraw_offer(claims, offer_id)
        return ok(offer_to_dict(offer))


class StockAdjustmentView(EnvelopeAPIView):
    """POST /api/offers/:id/stock-adjustment."""

    def post(self, request, offer_id):
        claims = require_merchant_write(request)

        serializer = StockAdjustmentSerializer(data=request.data)
        if not serializer.is_valid():
            raise_validation_error(serializer.errors)

        offer = adjust_stock(claims, offer_id, serializer.validated_data)
        return ok(offer_to_dict(offer))


class OfferPhotosView(EnvelopeAPIView):
    """POST /api/offers/:id/photos — multipart, field name ``photos``."""

    def post(self, request, offer_id):
        claims = require_merchant_write(request)
        uploads = request.FILES.getlist("photos")
        photos = add_offer_photos(claims, offer_id, uploads)
        return created(photos)


class DatePhotoView(EnvelopeAPIView):
    """POST /api/offers/:id/date-photo — multipart, field name ``photo``."""

    def post(self, request, offer_id):
        claims = require_merchant_write(request)
        upload = request.FILES.get("photo")
        return ok(set_date_photo(claims, offer_id, upload))


class MerchantDashboardView(EnvelopeAPIView):
    """GET /api/merchant/dashboard."""

    def get(self, request):
        claims = require_merchant_read(request)
        return ok(merchant_dashboard(claims))
