"""POST /api/offers — merchant guard, validation and business rules."""

from __future__ import annotations

from datetime import timedelta

from django.utils import timezone
from rest_framework.test import APITestCase

from catalogue.models import Offer
from common.algiers import ALGIERS

from .api_helpers import (
    OTHER_SHOP_ID,
    assert_error,
    future,
    make_category,
    make_shop,
    merchant_claims,
    past,
)


def iso(value):
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")


class CreateOfferTests(APITestCase):
    def setUp(self):
        self.category = make_category()
        self.shop = make_shop()
        self.claims = merchant_claims()
        self.payload = {
            "shopId": self.shop.id,
            "categoryId": self.category.id,
            "name": "Croissants artisanaux",
            "description": "Délicieux croissants pur beurre préparés le matin.",
            "productType": "FRESH",
            "sameDayExpiry": False,
            "originalPrice": 400,
            "discountedPrice": 200,
            "quantityAvailable": 5,
            "expiresAt": iso(future(1)),
            "productExpiryDate": iso(future(2)),
        }

    def create(self, **overrides):
        payload = {**self.payload, **overrides}
        return self.client.post("/api/offers", payload, format="json")

    def test_creates_draft_offer_with_expected_values(self):
        self.client.force_authenticate(user=self.claims)
        response = self.create()

        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(set(body), {"data"})
        data = body["data"]
        self.assertEqual(data["status"], "DRAFT")
        self.assertEqual(data["merchantId"], self.claims.sub)
        self.assertEqual(data["shopId"], self.shop.id)
        self.assertEqual(data["categoryId"], self.category.id)
        self.assertEqual(data["discountPercent"], 50)
        self.assertEqual(data["quantityAvailable"], 5)
        self.assertEqual(data["quantityInitial"], 5)
        self.assertIsNone(data["datePhotoUrl"])
        self.assertIsNone(data["publishedAt"])
        self.assertEqual(data["photos"], [])
        self.assertEqual(data["category"]["slug"], "bakeries")
        self.assertEqual(data["shop"]["id"], self.shop.id)

        offer = Offer.objects.get(pk=data["id"])
        self.assertEqual(offer.merchant_id, self.claims.sub)
        self.assertEqual(offer.status, "DRAFT")

    def test_same_day_expiry_defaults_to_false(self):
        self.client.force_authenticate(user=self.claims)
        payload = dict(self.payload)
        payload.pop("sameDayExpiry")

        response = self.client.post("/api/offers", payload, format="json")
        self.assertEqual(response.status_code, 201, response.content)
        self.assertFalse(response.json()["data"]["sameDayExpiry"])

    def test_discount_rounds_like_javascript(self):
        self.client.force_authenticate(user=self.claims)
        # (1 - 250/650) * 100 = 61.538... -> 62, like the Node seed example.
        response = self.create(originalPrice=650, discountedPrice=250)
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["data"]["discountPercent"], 62)

    def test_missing_token_returns_401(self):
        assert_error(
            self,
            self.create(),
            401,
            "UNAUTHORIZED",
            "Authentication token required.",
        )

    def test_wrong_role_returns_403(self):
        self.client.force_authenticate(
            user=merchant_claims(role="CUSTOMER", merchant_status=None)
        )
        assert_error(
            self,
            self.create(),
            403,
            "FORBIDDEN",
            "Role 'CUSTOMER' cannot access this resource.",
        )

    def test_unverified_email_is_rejected(self):
        self.client.force_authenticate(
            user=merchant_claims(email_verified=False)
        )
        assert_error(
            self,
            self.create(),
            403,
            "FORBIDDEN",
            "Email address must be verified to perform this action.",
        )

    def test_pending_merchant_is_rejected(self):
        self.client.force_authenticate(
            user=merchant_claims(merchant_status="PENDING")
        )
        assert_error(
            self,
            self.create(),
            403,
            "FORBIDDEN",
            "Your merchant account must be approved to perform this action.",
        )

    def test_suspended_merchant_is_rejected(self):
        self.client.force_authenticate(
            user=merchant_claims(merchant_status="SUSPENDED")
        )
        assert_error(
            self,
            self.create(),
            403,
            "FORBIDDEN",
            "Your account has been suspended. You cannot publish offers.",
        )

    def test_merchant_without_shop_claim_is_rejected_before_validation(self):
        self.client.force_authenticate(user=merchant_claims(shop_id=None))
        response = self.client.post("/api/offers", {}, format="json")
        assert_error(
            self,
            response,
            403,
            "FORBIDDEN",
            "Only merchants with a registered shop can perform this action.",
        )

    def test_validation_error_uses_zod_flatten_shape(self):
        self.client.force_authenticate(user=self.claims)
        response = self.client.post("/api/offers", {}, format="json")

        body = assert_error(
            self, response, 400, "BAD_REQUEST", "Validation failed"
        )
        issues = body["error"]["details"]["issues"]
        self.assertEqual(issues["formErrors"], [])
        self.assertEqual(
            set(issues["fieldErrors"]),
            {
                "shopId",
                "categoryId",
                "name",
                "description",
                "productType",
                "originalPrice",
                "discountedPrice",
                "quantityAvailable",
                "expiresAt",
                "productExpiryDate",
            },
        )
        for messages in issues["fieldErrors"].values():
            self.assertEqual(messages, ["Required"])

    def test_validation_messages_mirror_zod(self):
        self.client.force_authenticate(user=self.claims)
        response = self.create(
            shopId="not-a-uuid",
            name="ab",
            originalPrice="400",
            quantityAvailable=1.5,
            sameDayExpiry="false",
            expiresAt="2026-12-07",
        )
        body = assert_error(self, response, 400, "BAD_REQUEST")
        fields = body["error"]["details"]["issues"]["fieldErrors"]

        self.assertEqual(fields["shopId"], ["Invalid uuid"])
        self.assertEqual(
            fields["name"], ["String must contain at least 3 character(s)"]
        )
        self.assertEqual(
            fields["originalPrice"], ["Expected number, received string"]
        )
        self.assertEqual(
            fields["quantityAvailable"], ["Expected integer, received float"]
        )
        self.assertEqual(
            fields["sameDayExpiry"], ["Expected boolean, received string"]
        )
        self.assertEqual(fields["expiresAt"], ["Invalid datetime"])

    def test_unknown_fields_are_ignored(self):
        self.client.force_authenticate(user=self.claims)
        response = self.create(unknownField="ignored")
        self.assertEqual(response.status_code, 201, response.content)

    def test_discounted_price_must_be_strictly_lower(self):
        self.client.force_authenticate(user=self.claims)
        for discounted in (400, 500):
            with self.subTest(discounted=discounted):
                assert_error(
                    self,
                    self.create(originalPrice=400, discountedPrice=discounted),
                    400,
                    "BAD_REQUEST",
                    "Discounted price must be strictly lower than the original price.",
                )

    def test_prices_must_be_positive(self):
        self.client.force_authenticate(user=self.claims)
        response = self.create(originalPrice=0)
        fields = assert_error(self, response, 400, "BAD_REQUEST")["error"]["details"]["issues"]["fieldErrors"]
        self.assertEqual(fields["originalPrice"], ["Number must be greater than 0"])

    def test_product_expiry_cannot_be_in_the_past(self):
        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.create(productExpiryDate=iso(past(1)), expiresAt=iso(past(2))),
            400,
            "BAD_REQUEST",
            "Product expiry date cannot be in the past.",
        )

    def test_pickup_deadline_cannot_be_in_the_past(self):
        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.create(expiresAt=iso(past(1))),
            400,
            "BAD_REQUEST",
            "Pickup deadline cannot be in the past.",
        )

    def test_deadline_cannot_exceed_product_expiry(self):
        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.create(expiresAt=iso(future(3)), productExpiryDate=iso(future(2))),
            400,
            "BAD_REQUEST",
            "Pickup deadline cannot be after the product expiry date.",
        )

    def test_same_day_expiry_requires_same_algiers_calendar_day(self):
        self.client.force_authenticate(user=self.claims)
        response = self.create(
            sameDayExpiry=True,
            expiresAt=iso(future(1)),
            productExpiryDate=iso(future(2)),
        )
        body = assert_error(self, response, 400, "BAD_REQUEST")
        self.assertIn(
            "must fall on the exact same calendar day in Algeria",
            body["error"]["message"],
        )

    def test_same_day_expiry_accepts_same_day(self):
        self.client.force_authenticate(user=self.claims)
        tomorrow_noon_algiers = (
            timezone.now()
            .astimezone(ALGIERS)
            .replace(hour=12, minute=0, second=0, microsecond=0)
            + timedelta(days=1)
        )
        deadline = tomorrow_noon_algiers
        expiry = tomorrow_noon_algiers + timedelta(hours=2)
        response = self.create(
            sameDayExpiry=True,
            expiresAt=iso(deadline),
            productExpiryDate=iso(expiry),
        )
        self.assertEqual(response.status_code, 201, response.content)

    def test_shop_must_belong_to_the_token_merchant_and_shop(self):
        self.client.force_authenticate(user=self.claims)
        other = make_shop(id=OTHER_SHOP_ID, merchant_id=self.claims.sub)
        assert_error(
            self,
            self.create(shopId=other.id),
            403,
            "FORBIDDEN",
            "You do not own this shop.",
        )

    def test_unknown_shop_returns_403(self):
        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.create(shopId="99999999-9999-4999-8999-999999999999"),
            403,
            "FORBIDDEN",
            "You do not own this shop.",
        )

    def test_inactive_shop_is_rejected(self):
        self.shop.status = "SUSPENDED"
        self.shop.save()
        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.create(),
            403,
            "FORBIDDEN",
            "This shop is not active.",
        )

    def test_invalid_category_is_rejected(self):
        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.create(categoryId="99999999-9999-4999-8999-999999999999"),
            400,
            "BAD_REQUEST",
            "Invalid category.",
        )

    def test_created_at_and_updated_at_are_iso_z(self):
        self.client.force_authenticate(user=self.claims)
        data = self.create().json()["data"]
        self.assertRegex(data["createdAt"], r"\.\d{3}Z$")
        self.assertRegex(data["updatedAt"], r"\.\d{3}Z$")
