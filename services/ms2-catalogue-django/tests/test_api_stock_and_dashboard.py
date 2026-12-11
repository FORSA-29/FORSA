"""POST /api/offers/{id}/stock-adjustment and GET /api/merchant/dashboard tests."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.utils import timezone
from rest_framework.test import APITestCase

from inventory.models import MovementType, StockMovement

from .api_helpers import (
    OTHER_MERCHANT_ID,
    OTHER_SHOP_ID,
    assert_error,
    future,
    make_category,
    make_offer,
    make_photo,
    make_shop,
    merchant_claims,
    past,
)


class StockAdjustmentEndpointTests(APITestCase):
    def setUp(self):
        self.category = make_category()
        self.shop = make_shop()
        self.claims = merchant_claims()
        self.offer = make_offer(
            self.shop,
            self.category,
            quantity_available=5,
            quantity_initial=5,
            status="ACTIVE",
        )
        self.url = f"/api/offers/{self.offer.id}/stock-adjustment"

    def test_auth_and_serializer_validation_before_lookup(self):
        assert_error(
            self,
            self.client.post(self.url, {"quantityDelta": 1, "reason": "Restock"}, format="json"),
            401,
            "UNAUTHORIZED",
        )

        self.client.force_authenticate(user=self.claims)
        # Missing reason -> 400 even before checking offer existence
        assert_error(
            self,
            self.client.post("/api/offers/does-not-exist/stock-adjustment", {"quantityDelta": 1}, format="json"),
            400,
            "BAD_REQUEST",
            "Validation failed",
        )
        # Both quantityDelta and newQuantity -> 400
        body = assert_error(
            self,
            self.client.post(
                self.url,
                {"quantityDelta": 1, "newQuantity": 4, "reason": "Restocked shelf"},
                format="json",
            ),
            400,
            "BAD_REQUEST",
            "Validation failed",
        )
        self.assertIn(
            "Provide exactly one of quantityDelta or newQuantity, not both or neither.",
            body["error"]["details"]["issues"]["formErrors"],
        )

    def test_ownership_not_found_and_status_guards(self):
        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.client.post(
                "/api/offers/missing-id/stock-adjustment",
                {"quantityDelta": 2, "reason": "Restocked"},
                format="json",
            ),
            404,
            "NOT_FOUND",
            "Offer not found.",
        )

        self.client.force_authenticate(
            user=merchant_claims(sub=OTHER_MERCHANT_ID, shop_id=OTHER_SHOP_ID)
        )
        assert_error(
            self,
            self.client.post(
                self.url,
                {"quantityDelta": 2, "reason": "Restocked"},
                format="json",
            ),
            403,
            "FORBIDDEN",
            "You do not own this offer.",
        )

        self.client.force_authenticate(user=self.claims)
        for bad_status in ("EXPIRED", "REJECTED", "HIDDEN", "WITHDRAWN"):
            self.offer.status = bad_status
            self.offer.save()
            assert_error(
                self,
                self.client.post(
                    self.url,
                    {"quantityDelta": 2, "reason": "Restocked"},
                    format="json",
                ),
                400,
                "BAD_REQUEST",
                f"Cannot adjust stock for an offer with status '{bad_status}'.",
            )

    def test_zero_change_and_negative_stock_rejected(self):
        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.client.post(
                self.url,
                {"quantityDelta": 0, "reason": "No actual change"},
                format="json",
            ),
            400,
            "BAD_REQUEST",
            "Stock adjustment must result in a change to available quantity.",
        )
        assert_error(
            self,
            self.client.post(
                self.url,
                {"quantityDelta": -10, "reason": "Count correction"},
                format="json",
            ),
            400,
            "BAD_REQUEST",
            "Adjusted quantity cannot be negative.",
        )

    @patch("catalogue.services.publish_event", return_value=True)
    def test_recalculates_quantity_initial_records_movement_and_handles_sold_out_reactivation(
        self, mock_publish
    ):
        # Simulate 4 reserved items, 1 released, 1 picked up -> outstanding = 2.
        StockMovement.objects.create(
            offer=self.offer,
            reservation_id="res-1",
            movement_type=MovementType.RESERVE,
            quantity=4,
        )
        StockMovement.objects.create(
            offer=self.offer,
            reservation_id="res-1",
            movement_type=MovementType.RELEASE,
            quantity=1,
        )
        StockMovement.objects.create(
            offer=self.offer,
            reservation_id="res-2",
            movement_type=MovementType.PICKUP,
            quantity=1,
        )

        self.client.force_authenticate(user=self.claims)

        # Increase by delta +3 -> available=8, initial=8+2=10
        res_up = self.client.post(
            self.url,
            {"quantityDelta": 3, "reason": "Extra fresh trays"},
            format="json",
        )
        self.assertEqual(res_up.status_code, 200, res_up.content)
        data_up = res_up.json()["data"]
        self.assertEqual(data_up["quantityAvailable"], 8)
        self.assertEqual(data_up["quantityInitial"], 10)
        self.assertEqual(data_up["status"], "ACTIVE")
        mock_publish.assert_not_called()

        # Reduce via newQuantity=0 -> SOLD_OUT + offer.sold_out event, initial=0+2=2
        res_zero = self.client.post(
            self.url,
            {"newQuantity": 0, "reason": "Damaged bags discarded"},
            format="json",
        )
        self.assertEqual(res_zero.status_code, 200, res_zero.content)
        data_zero = res_zero.json()["data"]
        self.assertEqual(data_zero["quantityAvailable"], 0)
        self.assertEqual(data_zero["quantityInitial"], 2)
        self.assertEqual(data_zero["status"], "SOLD_OUT")
        mock_publish.assert_called_once()
        self.assertEqual(mock_publish.call_args[0][0]["type"], "offer.sold_out")

        # Restock from SOLD_OUT -> ACTIVE when shop active and dates future
        res_restock = self.client.post(
            self.url,
            {"quantityDelta": 4, "reason": "New stock arrived"},
            format="json",
        )
        self.assertEqual(res_restock.status_code, 200, res_restock.content)
        self.assertEqual(res_restock.json()["data"]["status"], "ACTIVE")
        self.assertEqual(res_restock.json()["data"]["quantityInitial"], 6)

        adjustments = StockMovement.objects.filter(
            offer=self.offer, movement_type=MovementType.ADJUSTMENT
        ).order_by("created_at")
        self.assertEqual([m.quantity for m in adjustments], [3, 8, 4])

    def test_sold_out_does_not_reactivate_when_expired_or_shop_inactive(self):
        self.offer.status = "SOLD_OUT"
        self.offer.quantity_available = 0
        self.offer.expires_at = past(1)
        self.offer.save()

        self.client.force_authenticate(user=self.claims)
        res = self.client.post(
            self.url,
            {"newQuantity": 3, "reason": "Late restock"},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["data"]["status"], "SOLD_OUT")


class MerchantDashboardEndpointTests(APITestCase):
    def setUp(self):
        self.category = make_category()
        self.shop = make_shop()
        self.claims = merchant_claims()
        self.url = "/api/merchant/dashboard"

    def test_auth_and_role_messages(self):
        assert_error(self, self.client.get(self.url), 401, "UNAUTHORIZED")

        for role in ("CUSTOMER", "ADMIN"):
            with self.subTest(role=role):
                self.client.force_authenticate(
                    user=merchant_claims(role=role, merchant_status=None)
                )
                assert_error(
                    self,
                    self.client.get(self.url),
                    403,
                    "FORBIDDEN",
                    f"Role '{role}' cannot access this resource.",
                )

    def test_dashboard_exact_json_shape_and_aggregations(self):
        active = make_offer(
            self.shop,
            self.category,
            name="Active Offer",
            status="ACTIVE",
            discounted_price=Decimal("350.00"),
            discount_percent=65,
        )
        make_photo(active, sort_order=1, url="http://localhost:3002/media/second.jpg")
        make_photo(active, sort_order=0, url="http://localhost:3002/media/primary.jpg")

        make_offer(self.shop, self.category, name="Draft Offer", status="DRAFT")
        make_offer(self.shop, self.category, name="Expired Offer", status="EXPIRED")
        make_offer(
            self.shop, self.category, name="Pending Offer", status="PENDING_VERIFICATION"
        )
        make_offer(self.shop, self.category, name="Sold Out Offer", status="SOLD_OUT")
        make_offer(self.shop, self.category, name="Hidden Offer", status="HIDDEN")
        make_offer(
            self.shop,
            self.category,
            name="Legacy Withdrawn",
            status="WITHDRAWN",
            merchant_id=self.shop.id,
        )

        # Other merchant's offer must be excluded
        other_shop = make_shop(id=OTHER_SHOP_ID, merchant_id=OTHER_MERCHANT_ID)
        other_offer = make_offer(other_shop, self.category, name="Other", status="ACTIVE")

        # Stock movements: reserved=7, released=2, pickups=2 (2 movements of qty 1) -> outstanding=3
        StockMovement.objects.create(
            offer=active, reservation_id="r1", movement_type=MovementType.RESERVE, quantity=5
        )
        StockMovement.objects.create(
            offer=active, reservation_id="r2", movement_type=MovementType.RESERVE, quantity=2
        )
        StockMovement.objects.create(
            offer=active, reservation_id="r1", movement_type=MovementType.RELEASE, quantity=2
        )
        StockMovement.objects.create(
            offer=active, reservation_id="r3", movement_type=MovementType.PICKUP, quantity=1
        )
        StockMovement.objects.create(
            offer=active, reservation_id="r4", movement_type=MovementType.PICKUP, quantity=1
        )
        StockMovement.objects.create(
            offer=other_offer, reservation_id="r5", movement_type=MovementType.PICKUP, quantity=9
        )

        # Ensure `active` is most recently updated so we test thumbnailUrl cleanly
        type(active).objects.filter(pk=active.pk).update(
            updated_at=timezone.now() + timedelta(seconds=10)
        )

        self.client.force_authenticate(user=self.claims)
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(set(body), {"data"})
        data = body["data"]
        self.assertEqual(set(data), {"stats", "recentOffers", "shops"})

        self.assertEqual(
            data["stats"],
            {
                "totalOffers": 7,
                "activeOffers": 1,
                "expiredOffers": 1,
                "pendingVerification": 1,
                "soldOutOffers": 1,
                "hiddenOffers": 1,
                "withdrawnOffers": 1,
                "reservedProducts": 3,
                "pickups": 2,
                "reviews": 0,
            },
        )
        self.assertEqual(len(data["recentOffers"]), 5)
        top = data["recentOffers"][0]
        self.assertEqual(
            set(top),
            {
                "id",
                "name",
                "status",
                "productType",
                "sameDayExpiry",
                "discountedPrice",
                "discountPercent",
                "expiresAt",
                "updatedAt",
                "category",
                "thumbnailUrl",
            },
        )
        self.assertEqual(top["id"], active.id)
        self.assertEqual(top["discountedPrice"], 350)
        self.assertEqual(top["thumbnailUrl"], "http://localhost:3002/media/primary.jpg")
        self.assertEqual(set(top["category"]), {"nameFr", "icon"})

        self.assertEqual(len(data["shops"]), 1)
        self.assertEqual(
            data["shops"][0],
            {
                "id": self.shop.id,
                "name": self.shop.name,
                "address": self.shop.address,
                "averageRating": 4.5,
                "salesCount": 10,
                "status": "ACTIVE",
            },
        )
