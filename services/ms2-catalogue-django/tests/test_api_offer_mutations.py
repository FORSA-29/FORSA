"""PATCH/DELETE /api/offers/{id} and POST /submit & /withdraw endpoint tests."""

from __future__ import annotations

from datetime import timedelta
from unittest.mock import patch

from django.utils import timezone
from rest_framework.test import APITestCase

from catalogue.models import Offer
from common.algiers import ALGIERS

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


def iso(value):
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")


class UpdateOfferTests(APITestCase):
    def setUp(self):
        self.category = make_category()
        self.other_category = make_category(
            slug="fruits", name_fr="Fruits", name_ar="فواكه", sort_order=2
        )
        self.shop = make_shop()
        self.claims = merchant_claims()
        self.offer = make_offer(self.shop, self.category, status="DRAFT")
        self.url = f"/api/offers/{self.offer.id}"

    def test_auth_and_ownership_guards(self):
        assert_error(
            self,
            self.client.patch(self.url, {"name": "Updated Name"}, format="json"),
            401,
            "UNAUTHORIZED",
            "Authentication token required.",
        )

        self.client.force_authenticate(
            user=merchant_claims(sub=OTHER_MERCHANT_ID, shop_id=OTHER_SHOP_ID)
        )
        assert_error(
            self,
            self.client.patch(self.url, {"name": "Updated Name"}, format="json"),
            403,
            "FORBIDDEN",
            "You do not own this offer.",
        )

        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.client.patch("/api/offers/does-not-exist", {"name": "Updated"}, format="json"),
            404,
            "NOT_FOUND",
            "Offer not found.",
        )

    def test_ineligible_statuses_rejected_before_body_validation(self):
        self.client.force_authenticate(user=self.claims)
        for status in ("EXPIRED", "SOLD_OUT", "REJECTED", "WITHDRAWN"):
            with self.subTest(status=status):
                self.offer.status = status
                self.offer.save()
                # Deliberately invalid body to prove status check runs first (Node parity)
                assert_error(
                    self,
                    self.client.patch(self.url, {"originalPrice": "bad"}, format="json"),
                    400,
                    "BAD_REQUEST",
                    f"Cannot edit an offer with status '{status}'.",
                )

    def test_partial_update_recalculates_discount_and_validates_business_rules(self):
        self.client.force_authenticate(user=self.claims)

        response = self.client.patch(
            self.url,
            {
                "name": "Panier boulanger du soir",
                "discountedPrice": 250,
                "categoryId": self.other_category.id,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(data["name"], "Panier boulanger du soir")
        self.assertEqual(data["discountedPrice"], 250)
        self.assertEqual(data["discountPercent"], 75)
        self.assertEqual(data["categoryId"], self.other_category.id)

        assert_error(
            self,
            self.client.patch(self.url, {"discountedPrice": 1200}, format="json"),
            400,
            "BAD_REQUEST",
            "Discounted price must be strictly lower than the original price.",
        )
        assert_error(
            self,
            self.client.patch(
                self.url,
                {"categoryId": "99999999-9999-4999-8999-999999999999"},
                format="json",
            ),
            400,
            "BAD_REQUEST",
            "Specified category does not exist.",
        )

        # Same-day timezone guard when switching sameDayExpiry=True
        tomorrow_noon = (
            timezone.now()
            .astimezone(ALGIERS)
            .replace(hour=12, minute=0, second=0, microsecond=0)
            + timedelta(days=1)
        )
        assert_error(
            self,
            self.client.patch(
                self.url,
                {
                    "sameDayExpiry": True,
                    "expiresAt": iso(tomorrow_noon),
                    "productExpiryDate": iso(tomorrow_noon + timedelta(days=1)),
                },
                format="json",
            ),
            400,
            "BAD_REQUEST",
        )

    def test_pending_verification_critical_edit_reverts_to_draft(self):
        self.offer.status = "PENDING_VERIFICATION"
        self.offer.verification_event_id = "evt-123"
        self.offer.save()
        self.client.force_authenticate(user=self.claims)

        # Non-critical edit keeps PENDING_VERIFICATION and correlation ID
        res_non_critical = self.client.patch(
            self.url, {"name": "Titre mis a jour"}, format="json"
        )
        self.assertEqual(res_non_critical.status_code, 200)
        self.assertEqual(res_non_critical.json()["data"]["status"], "PENDING_VERIFICATION")
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.verification_event_id, "evt-123")

        # Critical edit (productType / productExpiryDate / expiresAt) reverts to DRAFT
        res_critical = self.client.patch(
            self.url, {"productType": "PACKAGED"}, format="json"
        )
        self.assertEqual(res_critical.status_code, 200)
        self.assertEqual(res_critical.json()["data"]["status"], "DRAFT")
        self.offer.refresh_from_db()
        self.assertIsNone(self.offer.verification_event_id)

    @patch("catalogue.services.publish_event", return_value=True)
    def test_active_offer_critical_changes_trigger_reverification_or_draft(self, mock_publish):
        from common.values import iso_z

        self.offer.status = "ACTIVE"
        self.offer.date_photo_url = None
        self.offer.save()
        self.offer.refresh_from_db()
        self.client.force_authenticate(user=self.claims)

        # Sending identical canonical productExpiryDate leaves ACTIVE intact
        canonical_expiry = iso_z(self.offer.product_expiry_date)
        res_same = self.client.patch(
            self.url, {"productExpiryDate": canonical_expiry}, format="json"
        )
        self.assertEqual(res_same.status_code, 200)
        self.assertEqual(res_same.json()["data"]["status"], "ACTIVE")
        mock_publish.assert_not_called()

        # Switching FRESH -> PACKAGED without date_photo_url drops back to DRAFT (no event)
        res_need_photo = self.client.patch(
            self.url, {"productType": "PACKAGED"}, format="json"
        )
        self.assertEqual(res_need_photo.status_code, 200)
        self.assertEqual(res_need_photo.json()["data"]["status"], "DRAFT")
        mock_publish.assert_not_called()

        # Active with date photo changing productExpiryDate -> PENDING_VERIFICATION + event
        self.offer.status = "ACTIVE"
        self.offer.product_type = "PACKAGED"
        self.offer.date_photo_url = "http://localhost:3002/media/compressed_date_1.jpg"
        self.offer.save()

        new_expiry = future(3)
        res_reverify = self.client.patch(
            self.url, {"productExpiryDate": iso(new_expiry)}, format="json"
        )
        self.assertEqual(res_reverify.status_code, 200)
        self.assertEqual(res_reverify.json()["data"]["status"], "PENDING_VERIFICATION")
        mock_publish.assert_called_once()
        event = mock_publish.call_args[0][0]
        self.assertEqual(event["type"], "offer.needs_verification")
        self.assertEqual(event["payload"]["offerId"], self.offer.id)


class SubmitAndWithdrawTests(APITestCase):
    def setUp(self):
        self.category = make_category()
        self.shop = make_shop()
        self.claims = merchant_claims()
        self.offer = make_offer(self.shop, self.category, status="DRAFT")

    def test_submit_validation_guards(self):
        submit_url = f"/api/offers/{self.offer.id}/submit"
        assert_error(self, self.client.post(submit_url), 401, "UNAUTHORIZED")

        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.client.post(submit_url),
            400,
            "BAD_REQUEST",
            "At least one product photo must be uploaded before submitting.",
        )

        make_photo(self.offer)
        self.offer.product_type = "PACKAGED"
        self.offer.save()
        assert_error(
            self,
            self.client.post(submit_url),
            400,
            "BAD_REQUEST",
            "A date label photo is required for packaged products before submission.",
        )

        # Past deadline rejected
        self.offer.product_type = "FRESH"
        self.offer.expires_at = past(1)
        self.offer.save()
        assert_error(
            self,
            self.client.post(submit_url),
            400,
            "BAD_REQUEST",
            "Cannot submit an offer whose pickup deadline or product expiry date has passed.",
        )

        # Non-submittable statuses rejected
        self.offer.expires_at = future(1)
        for bad_status in ("ACTIVE", "PENDING_VERIFICATION", "WITHDRAWN", "EXPIRED"):
            self.offer.status = bad_status
            self.offer.save()
            assert_error(
                self,
                self.client.post(submit_url),
                400,
                "BAD_REQUEST",
                f"Offer cannot be submitted from status '{bad_status}'.",
            )

    @patch("catalogue.services.publish_event", return_value=True)
    def test_submit_fresh_succeeds_and_publishes_verification_event(self, mock_publish):
        make_photo(self.offer)
        self.offer.status = "REJECTED"
        self.offer.rejection_reason = "Old rejection reason"
        self.offer.save()

        self.client.force_authenticate(user=self.claims)
        response = self.client.post(f"/api/offers/{self.offer.id}/submit")
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(data["status"], "PENDING_VERIFICATION")
        self.assertIsNone(data["rejectionReason"])

        self.offer.refresh_from_db()
        self.assertIsNotNone(self.offer.verification_event_id)
        mock_publish.assert_called_once()
        event = mock_publish.call_args[0][0]
        self.assertEqual(event["type"], "offer.needs_verification")
        self.assertEqual(event["eventId"], self.offer.verification_event_id)
        self.assertEqual(event["payload"]["verificationEventId"], self.offer.verification_event_id)
        self.assertTrue(event["payload"]["freshnessInspectionNeeded"])

    @patch("catalogue.services.publish_event", return_value=False)
    def test_submit_rolls_back_when_broker_publish_fails(self, mock_publish):
        make_photo(self.offer)
        self.client.force_authenticate(user=self.claims)

        assert_error(
            self,
            self.client.post(f"/api/offers/{self.offer.id}/submit"),
            500,
            "INTERNAL_ERROR",
            "Unable to submit offer for verification due to messaging broker unavailability. Please try again.",
        )
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.status, "DRAFT")
        self.assertIsNone(self.offer.verification_event_id)

    @patch("catalogue.services.publish_event", return_value=True)
    def test_withdraw_and_delete_behavior(self, mock_publish):
        withdraw_url = f"/api/offers/{self.offer.id}/withdraw"
        delete_url = f"/api/offers/{self.offer.id}"

        self.client.force_authenticate(user=self.claims)

        # POST /withdraw returns 200 {"data": ...} and sets WITHDRAWN
        self.offer.status = "PENDING_VERIFICATION"
        self.offer.verification_event_id = "evt-pending"
        self.offer.save()
        res_withdraw = self.client.post(withdraw_url)
        self.assertEqual(res_withdraw.status_code, 200, res_withdraw.content)
        self.assertEqual(res_withdraw.json()["data"]["status"], "WITHDRAWN")
        self.offer.refresh_from_db()
        self.assertIsNone(self.offer.verification_event_id)
        self.assertEqual(mock_publish.call_args[0][0]["type"], "offer.withdrawn")

        # Already withdrawn -> 409 CONFLICT on both /withdraw and DELETE
        assert_error(self, self.client.post(withdraw_url), 409, "CONFLICT", "Offer is already withdrawn.")
        assert_error(self, self.client.delete(delete_url), 409, "CONFLICT", "Offer is already withdrawn.")

        # EXPIRED / SOLD_OUT -> 400 BAD_REQUEST
        for bad_status in ("EXPIRED", "SOLD_OUT"):
            self.offer.status = bad_status
            self.offer.save()
            assert_error(
                self,
                self.client.delete(delete_url),
                400,
                "BAD_REQUEST",
                f"Cannot withdraw an offer with status '{bad_status}'.",
            )

        # DELETE on ACTIVE offer returns 204 empty body + publishes offer.withdrawn
        mock_publish.reset_mock()
        self.offer.status = "ACTIVE"
        self.offer.save()
        res_delete = self.client.delete(delete_url)
        self.assertEqual(res_delete.status_code, 204)
        self.assertEqual(res_delete.content, b"")
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.status, "WITHDRAWN")
        mock_publish.assert_called_once()
        self.assertEqual(mock_publish.call_args[0][0]["type"], "offer.withdrawn")

    @patch("catalogue.services.publish_event", return_value=True)
    def test_submit_auto_publishes_when_ms4_ocr_matches_within_5s(self, mock_publish):
        make_photo(self.offer)
        self.offer.product_type = "PACKAGED"
        self.offer.date_photo_url = "https://ms2.test/media/date.jpg"
        self.offer.save()
        self.client.force_authenticate(user=self.claims)

        expected_date = self.offer.product_expiry_date.astimezone(ALGIERS).strftime("%Y-%m-%d")

        def fake_ocr(event_payload):
            return {
                "eventType": "offer.date_verified",
                "payload": {
                    "offerId": self.offer.id,
                    "verificationEventId": event_payload["verificationEventId"],
                    "verified": True,
                    "verifiedDate": expected_date,
                },
            }

        with patch("catalogue.services._request_ms4_ocr_verification", side_effect=fake_ocr):
            res = self.client.post(f"/api/offers/{self.offer.id}/submit")

        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()["data"]["status"], "ACTIVE")

    @patch("catalogue.services.publish_event", return_value=True)
    def test_internal_verification_decision_publishes_pending_offer(self, mock_publish):
        from django.conf import settings

        self.offer.status = "PENDING_VERIFICATION"
        self.offer.verification_event_id = "verif-sync-1"
        self.offer.product_type = "PACKAGED"
        self.offer.save()

        headers = {"HTTP_X_INTERNAL_API_KEY": settings.INTERNAL_API_KEY}
        pending_res = self.client.get("/internal/offers/pending-verification", **headers)
        self.assertEqual(pending_res.status_code, 200)
        pending_ids = [item["offerId"] for item in pending_res.json()["data"]]
        self.assertIn(self.offer.id, pending_ids)

        expected_date = self.offer.product_expiry_date.astimezone(ALGIERS).strftime("%Y-%m-%d")
        decision_res = self.client.post(
            f"/internal/offers/{self.offer.id}/verification-decision",
            {
                "type": "offer.date_verified",
                "payload": {
                    "offerId": self.offer.id,
                    "verificationEventId": "verif-sync-1",
                    "verified": True,
                    "verifiedDate": expected_date,
                    "manualApproval": True,
                },
            },
            format="json",
            **headers,
        )
        self.assertEqual(decision_res.status_code, 200, decision_res.content)
        self.assertTrue(decision_res.json()["data"]["applied"])
        self.assertEqual(decision_res.json()["data"]["offer"]["status"], "ACTIVE")

    def test_media_serves_from_stored_media_fallback_when_disk_cleared(self) -> None:
        import tempfile
        from django.test import override_settings
        from catalogue.models import StoredMedia

        StoredMedia.objects.create(
            filename="ephemeral-photo.jpg",
            mime_type="image/jpeg",
            content=b"\xff\xd8\xff\xe0TESTJPEG",
        )
        with tempfile.TemporaryDirectory() as tmp_dir, override_settings(MEDIA_ROOT=tmp_dir):
            resp = self.client.get("/media/ephemeral-photo.jpg")
        self.assertEqual(resp.status_code, 200)
        body = b"".join(resp.streaming_content) if getattr(resp, "streaming", False) else resp.content
        self.assertEqual(body, b"\xff\xd8\xff\xe0TESTJPEG")
        self.assertEqual(resp["Cross-Origin-Resource-Policy"], "cross-origin")
