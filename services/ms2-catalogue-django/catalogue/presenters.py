"""
Response presenters.

They are plain functions rather than ``ModelSerializer`` classes on purpose:

* the JSON keys must keep the exact camelCase contract and the exact field
  subset used by the frontend (for example the nested category has no
  ``sortOrder`` and the nested shop has no ``status``);
* decimals must become JavaScript-style numbers and datetimes must become
  ``...Z`` ISO strings — two things DRF's default serializers do differently.

Input validation still uses DRF serializers (see ``serializers.py``).
"""

from __future__ import annotations

import re

from common.values import iso_z, js_number

from .models import Category, Offer, OfferPhoto


def public_media_url(url: str | None) -> str | None:
    """Return a relative ``/media/...`` path for MS2-hosted images.

    Rewrites legacy absolute URLs (such as ``http://localhost:3002/media/...`` or
    ``https://.../media/...``) so Vercel / Cloudflare / Vite proxies can serve
    images uniformly without mixed-content or localhost failures.
    """
    if not url:
        return url
    value = str(url).strip()
    match = re.match(r"^https?://[^/]+(/media/.*)$", value)
    return match.group(1) if match else value


def category_to_dict(category: Category) -> dict:
    return {
        "id": category.id,
        "slug": category.slug,
        "nameFr": category.name_fr,
        "nameAr": category.name_ar,
        "icon": category.icon,
        "sortOrder": category.sort_order,
    }


def photo_to_dict(photo: OfferPhoto) -> dict:
    return {
        "id": photo.id,
        "url": public_media_url(photo.url),
        "sortOrder": photo.sort_order,
    }


def offer_to_dict(offer: Offer) -> dict:
    category = offer.category if offer.category_id else None
    shop = offer.shop if offer.shop_id else None

    return {
        "id": offer.id,
        "merchantId": offer.merchant_id,
        "shopId": offer.shop_id,
        "categoryId": offer.category_id,
        "name": offer.name,
        "description": offer.description,
        "productType": offer.product_type,
        "sameDayExpiry": offer.same_day_expiry,
        "originalPrice": js_number(offer.original_price),
        "discountedPrice": js_number(offer.discounted_price),
        "discountPercent": offer.discount_percent,
        "quantityAvailable": offer.quantity_available,
        "quantityInitial": offer.quantity_initial,
        "expiresAt": iso_z(offer.expires_at),
        "productExpiryDate": iso_z(offer.product_expiry_date),
        "status": offer.status,
        "datePhotoUrl": public_media_url(offer.date_photo_url),
        "rejectionReason": offer.rejection_reason,
        "createdAt": iso_z(offer.created_at),
        "updatedAt": iso_z(offer.updated_at),
        "publishedAt": iso_z(offer.published_at),
        "photos": [photo_to_dict(photo) for photo in offer.photos.all()],
        "category": (
            {
                "id": category.id,
                "slug": category.slug,
                "nameFr": category.name_fr,
                "nameAr": category.name_ar,
                "icon": category.icon,
            }
            if category
            else None
        ),
        "shop": (
            {
                "id": shop.id,
                "name": shop.name,
                "address": shop.address,
                "latitude": js_number(shop.latitude),
                "longitude": js_number(shop.longitude),
                "averageRating": js_number(shop.average_rating),
                "salesCount": js_number(shop.sales_count),
            }
            if shop
            else None
        ),
    }


def internal_offer_to_dict(offer: Offer, reserved_quantity: int) -> dict:
    """Contract served to MS3 on ``GET /internal/offers/{id}``.

    MS3 uses this snapshot when a customer starts a reservation.  It reads
    ``expiresAt`` (deadline), ``publishedAt``/``createdAt`` as a fallback, plus
    ``status``, ``shopId``, ``quantityAvailable`` and ``reservedQuantity``.
    Both ``id`` and ``offerId`` are included so either naming convention works
    for server-to-server callers.
    """
    return {
        "id": offer.id,
        "offerId": offer.id,
        "merchantId": offer.merchant_id,
        "shopId": offer.shop_id,
        "categoryId": offer.category_id,
        "name": offer.name,
        "description": offer.description,
        "productType": offer.product_type,
        "sameDayExpiry": offer.same_day_expiry,
        "originalPrice": js_number(offer.original_price),
        "discountedPrice": js_number(offer.discounted_price),
        "discountPercent": offer.discount_percent,
        "quantityAvailable": offer.quantity_available,
        "quantityInitial": offer.quantity_initial,
        "reservedQuantity": reserved_quantity,
        "expiresAt": iso_z(offer.expires_at),
        "productExpiryDate": iso_z(offer.product_expiry_date),
        "status": offer.status,
        "datePhotoUrl": public_media_url(offer.date_photo_url),
        "rejectionReason": offer.rejection_reason,
        "createdAt": iso_z(offer.created_at),
        "updatedAt": iso_z(offer.updated_at),
        "publishedAt": iso_z(offer.published_at),
        "expiredAt": iso_z(offer.expired_at),
    }
