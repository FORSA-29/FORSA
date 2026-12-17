"""MS4 Django API contract tests (Node parity).

Covers: health shape, reviews (eligibility, duplicate), reports
(threshold auto-suspension at 5 distinct customers), admin moderation,
and OCR date-check guard rails.
"""

from __future__ import annotations

from unittest.mock import patch

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from trust.models import (
    DateCheck,
    DateCheckResult,
    DateCheckStatus,
    Report,
    Review,
    Sanction,
    SanctionType,
    VerificationRequest,
    VerificationStatus,
)

from .api_helpers import (
    ADMIN_ID,
    SHOP_ID,
    admin_claims,
    customer_claims,
    make_picked_up_reservation,
    make_verification_request,
    merchant_claims,
)


class TrustApiTestCase(TestCase):
    def setUp(self):
        self.client = APIClient()
        # Events must never reach a real broker during tests.
        for target in (
            "trust.views.publish_trust_event",
            "trust.admin_views.publish_trust_event",
            "trust.moderation.publish_trust_event",
            "messaging.consumers.publish_trust_event",
        ):
            patcher = patch(target)
            patcher.start()
            self.addCleanup(patcher.stop)


class HealthTests(TrustApiTestCase):
    def test_health_node_shape(self):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["status"], "UP")
        self.assertEqual(payload["service"], "ms4-trust")
        self.assertIn("rabbitmqConnected", payload)
        self.assertIn("timestamp", payload)

    def test_health_live(self):
        response = self.client.get("/health/live")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "alive"})


