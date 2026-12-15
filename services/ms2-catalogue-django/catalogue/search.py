"""Public catalogue search — the SQL/ORM translation of ``getOffers``.

Visibility rules (identical to the Express controller):

1. status is ACTIVE;
2. at least one item available;
3. the pickup deadline has not passed;
4. the product expiry date has not passed;
5. the merchant shop is ACTIVE.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime

from django.db.models import Q
from django.utils import timezone

from common.errors import ApiError
from common.values import parse_js_number

from .models import Offer, OfferStatus

EARTH_RADIUS_KM = 6371.0


@dataclass(frozen=True)
class OfferSearchParams:
    lat: float | None
    lng: float | None
    radius: float | None
    q: str | None
    category: str | None
    product_type: str | None
    min_price: float | None
    max_price: float | None
    min_discount: float | None
    available: bool | None
    sort: str

    @property
    def has_location(self) -> bool:
        return self.lat is not None and self.lng is not None

    @property
    def is_distance_mode(self) -> bool:
        return self.has_location and (
            self.radius is not None or self.sort == "distance"
        )


def _number_param(params, name: str) -> float | None:
    try:
        return parse_js_number(params.get(name))
    except ValueError:
        raise ApiError(
            f"Invalid numeric value for query parameter '{name}'.",
            code="BAD_REQUEST",
            status=400,
        )


def parse_search_params(params) -> OfferSearchParams:
    """Validate and parse query parameters in the same order as Express."""
    lat = _number_param(params, "lat")
    lng = _number_param(params, "lng")
    radius = _number_param(params, "radius")

    has_lat = lat is not None
    has_lng = lng is not None
    if has_lat != has_lng:
        raise ApiError(
            "Both latitude and longitude must be provided together.",
            code="BAD_REQUEST",
            status=400,
        )
    if lat is not None and not (-90 <= lat <= 90):
        raise ApiError(
            "Latitude must be between -90 and 90 degrees.",
            code="BAD_REQUEST",
            status=400,
        )
    if lng is not None and not (-180 <= lng <= 180):
        raise ApiError(
            "Longitude must be between -180 and 180 degrees.",
            code="BAD_REQUEST",
            status=400,
        )
    if radius is not None and radius <= 0:
        raise ApiError(
            "Radius must be a positive number of kilometers.",
            code="BAD_REQUEST",
            status=400,
        )

    min_price = _number_param(params, "minPrice")
    max_price = _number_param(params, "maxPrice")
    min_discount = _number_param(params, "minDiscount")

    raw_q = params.get("q")
    raw_category = params.get("category")
    raw_product_type = params.get("productType")
    raw_available = params.get("available")
    raw_sort = params.get("sort")

    return OfferSearchParams(
        lat=lat,
        lng=lng,
        radius=radius,
        q=raw_q.strip() if raw_q is not None else None,
        category=raw_category.strip() if raw_category is not None else None,
        product_type=(
            raw_product_type
            if raw_product_type in {"PACKAGED", "FRESH"}
            else None
        ),
        min_price=min_price,
        max_price=max_price,
        min_discount=min_discount,
        available=(raw_available == "true") if raw_available is not None else None,
        sort=raw_sort if raw_sort is not None else "deadline",
    )


def visible_offers(params: OfferSearchParams, now: datetime | None = None):
    """Return the filtered, ordered queryset (before pagination)."""
    now = now or timezone.now()

    queryset = (
        Offer.objects.filter(
            status=OfferStatus.ACTIVE,
            quantity_available__gt=0,
            expires_at__gt=now,
            product_expiry_date__gt=now,
            shop__status="ACTIVE",
        )
        .select_related("category", "shop")
        .prefetch_related("photos")
    )

    if params.q:
        queryset = queryset.filter(
            Q(name__icontains=params.q) | Q(description__icontains=params.q)
        )
    if params.category:
        queryset = queryset.filter(category__slug=params.category)
    if params.product_type:
        queryset = queryset.filter(product_type=params.product_type)
    if params.min_price is not None:
        queryset = queryset.filter(discounted_price__gte=params.min_price)
    if params.max_price is not None:
        queryset = queryset.filter(discounted_price__lte=params.max_price)
    if params.min_discount is not None:
        queryset = queryset.filter(discount_percent__gte=params.min_discount)

    if params.sort == "price":
        queryset = queryset.order_by("discounted_price")
    elif params.sort == "discount":
        queryset = queryset.order_by("-discount_percent")
    else:
        # "deadline", "distance" and unknown values all start from the deadline
        # ordering in the Node implementation.
        queryset = queryset.order_by("expires_at")

    return queryset


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lng / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return EARTH_RADIUS_KM * c


def _shop_has_coordinates(shop) -> bool:
    """Cleared coordinates from ``shop.updated`` (`locationCleared`) are stored as (0, 0)."""
    return not (shop.latitude == 0.0 and shop.longitude == 0.0)


def distance_ordered_offers(queryset, params: OfferSearchParams) -> list[Offer]:
    """Filter by radius and/or sort by distance in Python (as Express did)."""
    results = [
        (
            offer,
            haversine_km(params.lat, params.lng, offer.shop.latitude, offer.shop.longitude)
            if _shop_has_coordinates(offer.shop)
            else math.inf,
        )
        for offer in queryset
    ]

    if params.radius is not None:
        results = [item for item in results if item[1] <= params.radius]

    if params.sort == "distance":
        results.sort(key=lambda item: item[1])

    return [offer for offer, _ in results]
