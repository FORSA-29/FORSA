"""Shared fixtures for the Phase 3.3 API tests (not collected by the runner)."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal

from django.utils import timezone

from catalogue.models import Category, Offer, OfferPhoto
from common.auth import MS1Claims
from shops.models import ShopSnapshot

DEFAULT_MERCHANT_ID = "11111111-1111-4111-8111-111111111111"
DEFAULT_SHOP_ID = "22222222-2222-4222-8222-222222222222"
OTHER_SHOP_ID = "33333333-3333-4333-8333-333333333333"
OTHER_MERCHANT_ID = "44444444-4444-4444-8444-444444444444"


def future(days: int = 1) -> "timezone.datetime":
    return timezone.now() + timedelta(days=days)


def past(days: int = 1) -> "timezone.datetime":
    return timezone.now() - timedelta(days=days)


def merchant_claims(**overrides) -> MS1Claims:
    values = {
        "sub": DEFAULT_MERCHANT_ID,
        "role": "MERCHANT",
        "email_verified": True,
        "merchant_status": "APPROVED",
        "shop_id": DEFAULT_SHOP_ID,
    }
    values.update(overrides)
    return MS1Claims(**values)


def make_category(**overrides) -> Category:
    values = {
        "slug": "bakeries",
        "name_fr": "Boulangeries",
        "name_ar": "مخابز",
        "icon": "🥖",
        "sort_order": 1,
    }
    values.update(overrides)
    return Category.objects.create(**values)


def make_shop(**overrides) -> ShopSnapshot:
    values = {
        "id": DEFAULT_SHOP_ID,
        "name": "Boulangerie Test",
        "address": "1 Rue Didouche Mourad, Alger",
        "latitude": 36.7538,
        "longitude": 3.0588,
        "status": "ACTIVE",
        "average_rating": 4.5,
        "sales_count": 10,
        "merchant_id": DEFAULT_MERCHANT_ID,
    }
    values.update(overrides)
    return ShopSnapshot.objects.create(**values)


def make_offer(shop: ShopSnapshot, category: Category, **overrides) -> Offer:
    values = {
        "merchant_id": shop.merchant_id,
        "shop_id": shop.id,
        "category_id": category.id,
        "name": "Panier surprise",
        "description": "Un panier de produits frais du jour.",
        "product_type": "FRESH",
        "same_day_expiry": False,
        "original_price": Decimal("1000.00"),
        "discounted_price": Decimal("500.00"),
        "discount_percent": 50,
        "quantity_available": 5,
        "quantity_initial": 10,
        "expires_at": future(1),
        "product_expiry_date": future(2),
        "status": "ACTIVE",
    }
    values.update(overrides)
    return Offer.objects.create(**values)


def make_photo(offer: Offer, **overrides) -> OfferPhoto:
    values = {
        "offer_id": offer.id,
        "url": f"http://localhost:3002/media/{offer.id}.jpg",
        "filename": f"{offer.id}.jpg",
        "size_bytes": 1000,
        "mime_type": "image/jpeg",
        "sort_order": 0,
    }
    values.update(overrides)
    return OfferPhoto.objects.create(**values)


def assert_error(testcase, response, status, code, message=None):
    testcase.assertEqual(response.status_code, status, response.content)
    body = response.json()
    testcase.assertEqual(body["error"]["code"], code)
    if message is not None:
        testcase.assertEqual(body["error"]["message"], message)
    return body
