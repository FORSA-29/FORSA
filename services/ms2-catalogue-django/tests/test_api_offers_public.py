"""GET /api/offers — public search, filtering, sorting and pagination."""

from __future__ import annotations

import re
from datetime import timedelta
from decimal import Decimal

from django.utils import timezone
from rest_framework.test import APITestCase

from catalogue.models import Offer

from .api_helpers import (
    assert_error,
    future,
    make_category,
    make_offer,
    make_shop,
    past,
)

ISO_Z = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")


class PublicOfferListTests(APITestCase):
    def setUp(self):
        self.category = make_category()
        self.shop = make_shop()
        self.offer = make_offer(self.shop, self.category, name="Panier du jour")

    def get_offers(self, query=""):
        return self.client.get(f"/api/offers{query}")

    def names(self, response):
        return [item["name"] for item in response.json()["data"]]

    def test_response_envelope_and_pagination_shape(self):
        response = self.get_offers()
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(set(body), {"data", "pagination"})
        self.assertEqual(
            body["pagination"],
            {
                "page": 1,
                "limit": 20,
                "total": 1,
                "totalPages": 1,
                "hasNext": False,
                "hasPrev": False,
            },
        )

    def test_offer_shape_matches_the_frontend_contract(self):
        item = self.get_offers().json()["data"][0]

        self.assertEqual(
            set(item),
            {
                "id",
                "merchantId",
                "shopId",
                "categoryId",
                "name",
                "description",
                "productType",
                "sameDayExpiry",
                "originalPrice",
                "discountedPrice",
                "discountPercent",
                "quantityAvailable",
                "quantityInitial",
                "expiresAt",
                "productExpiryDate",
                "status",
                "datePhotoUrl",
                "rejectionReason",
                "createdAt",
                "updatedAt",
                "publishedAt",
                "photos",
                "category",
                "shop",
            },
        )
        self.assertEqual(item["originalPrice"], 1000)
        self.assertEqual(item["discountedPrice"], 500)
        self.assertIsInstance(item["originalPrice"], int)
        self.assertEqual(item["photos"], [])
        self.assertEqual(
            set(item["category"]),
            {"id", "slug", "nameFr", "nameAr", "icon"},
        )
        self.assertEqual(
            set(item["shop"]),
            {
                "id",
                "name",
                "address",
                "latitude",
                "longitude",
                "averageRating",
                "salesCount",
            },
        )
        for key in (
            "expiresAt",
            "productExpiryDate",
            "createdAt",
            "updatedAt",
        ):
            self.assertRegex(item[key], ISO_Z)

    def test_visibility_requires_active_status(self):
        for status in (
            "DRAFT",
            "PENDING_VERIFICATION",
            "EXPIRED",
            "REJECTED",
            "HIDDEN",
            "WITHDRAWN",
        ):
            make_offer(
                self.shop,
                self.category,
                name=f"hidden-{status}",
                status=status,
            )

        self.assertEqual(self.names(self.get_offers()), ["Panier du jour"])

    def test_sold_out_offer_is_absent_from_search(self):
        self.offer.quantity_available = 0
        self.offer.status = "SOLD_OUT"
        self.offer.save()

        self.assertEqual(self.get_offers().json()["data"], [])

    def test_expired_deadline_is_absent(self):
        make_offer(
            self.shop,
            self.category,
            name="expired-deadline",
            expires_at=past(1),
        )
        self.assertNotIn("expired-deadline", self.names(self.get_offers()))

    def test_expired_product_is_absent(self):
        make_offer(
            self.shop,
            self.category,
            name="expired-product",
            product_expiry_date=past(1),
        )
        self.assertNotIn("expired-product", self.names(self.get_offers()))

    def test_suspended_or_closed_shop_is_absent(self):
        for status in ("SUSPENDED", "CLOSED"):
            shop = make_shop(id=f"shop-{status}", status=status)
            make_offer(shop, self.category, name=f"shop-{status}")

        self.assertEqual(self.names(self.get_offers()), ["Panier du jour"])

    def test_full_text_search_is_case_insensitive_on_name_and_description(self):
        make_offer(
            self.shop,
            self.category,
            name="Croissants Pur Beurre",
            description="Délicieux croissants préparés le matin.",
        )
        self.assertEqual(
            self.names(self.get_offers("?q=croissants")),
            ["Croissants Pur Beurre"],
        )

    def test_category_filter_uses_slug(self):
        other = make_category(
            slug="fruits", name_fr="Fruits", name_ar="فواكه", sort_order=2
        )
        make_offer(self.shop, other, name="Caisse de fruits")

        self.assertEqual(
            self.names(self.get_offers("?category=fruits")),
            ["Caisse de fruits"],
        )

    def test_product_type_filter(self):
        make_offer(
            self.shop,
            self.category,
            name="Produit emballé",
            product_type="PACKAGED",
        )
        self.assertEqual(
            self.names(self.get_offers("?productType=PACKAGED")),
            ["Produit emballé"],
        )
        # Unknown values are ignored, exactly like the Node controller.
        self.assertEqual(len(self.get_offers("?productType=OTHER").json()["data"]), 2)

    def test_price_and_discount_filters(self):
        make_offer(
            self.shop,
            self.category,
            name="Cheap",
            discounted_price=Decimal("100.00"),
            discount_percent=90,
        )
        make_offer(
            self.shop,
            self.category,
            name="Mid",
            discounted_price=Decimal("300.00"),
            discount_percent=70,
        )

        self.assertEqual(
            self.names(self.get_offers("?minPrice=200&maxPrice=400")),
            ["Mid"],
        )
        self.assertEqual(
            self.names(self.get_offers("?minDiscount=80")),
            ["Cheap"],
        )

    def test_sort_price_deadline_and_discount(self):
        make_offer(
            self.shop,
            self.category,
            name="Cheap",
            discounted_price=Decimal("100.00"),
            discount_percent=90,
            expires_at=future(5),
        )
        make_offer(
            self.shop,
            self.category,
            name="Late",
            discounted_price=Decimal("300.00"),
            discount_percent=20,
            expires_at=future(3),
        )

        self.assertEqual(
            self.names(self.get_offers("?sort=price")),
            ["Cheap", "Late", "Panier du jour"],
        )
        self.assertEqual(
            self.names(self.get_offers("?sort=deadline")),
            ["Panier du jour", "Late", "Cheap"],
        )
        self.assertEqual(
            self.names(self.get_offers("?sort=discount")),
            ["Cheap", "Panier du jour", "Late"],
        )

    def test_available_parameter_is_accepted_but_ignored(self):
        # Documented Node behaviour: `available` is parsed but never applied.
        self.assertEqual(len(self.get_offers("?available=false").json()["data"]), 1)

    def test_pagination(self):
        for index in range(4):
            make_offer(
                self.shop,
                self.category,
                name=f"Offer {index}",
                expires_at=future(10 + index),
            )

        body = self.get_offers("?page=2&limit=2").json()
        self.assertEqual(len(body["data"]), 2)
        self.assertEqual(
            body["pagination"],
            {
                "page": 2,
                "limit": 2,
                "total": 5,
                "totalPages": 3,
                "hasNext": True,
                "hasPrev": True,
            },
        )

    def test_page_past_the_end_returns_empty_data(self):
        body = self.get_offers("?page=99").json()
        self.assertEqual(body["data"], [])
        self.assertEqual(body["pagination"]["page"], 99)
        self.assertFalse(body["pagination"]["hasNext"])

    def test_invalid_numeric_filters_return_400(self):
        cases = [
            ("?lat=abc", "Invalid numeric value for query parameter 'lat'."),
            ("?lng=abc", "Invalid numeric value for query parameter 'lng'."),
            ("?radius=abc", "Invalid numeric value for query parameter 'radius'."),
            ("?minPrice=abc", "Invalid numeric value for query parameter 'minPrice'."),
            ("?maxPrice=abc", "Invalid numeric value for query parameter 'maxPrice'."),
            (
                "?minDiscount=abc",
                "Invalid numeric value for query parameter 'minDiscount'.",
            ),
        ]
        for query, message in cases:
            with self.subTest(query=query):
                assert_error(
                    self, self.get_offers(query), 400, "BAD_REQUEST", message
                )

    def test_coordinate_pair_is_required(self):
        assert_error(
            self,
            self.get_offers("?lat=36.75"),
            400,
            "BAD_REQUEST",
            "Both latitude and longitude must be provided together.",
        )
        assert_error(
            self,
            self.get_offers("?lng=3.05"),
            400,
            "BAD_REQUEST",
            "Both latitude and longitude must be provided together.",
        )

    def test_coordinate_ranges_and_radius(self):
        assert_error(
            self,
            self.get_offers("?lat=91&lng=3"),
            400,
            "BAD_REQUEST",
            "Latitude must be between -90 and 90 degrees.",
        )
        assert_error(
            self,
            self.get_offers("?lat=36&lng=181"),
            400,
            "BAD_REQUEST",
            "Longitude must be between -180 and 180 degrees.",
        )
        assert_error(
            self,
            self.get_offers("?lat=36&lng=3&radius=0"),
            400,
            "BAD_REQUEST",
            "Radius must be a positive number of kilometers.",
        )

    def test_distance_filter_and_sort(self):
        near = make_shop(
            id="shop-near",
            latitude=36.76,
            longitude=3.06,
            merchant_id="merchant-2",
        )
        far = make_shop(
            id="shop-far",
            latitude=35.0,
            longitude=3.0,
            merchant_id="merchant-3",
        )
        make_offer(near, self.category, name="Near", expires_at=future(4))
        make_offer(far, self.category, name="Far", expires_at=future(3))

        # No radius, sort=distance: nearest first.
        self.assertEqual(
            self.names(
                self.get_offers("?lat=36.7538&lng=3.0588&sort=distance")
            ),
            ["Panier du jour", "Near", "Far"],
        )

        # Radius 10 km excludes the far shop.
        self.assertEqual(
            self.names(self.get_offers("?lat=36.7538&lng=3.0588&radius=10")),
            ["Panier du jour", "Near"],
        )

        # Radius without distance sort keeps the deadline order.
        self.assertEqual(
            self.names(
                self.get_offers(
                    "?lat=36.7538&lng=3.0588&radius=10&sort=deadline"
                )
            ),
            ["Panier du jour", "Near"],
        )

    def test_cleared_coordinates_are_excluded_from_radius_and_ranked_last(self):
        unlocated = make_shop(
            id="shop-cleared",
            latitude=0.0,
            longitude=0.0,
            merchant_id="merchant-cleared",
        )
        make_offer(unlocated, self.category, name="Cleared", expires_at=future(1))

        # Excluded by radius even if a query is centered on (0, 0).
        self.assertEqual(
            self.names(self.get_offers("?lat=0&lng=0&radius=50")),
            [],
        )

        # Ranked after located shops on sort=distance, even if queried near (0, 0).
        self.assertEqual(
            self.names(self.get_offers("?lat=0&lng=0&sort=distance")),
            ["Panier du jour", "Cleared"],
        )

    def test_whitespace_q_is_ignored(self):
        self.assertEqual(len(self.get_offers("?q=%20%20").json()["data"]), 1)

    def test_integer_and_decimal_prices_are_javascript_numbers(self):
        offer = make_offer(
            self.shop,
            self.category,
            name="Decimal",
            original_price=Decimal("250.10"),
            discounted_price=Decimal("125.05"),
        )
        item = next(
            item
            for item in self.get_offers().json()["data"]
            if item["id"] == offer.id
        )
        self.assertEqual(item["originalPrice"], 250.1)
        self.assertEqual(item["discountedPrice"], 125.05)