class ReviewTests(TrustApiTestCase):
    def test_create_review_requires_pickup(self):
        make_verification_request()
        self.client.force_authenticate(user=customer_claims())
        response = self.client.post(
            "/api/reviews",
            {"shopId": SHOP_ID, "rating": 5, "comment": "Excellent"},
            format="json",
        )
        self.assertEqual(response.status_code, 403, response.content)

    def test_create_review_and_public_listing(self):
        make_verification_request()
        make_picked_up_reservation()
        self.client.force_authenticate(user=customer_claims())

        response = self.client.post(
            "/api/reviews",
            {"shopId": SHOP_ID, "rating": 5, "comment": "Produits frais"},
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.content)
        payload = response.json()
        self.assertEqual(payload["review"]["rating"], 5)
        self.assertEqual(payload["review"]["displayName"], "Karim B.")
        self.assertEqual(payload["summary"]["totalReviews"], 1)
        self.assertEqual(payload["summary"]["averageRating"], 5)

        # One review per picked-up reservation.
        duplicate = self.client.post(
            "/api/reviews",
            {"shopId": SHOP_ID, "rating": 4},
            format="json",
        )
        self.assertEqual(duplicate.status_code, 409, duplicate.content)

        # Public listing (no auth) with masked display name.
        public = APIClient().get(f"/api/reviews?shopId={SHOP_ID}")
        self.assertEqual(public.status_code, 200, public.content)
        listing = public.json()
        self.assertEqual(listing["pagination"]["total"], 1)
        self.assertEqual(listing["reviews"][0]["displayName"], "Karim B.")

        # Eligibility now exhausted for this reservation.
        eligibility = self.client.get(f"/api/reviews/eligibility?shopId={SHOP_ID}")
        self.assertEqual(eligibility.status_code, 200)
        self.assertFalse(eligibility.json()["canReview"])

    def test_one_review_per_article_not_per_shop(self):
        # Deux articles achetés dans la même boutique = deux réservations
        # retirées : chacune peut recevoir son propre avis.
        make_verification_request()
        make_picked_up_reservation(reservation_id="resa-article-1", offer_id="off-1")
        make_picked_up_reservation(reservation_id="resa-article-2", offer_id="off-2")
        self.client.force_authenticate(user=customer_claims())

        first = self.client.post(
            "/api/reviews",
            {
                "shopId": SHOP_ID,
                "reservationId": "resa-article-1",
                "offerId": "off-1",
                "rating": 5,
                "comment": "Lait frais",
            },
            format="json",
        )
        self.assertEqual(first.status_code, 201, first.content)

        # L’article 1 est commenté, l’article 2 reste commentable.
        scoped_done = self.client.get(
            f"/api/reviews/eligibility?shopId={SHOP_ID}&reservationId=resa-article-1"
        )
        self.assertEqual(scoped_done.status_code, 200, scoped_done.content)
        self.assertTrue(scoped_done.json()["hasPickedUp"])
        self.assertFalse(scoped_done.json()["canReview"])
        self.assertEqual(scoped_done.json()["reviewedReservationIds"], ["resa-article-1"])

        scoped_todo = self.client.get(
            f"/api/reviews/eligibility?shopId={SHOP_ID}&reservationId=resa-article-2"
        )
        self.assertEqual(scoped_todo.status_code, 200, scoped_todo.content)
        self.assertTrue(scoped_todo.json()["canReview"])
        self.assertEqual(scoped_todo.json()["eligibleReservationIds"], ["resa-article-2"])

        second = self.client.post(
            "/api/reviews",
            {
                "shopId": SHOP_ID,
                "reservationId": "resa-article-2",
                "offerId": "off-2",
                "rating": 4,
                "comment": "Bon produit",
            },
            format="json",
        )
        self.assertEqual(second.status_code, 201, second.content)
        # Le résumé renvoyé est celui de l'article commenté (offerId fourni) ;
        # le total boutique reste visible via le listing sans offerId.
        self.assertEqual(second.json()["summary"]["offerId"], "off-2")
        self.assertEqual(second.json()["summary"]["totalReviews"], 1)
        self.assertEqual(second.json()["summary"]["averageRating"], 4)
        shop_listing = APIClient().get(f"/api/reviews?shopId={SHOP_ID}")
        self.assertEqual(shop_listing.json()["summary"]["totalReviews"], 2)

    def test_offer_scoped_listing_eligibility_and_mismatch(self):
        # Page article : seuls les avis de CET article s'affichent, et avoir
        # commenté un autre article du même commerçant ne bloque pas celui-ci.
        make_verification_request()
        make_picked_up_reservation(reservation_id="resa-off-a", offer_id="off-a")
        make_picked_up_reservation(reservation_id="resa-off-b", offer_id="off-b")
        self.client.force_authenticate(user=customer_claims())

        # Mauvaise correspondance : réservation de l'article B, offerId A.
        mismatch = self.client.post(
            "/api/reviews",
            {
                "shopId": SHOP_ID,
                "offerId": "off-a",
                "reservationId": "resa-off-b",
                "rating": 5,
                "comment": "Mauvais article",
            },
            format="json",
        )
        self.assertEqual(mismatch.status_code, 403, mismatch.content)

        # Avis sur l'article A uniquement.
        first = self.client.post(
            "/api/reviews",
            {
                "shopId": SHOP_ID,
                "offerId": "off-a",
                "reservationId": "resa-off-a",
                "rating": 2,
                "comment": "Produit frais",
            },
            format="json",
        )
        self.assertEqual(first.status_code, 201, first.content)
        payload = first.json()
        self.assertEqual(payload["review"]["offerId"], "off-a")
        self.assertEqual(payload["summary"]["offerId"], "off-a")
        self.assertEqual(payload["summary"]["totalReviews"], 1)
        self.assertEqual(payload["summary"]["averageRating"], 2)

        # Éligibilité scopée par article (offerId).
        elig_a = self.client.get(
            f"/api/reviews/eligibility?shopId={SHOP_ID}&offerId=off-a"
        )
        self.assertEqual(elig_a.status_code, 200, elig_a.content)
        self.assertTrue(elig_a.json()["hasPickedUp"])
        self.assertFalse(elig_a.json()["canReview"])
        self.assertEqual(elig_a.json()["eligibleReservationIds"], [])

        elig_b = self.client.get(
            f"/api/reviews/eligibility?shopId={SHOP_ID}&offerId=off-b"
        )
        self.assertEqual(elig_b.status_code, 200, elig_b.content)
        self.assertTrue(elig_b.json()["hasPickedUp"])
        self.assertTrue(elig_b.json()["canReview"])
        self.assertEqual(elig_b.json()["eligibleReservationIds"], ["resa-off-b"])

        # Listing filtré par article vs listing boutique (inchangé).
        public_a = APIClient().get(f"/api/reviews?shopId={SHOP_ID}&offerId=off-a")
        self.assertEqual(public_a.json()["pagination"]["total"], 1)
        self.assertEqual(public_a.json()["reviews"][0]["comment"], "Produit frais")
        self.assertEqual(public_a.json()["summary"]["offerId"], "off-a")
        self.assertEqual(public_a.json()["summary"]["totalReviews"], 1)
        self.assertEqual(public_a.json()["summary"]["averageRating"], 2)

        public_b = APIClient().get(f"/api/reviews?shopId={SHOP_ID}&offerId=off-b")
        self.assertEqual(public_b.json()["pagination"]["total"], 0)
        self.assertEqual(public_b.json()["reviews"], [])

        public_shop = APIClient().get(f"/api/reviews?shopId={SHOP_ID}")
        self.assertEqual(public_shop.json()["pagination"]["total"], 1)
        self.assertNotIn("offerId", public_shop.json()["summary"])

    def test_create_review_validation(self):
        make_verification_request()
        make_picked_up_reservation()
        self.client.force_authenticate(user=customer_claims())
        response = self.client.post(
            "/api/reviews",
            {"shopId": SHOP_ID, "rating": 9},
            format="json",
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_create_review_anonymous_is_401(self):
        response = APIClient().post(
            "/api/reviews", {"shopId": SHOP_ID, "rating": 5}, format="json"
        )
        self.assertEqual(response.status_code, 401, response.content)

    def test_merchant_sees_own_reviews(self):
        make_verification_request()
        make_picked_up_reservation()
        self.client.force_authenticate(user=customer_claims())
        created = self.client.post(
            "/api/reviews", {"shopId": SHOP_ID, "rating": 4}, format="json"
        )
        self.assertEqual(created.status_code, 201, created.content)

        self.client.force_authenticate(user=merchant_claims())
        response = self.client.get("/api/reviews/merchant/mine")
        self.assertEqual(response.status_code, 200, response.content)
        payload = response.json()
        self.assertEqual(payload["shopId"], SHOP_ID)
        self.assertEqual(len(payload["reviews"]), 1)
        self.assertEqual(payload["breakdown"][1], {"stars": 4, "count": 1})


class ReportTests(TrustApiTestCase):
    DESCRIPTION = "Produit périmé trouvé dans le rayon frais."

    def _report_as(self, customer_id: str, reservation_id: str):
        self.client.force_authenticate(user=customer_claims(sub=customer_id))
        return self.client.post(
            "/api/reports",
            {
                "shopId": SHOP_ID,
                "reservationId": reservation_id,
                "reason": "EXPIRED_PRODUCT",
                "description": self.DESCRIPTION,
            },
            format="multipart",
        )

    def test_report_requires_pickup(self):
        make_verification_request()
        response = self._report_as("dev-customer-1", "resa-inconnue")
        self.assertEqual(response.status_code, 403, response.content)

    def test_auto_suspension_at_fifth_distinct_customer(self):
        make_verification_request()
        verification = VerificationRequest.objects.get(shop_id=SHOP_ID)

        last_payload = None
        for index in range(1, 6):
            customer_id = f"cust-{index}"
            make_picked_up_reservation(
                reservation_id=f"resa-{index}",
                customer_id=customer_id,
                customer_email=f"{customer_id}@test.local",
            )
            response = self._report_as(customer_id, f"resa-{index}")
            self.assertEqual(response.status_code, 201, response.content)
            last_payload = response.json()
            self.assertEqual(last_payload["distinctReportsCount"], index)
            self.assertEqual(last_payload["merchantAutoSuspended"], index == 5)

        verification.refresh_from_db()
        self.assertIsNotNone(verification.suspended_at)
        self.assertEqual(verification.suspension_reason, "THRESHOLD_EXCEEDED_5_REPORTS")

        sanction = Sanction.objects.get(target_id=SHOP_ID, type=SanctionType.MERCHANT_SUSPENSION)
        self.assertTrue(sanction.automatic)
        self.assertEqual(sanction.report_count, 5)
        self.assertEqual(Report.objects.filter(shop_id=SHOP_ID).count(), 5)

    def test_duplicate_open_report_is_conflict(self):
        make_verification_request()
        make_picked_up_reservation()
        first = self._report_as("dev-customer-1", "resa-test-1")
        self.assertEqual(first.status_code, 201, first.content)
        second = self._report_as("dev-customer-1", "resa-test-1")
        self.assertEqual(second.status_code, 409, second.content)


class AdminTests(TrustApiTestCase):
    def test_admin_routes_require_admin_role(self):
        self.client.force_authenticate(user=customer_claims())
        response = self.client.get("/api/admin/dashboard")
        self.assertEqual(response.status_code, 403, response.content)

        anonymous = APIClient().get("/api/admin/dashboard")
        self.assertEqual(anonymous.status_code, 401, anonymous.content)

    def test_dashboard_kpis(self):
        make_verification_request(status=VerificationStatus.PENDING)
        make_verification_request(
            shop_id="dev-shop-2", user_id="dev-merchant-2", status=VerificationStatus.APPROVED
        )
        Review.objects.create(
            reservation_id="resa-admin-1",
            customer_id="cust-x",
            customer_name="Test",
            shop_id="dev-shop-2",
            rating=5,
        )
        self.client.force_authenticate(user=admin_claims())
        response = self.client.get("/api/admin/dashboard")
        self.assertEqual(response.status_code, 200, response.content)
        kpis = response.json()["kpis"]
        self.assertEqual(kpis["pendingMerchants"], 1)
        self.assertEqual(kpis["approvedMerchants"], 1)
        self.assertEqual(kpis["totalReviews"], 1)
        self.assertEqual(kpis["suspensionThreshold"], 5)

    def test_approve_and_reject_merchant(self):
        make_verification_request(status=VerificationStatus.PENDING)
        self.client.force_authenticate(user=admin_claims())

        approved = self.client.post(f"/api/admin/merchants/{SHOP_ID}/approve", {}, format="json")
        self.assertEqual(approved.status_code, 200, approved.content)
        self.assertEqual(approved.json()["merchant"]["status"], "APPROVED")

        # A second approve on a non-pending dossier conflicts.
        again = self.client.post(f"/api/admin/merchants/{SHOP_ID}/approve", {}, format="json")
        self.assertEqual(again.status_code, 409, again.content)

    def test_reject_requires_reason(self):
        make_verification_request(status=VerificationStatus.PENDING)
        self.client.force_authenticate(user=admin_claims())
        response = self.client.post(
            f"/api/admin/merchants/{SHOP_ID}/reject",
            {"reason": "non"},
            format="json",
        )
        self.assertEqual(response.status_code, 400, response.content)

    def test_resolve_report(self):
        make_verification_request()
        report = Report.objects.create(
            shop_id=SHOP_ID,
            reporter_id="dev-customer-1",
            reason="HYGIENE_ISSUE",
            description="Problème d'hygiène constaté dans la boutique.",
            status="OPEN",
        )
        self.client.force_authenticate(user=admin_claims())
        response = self.client.post(
            f"/api/admin/reports/{report.id}/resolve",
            {"status": "RESOLVED", "resolutionNote": "Vérifié sur place."},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        report.refresh_from_db()
        self.assertEqual(report.status, "RESOLVED")
        self.assertEqual(report.resolved_by, ADMIN_ID)

    def test_delete_review_updates_rating(self):
        make_verification_request()
        review = Review.objects.create(
            reservation_id="resa-del-1",
            customer_id="cust-x",
            customer_name="Test",
            shop_id=SHOP_ID,
            rating=2,
        )
        self.client.force_authenticate(user=admin_claims())
        response = self.client.delete(
            f"/api/admin/reviews/{review.id}", {"reason": "Contenu abusif"}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.content)
        payload = response.json()
        self.assertTrue(payload["deleted"])
        self.assertEqual(payload["summary"]["totalReviews"], 0)
        self.assertFalse(Review.objects.filter(id=review.id).exists())


@override_settings(MS4_SYNC_PENDING_MERCHANTS=True)
class AdminMerchantSyncTests(TrustApiTestCase):
    """File admin : rattrapage des dossiers si le consumer RabbitMQ a manqué
    l'événement `shop.created` / `merchant.submitted` (il était arrêté)."""

    def test_admin_list_backfills_pending_shop_from_ms1(self):
        shop_id = "shop-ms1-pending"
        ms1_payload = {
            "shops": [
                {
                    "id": shop_id,
                    "userId": "merchant-ms1-pending",
                    "name": "Hiba Hambli",
                    "address": "Boumerdès",
                    "phone": "0623161172",
                    "documents": [
                        {
                            "id": "doc-1",
                            "type": "COMMERCIAL_REGISTER",
                            "fileUrl": f"/api/shops/{shop_id}/documents/doc-1",
                            "originalName": "rc.pdf",
                            "size": 1024,
                        }
                    ],
                }
            ]
        }
        self.client.force_authenticate(user=admin_claims())
        with patch("trust.admin_views._ms1_get_json", return_value=ms1_payload):
            response = self.client.get("/api/admin/merchants?status=pending")

        self.assertEqual(response.status_code, 200, response.content)
        dossier = VerificationRequest.objects.get(shop_id=shop_id)
        self.assertEqual(dossier.status, VerificationStatus.PENDING)
        self.assertEqual(dossier.user_id, "merchant-ms1-pending")
        self.assertEqual(dossier.documents_count, 1)
        names = [m["shopName"] for m in response.json()["merchants"]]
        self.assertIn("Hiba Hambli", names)

    def test_sync_is_idempotent_and_keeps_existing_dossier(self):
        make_verification_request(status=VerificationStatus.APPROVED)
        ms1_payload = {
            "shops": [
                {
                    "id": SHOP_ID,
                    "userId": "dev-merchant-1",
                    "name": "Ne doit pas écraser",
                    "documents": [],
                }
            ]
        }
        self.client.force_authenticate(user=admin_claims())
        with patch("trust.admin_views._ms1_get_json", return_value=ms1_payload):
            response = self.client.get("/api/admin/merchants?status=all")

        self.assertEqual(response.status_code, 200, response.content)
        dossier = VerificationRequest.objects.get(shop_id=SHOP_ID)
        self.assertEqual(dossier.status, VerificationStatus.APPROVED)
        self.assertNotEqual(dossier.shop_name, "Ne doit pas écraser")

    def test_sync_failure_does_not_break_dashboard(self):
        self.client.force_authenticate(user=admin_claims())
        with patch("trust.admin_views._ms1_get_json", side_effect=OSError("MS1 down")):
            response = self.client.get("/api/admin/dashboard")
        self.assertEqual(response.status_code, 200, response.content)


class DateCheckAdminTests(TrustApiTestCase):
    def _expired_check(self) -> DateCheck:
        return DateCheck.objects.create(
            offer_id="off-expired-1",
            shop_id=SHOP_ID,
            typed_date="2020-01-01",
            photo_url="/media/expired.jpg",
            extracted_date="2020-01-01",
            result=DateCheckResult.EXPIRED_DATE,
            status=DateCheckStatus.MANUAL_REVIEW,
        )

    def test_manual_approval_of_expired_date_is_conflict(self):
        check = self._expired_check()
        self.client.force_authenticate(user=admin_claims())
        response = self.client.post(
            f"/api/admin/date-checks/{check.id}/decide",
            {"decision": "APPROVE"},
            format="json",
        )
        self.assertEqual(response.status_code, 409, response.content)

    def test_manual_queue_includes_pending_checks(self):
        """OCR tombé avant décision : le contrôle reste PENDING et doit
        apparaître dans la file manuelle admin (status=manual), sinon
        l'offre du commerçant est bloquée « en vérification » à jamais."""
        pending = DateCheck.objects.create(
            offer_id="off-pending-ocr-down",
            shop_id=SHOP_ID,
            typed_date="2999-01-01",
            photo_url="/media/pending.jpg",
            status=DateCheckStatus.PENDING,
        )
        DateCheck.objects.create(
            offer_id="off-already-decided",
            shop_id=SHOP_ID,
            typed_date="2999-01-01",
            photo_url="/media/decided.jpg",
            status=DateCheckStatus.APPROVED,
        )
        manual = self._expired_check()
        self.client.force_authenticate(user=admin_claims())
        response = self.client.get("/api/admin/date-checks?status=manual")
        self.assertEqual(response.status_code, 200, response.content)
        ids = {item["id"] for item in response.json()["dateChecks"]}
        self.assertIn(str(pending.id), ids)
        self.assertIn(str(manual.id), ids)
        self.assertEqual(len(ids), 2)

    def test_manual_rejection_of_expired_date_ok(self):
        check = self._expired_check()
        self.client.force_authenticate(user=admin_claims())
        response = self.client.post(
            f"/api/admin/date-checks/{check.id}/decide",
            {"decision": "REJECT", "note": "Photo confirmée périmée."},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["dateCheck"]["status"], "REJECTED")

    def test_manual_approval_uses_typed_date_for_ms2_publication(self):
        check = DateCheck.objects.create(
            offer_id="off-manual-typed-1",
            shop_id=SHOP_ID,
            verification_event_id="verif-manual-1",
            typed_date="2099-05-15",
            extracted_date="2099-05-10",
            confidence=0.45,
            photo_url="/media/blurry.jpg",
            result=DateCheckResult.UNCERTAIN,
            status=DateCheckStatus.MANUAL_REVIEW,
        )
        self.client.force_authenticate(user=admin_claims())
        with patch("trust.admin_views.publish_trust_event") as publish_mock:
            with self.captureOnCommitCallbacks(execute=True):
                response = self.client.post(
                    f"/api/admin/date-checks/{check.id}/decide",
                    {"decision": "APPROVE", "note": "Validé visuellement."},
                    format="json",
                )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["dateCheck"]["status"], "APPROVED")
        publish_mock.assert_called_once()
        evt_name, evt_payload = publish_mock.call_args.args
        self.assertEqual(evt_name, "offer.date_verified")
        self.assertTrue(evt_payload["verified"])
        self.assertEqual(evt_payload["verifiedDate"], "2099-05-15")


class CookieAuthenticationTests(TestCase):
    """Le SPA n'envoie plus de Bearer : le cookie HttpOnly doit authentifier."""

    def test_cookie_token_is_accepted_without_authorization_header(self):
        from django.test import RequestFactory

        from common.auth import MS1JWTAuthentication

        request = RequestFactory().get(
            "/api/reviews", HTTP_COOKIE="forsa_access=cookie.jwt.token"
        )
        with patch(
            "common.auth.verify_ms1_jwt", return_value=customer_claims()
        ) as verify:
            claims, token = MS1JWTAuthentication().authenticate(request)

        verify.assert_called_once_with("cookie.jwt.token")
        self.assertEqual(token, "cookie.jwt.token")
        self.assertEqual(claims.sub, "dev-customer-1")

    def test_authorization_header_takes_priority_over_cookie(self):
        from django.test import RequestFactory

        from common.auth import MS1JWTAuthentication

        request = RequestFactory().get(
            "/api/reviews",
            HTTP_AUTHORIZATION="Bearer header.jwt.token",
            HTTP_COOKIE="forsa_access=cookie.jwt.token",
        )
        with patch(
            "common.auth.verify_ms1_jwt", return_value=admin_claims()
        ) as verify:
            claims, token = MS1JWTAuthentication().authenticate(request)

        verify.assert_called_once_with("header.jwt.token")
        self.assertEqual(token, "header.jwt.token")
        self.assertEqual(claims.role, "ADMIN")

    def test_no_credentials_returns_none(self):
        from django.test import RequestFactory

        from common.auth import MS1JWTAuthentication

        request = RequestFactory().get("/api/reviews")
        self.assertIsNone(MS1JWTAuthentication().authenticate(request))
