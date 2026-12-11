"""GET /internal/offers/{id} — MS3 reservation snapshot contract."""

from __future__ import annotations

import re
import uuid

from django.conf import settings
from rest_framework.test import APITestCase

from catalogue.models import OfferStatus
from inventory.models import MovementType, StockMovement
from tests.api_helpers import (
    assert_error,
    future,
    make_category,
    make_offer,
    make_shop,
    past,
)

ISO_Z = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")


def reservation_id(n: int) -> str:
    return str(uuid.UUID(f"bbbbbbbb-bbbb-4bbb-8bbb-{n:012d}"))


class InternalOfferDetailTests(APITestCase):
    def setUp(self):
        self.category = make_category()
        self.shop = make_shop()
        self.offer = make_offer(
            self.shop,
            self.category,
            quantity_available=5,
            quantity_initial=10,
            status=OfferStatus.ACTIVE,
        )
        self.url = f"/internal/offers/{self.offer.id}"
        self.headers = {"HTTP_X_INTERNAL_API_KEY": settings.INTERNAL_API_KEY}

    def get_offer(self, *, headers=None):
        return self.client.get(
            self.url, **(self.headers if headers is None else headers)
        )

    def test_requires_internal_api_key(self):
        assert_error(
            self,
            self.get_offer(headers={}),
            401,
            "UNAUTHORIZED",
            "Missing or invalid internal API key.",
        )
        assert_error(
            self,
            self.get_offer(headers={"HTTP_X_INTERNAL_API_KEY": "wrong"}),
            401,
            "UNAUTHORIZED",
            "Missing or invalid internal API key.",
        )

    def test_unknown_offer_returns_not_found(self):
        assert_error(
            self,
            self.client.get(
                "/internal/offers/does-not-exist", **self.headers
            ),
            404,
            "NOT_FOUND",
            "Offer not found.",
        )

    def test_ms3_contract_fields(self):
        self.offer.published_at = future(0)
        self.offer.save(update_fields=["published_at"])

        response = self.get_offer()
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(set(body), {"data"})
        data = body["data"]

        # Fields explicitly confirmed by the MS3 team.
        self.assertEqual(data["offerId"], self.offer.id)
        self.assertEqual(data["id"], self.offer.id)
        self.assertEqual(data["shopId"], self.shop.id)
        self.assertEqual(data["merchantId"], self.shop.merchant_id)
        self.assertEqual(data["status"], OfferStatus.ACTIVE)
        self.assertEqual(data["quantityAvailable"], 5)
        self.assertEqual(data["reservedQuantity"], 0)
        self.assertRegex(data["expiresAt"], ISO_Z)
        self.assertRegex(data["createdAt"], ISO_Z)
        self.assertRegex(data["publishedAt"], ISO_Z)

        # Extra useful lifecycle data for server-to-server callers.
        self.assertEqual(data["quantityInitial"], 10)
        self.assertEqual(data["originalPrice"], 1000)
        self.assertEqual(data["discountedPrice"], 500)
        self.assertRegex(data["productExpiryDate"], ISO_Z)
        self.assertIsNone(data["expiredAt"])

    def test_published_at_may_be_null_and_created_at_is_the_fallback(self):
        data = self.get_offer().json()["data"]
        self.assertIsNone(data["publishedAt"])
        self.assertRegex(data["createdAt"], ISO_Z)

    def test_internal_view_returns_non_public_offers(self):
        # MS3 needs the snapshot even when the offer is no longer publicly
        # listed; only a missing row is a 404 here.
        for status in (
            OfferStatus.DRAFT,
            OfferStatus.PENDING_VERIFICATION,
            OfferStatus.REJECTED,
            OfferStatus.HIDDEN,
            OfferStatus.EXPIRED,
            OfferStatus.SOLD_OUT,
            OfferStatus.WITHDRAWN,
        ):
            with self.subTest(status=status):
                self.offer.status = status
                self.offer.save(update_fields=["status"])
                response = self.get_offer()
                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(response.json()["data"]["status"], status)

    def test_reserved_quantity_is_outstanding_reservations(self):
        StockMovement.objects.create(
            offer_id=self.offer.id,
            reservation_id=reservation_id(1),
            movement_type=MovementType.RESERVE,
            quantity=3,
        )
        StockMovement.objects.create(
            offer_id=self.offer.id,
            reservation_id=reservation_id(2),
            movement_type=MovementType.RESERVE,
            quantity=2,
        )
        StockMovement.objects.create(
            offer_id=self.offer.id,
            reservation_id=reservation_id(1),
            movement_type=MovementType.RELEASE,
            quantity=3,
        )
        StockMovement.objects.create(
            offer_id=self.offer.id,
            reservation_id=reservation_id(2),
            movement_type=MovementType.PICKUP,
            quantity=1,
        )

        # 5 reserved - 3 released - 1 picked up = 1 still held.
        self.assertEqual(self.get_offer().json()["data"]["reservedQuantity"], 1)

    def test_reserved_quantity_never_goes_negative(self):
        StockMovement.objects.create(
            offer_id=self.offer.id,
            reservation_id=reservation_id(1),
            movement_type=MovementType.RELEASE,
            quantity=2,
        )
        self.assertEqual(self.get_offer().json()["data"]["reservedQuantity"], 0)

    def test_other_offers_movements_are_not_counted(self):
        other_offer = make_offer(self.shop, self.category, name="Autre panier")
        StockMovement.objects.create(
            offer_id=other_offer.id,
            reservation_id=reservation_id(1),
            movement_type=MovementType.RESERVE,
            quantity=4,
        )
        self.assertEqual(self.get_offer().json()["data"]["reservedQuantity"], 0)

    def test_trailing_slash_is_accepted(self):
        response = self.client.get(self.url + "/", **self.headers)
        self.assertEqual(response.status_code, 200, response.content)

    def test_stock_action_routes_are_not_shadowed_by_the_detail_route(self):
        # A POST without the internal key reaches InternalReserveView and is
        # rejected by its own guard (401), proving the detail regex did not
        # swallow the /reserve path.
        response = self.client.post(
            f"/internal/offers/{self.offer.id}/reserve", {}, format="json"
        )
        assert_error(
            self,
            response,
            401,
            "UNAUTHORIZED",
            "Missing or invalid internal API key.",
        )
