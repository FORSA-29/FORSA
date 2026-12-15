"""GET /api/offers/mine — merchant offer listing, filtering and pagination."""

from __future__ import annotations

from datetime import timedelta

from django.utils import timezone
from rest_framework.test import APITestCase

from .api_helpers import (
    OTHER_MERCHANT_ID,
    OTHER_SHOP_ID,
    assert_error,
    make_category,
    make_offer,
    make_photo,
    make_shop,
    merchant_claims,
)


class MyOffersEndpointTests(APITestCase):
    def setUp(self):
        self.category = make_category()
        self.shop = make_shop()
        self.claims = merchant_claims()

    def test_missing_token_returns_401(self):
        assert_error(
            self,
            self.client.get("/api/offers/mine"),
            401,
            "UNAUTHORIZED",
            "Authentication token required.",
        )

    def test_wrong_role_returns_require_role_message(self):
        for role in ("CUSTOMER", "ADMIN"):
            with self.subTest(role=role):
                self.client.force_authenticate(
                    user=merchant_claims(role=role, merchant_status=None)
                )
                assert_error(
                    self,
                    self.client.get("/api/offers/mine"),
                    403,
                    "FORBIDDEN",
                    f"Role '{role}' cannot access this resource.",
                )

    def test_unapproved_or_unverified_merchant_can_still_read_mine(self):
        # Express offerRoutes.ts uses [authenticate, requireRole('MERCHANT')]
        # on /mine — no requireEmailVerified or requireApprovedMerchant.
        make_offer(self.shop, self.category, name="Brouillon")
        self.client.force_authenticate(
            user=merchant_claims(email_verified=False, merchant_status="PENDING")
        )
        response = self.client.get("/api/offers/mine")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()["data"]), 1)

    def test_returns_all_statuses_for_owner_ordered_newest_first(self):
        t0 = timezone.now() - timedelta(hours=3)
        older = make_offer(self.shop, self.category, name="Older Draft", status="DRAFT")
        newer = make_offer(self.shop, self.category, name="Newer Withdrawn", status="WITHDRAWN")
        other_shop = make_shop(id=OTHER_SHOP_ID, merchant_id=OTHER_MERCHANT_ID)
        make_offer(other_shop, self.category, name="Someone Elses", status="ACTIVE")

        # Update created_at deterministically in DB (TimestampField uses default=now).
        type(older).objects.filter(pk=older.pk).update(created_at=t0)
        type(newer).objects.filter(pk=newer.pk).update(created_at=t0 + timedelta(hours=1))
        make_photo(older, sort_order=1, url="http://localhost:3002/media/b.jpg")
        make_photo(older, sort_order=0, url="http://localhost:3002/media/a.jpg")

        self.client.force_authenticate(user=self.claims)
        response = self.client.get("/api/offers/mine")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(set(body), {"data", "pagination"})
        self.assertEqual([o["name"] for o in body["data"]], ["Newer Withdrawn", "Older Draft"])
        self.assertEqual(
            [p["sortOrder"] for p in body["data"][1]["photos"]],
            [0, 1],
        )

    def test_includes_legacy_rows_stored_under_shop_id(self):
        make_offer(
            self.shop,
            self.category,
            name="Legacy Row",
            merchant_id=self.shop.id,
        )
        self.client.force_authenticate(user=self.claims)
        names = [o["name"] for o in self.client.get("/api/offers/mine").json()["data"]]
        self.assertEqual(names, ["Legacy Row"])

    def test_pagination_defaults_and_slicing(self):
        for i in range(3):
            offer = make_offer(self.shop, self.category, name=f"Offer {i}")
            type(offer).objects.filter(pk=offer.pk).update(
                created_at=timezone.now() - timedelta(minutes=10 - i)
            )

        self.client.force_authenticate(user=self.claims)
        body = self.client.get("/api/offers/mine?page=2&limit=2").json()
        self.assertEqual([o["name"] for o in body["data"]], ["Offer 0"])
        self.assertEqual(
            body["pagination"],
            {
                "page": 2,
                "limit": 2,
                "total": 3,
                "totalPages": 2,
                "hasNext": False,
                "hasPrev": True,
            },
        )
