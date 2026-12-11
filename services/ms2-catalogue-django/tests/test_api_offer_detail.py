"""GET /api/offers/{id} — public detail visibility rules."""

from __future__ import annotations

from rest_framework.test import APITestCase

from catalogue.models import Offer

from .api_helpers import (
    assert_error,
    future,
    make_category,
    make_offer,
    make_photo,
    make_shop,
    past,
)


class PublicOfferDetailTests(APITestCase):
    def setUp(self):
        self.category = make_category()
        self.shop = make_shop()
        self.offer = make_offer(self.shop, self.category)
        self.url = f"/api/offers/{self.offer.id}"

    def test_active_future_offer_is_public(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"]["id"], self.offer.id)

    def test_sold_out_offer_is_public_when_dates_are_valid(self):
        self.offer.status = "SOLD_OUT"
        self.offer.quantity_available = 0
        self.offer.save()

        self.assertEqual(self.client.get(self.url).status_code, 200)

    def test_photos_are_ordered_by_sort_order(self):
        make_photo(self.offer, sort_order=2, url="http://x/2.jpg")
        make_photo(self.offer, sort_order=0, url="http://x/0.jpg")
        make_photo(self.offer, sort_order=1, url="http://x/1.jpg")

        photos = self.client.get(self.url).json()["data"]["photos"]
        self.assertEqual([photo["sortOrder"] for photo in photos], [0, 1, 2])
        self.assertEqual(
            set(photos[0]), {"id", "url", "sortOrder"}
        )

    def test_non_public_statuses_return_404(self):
        for status in (
            "DRAFT",
            "PENDING_VERIFICATION",
            "EXPIRED",
            "REJECTED",
            "HIDDEN",
            "WITHDRAWN",
        ):
            with self.subTest(status=status):
                self.offer.status = status
                self.offer.save()
                assert_error(
                    self,
                    self.client.get(self.url),
                    404,
                    "NOT_FOUND",
                    "Offer not found or no longer available.",
                )

    def test_expired_deadline_returns_404(self):
        self.offer.expires_at = past(1)
        self.offer.save()
        assert_error(
            self,
            self.client.get(self.url),
            404,
            "NOT_FOUND",
            "Offer not found or no longer available.",
        )

    def test_expired_product_returns_404(self):
        self.offer.product_expiry_date = past(1)
        self.offer.save()
        assert_error(
            self,
            self.client.get(self.url),
            404,
            "NOT_FOUND",
            "Offer not found or no longer available.",
        )

    def test_suspended_shop_returns_404(self):
        self.shop.status = "SUSPENDED"
        self.shop.save()
        assert_error(
            self,
            self.client.get(self.url),
            404,
            "NOT_FOUND",
            "Offer not found or no longer available.",
        )

    def test_unknown_offer_returns_404_with_distinct_message(self):
        assert_error(
            self,
            self.client.get("/api/offers/does-not-exist"),
            404,
            "NOT_FOUND",
            "Offer not found.",
        )

    def test_detail_has_the_same_offer_shape(self):
        item = self.client.get(self.url).json()["data"]
        self.assertEqual(item["merchantId"], self.shop.merchant_id)
        self.assertEqual(item["shopId"], self.shop.id)
        self.assertEqual(item["categoryId"], self.category.id)
        self.assertEqual(item["status"], "ACTIVE")
        self.assertEqual(item["quantityAvailable"], 5)
        self.assertEqual(item["quantityInitial"], 10)

    def test_trailing_slash(self):
        self.assertEqual(self.client.get(self.url + "/").status_code, 200)
