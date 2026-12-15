"""Tests des boutiques, documents justificatifs (magic bytes) et modération admin."""
from __future__ import annotations

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient
from unittest.mock import patch

from accounts.models import Role, User
from authentication.services_session import create_session
from ops import consumers
from ops.events import bus
from ops.geocoder import GeocoderError, geocoder
from ops.jwt_keys import decode_token
from shops.models import Shop, ShopStatus


class ShopEndpointsTest(TestCase):
    def setUp(self) -> None:
        consumers.register_memory_handlers()
        self.merchant = User.objects.create_user(
            email="merchant@forsa.dz",
            password="Password123!",
            full_name="Commerçant Test",
            phone_e164="+213551112233",
            roles=[Role.CUSTOMER],
            active_mode="customer",
        )
        self.admin = User.objects.create_user(
            email="admin@forsa.dz",
            password="Admin1234!",
            full_name="Admin Test",
            phone_e164="+213550000001",
            roles=[Role.ADMIN],
            active_mode="customer",
        )
        self.client = APIClient()
        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {create_session(self.merchant)['accessToken']}"
        )
        self.admin_client = APIClient()
        self.admin_client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {create_session(self.admin)['accessToken']}"
        )

    def test_shop_lifecycle_documents_and_admin_moderation(self) -> None:
        create = self.client.post(
            "/api/shops",
            {
                "name": "Boulangerie Test",
                "address": "10 Rue de la Liberté, Boumerdès",
                "phone": "+213551112233",
                "latitude": 36.76,
                "longitude": 3.47,
            },
            format="json",
        )
        self.assertEqual(create.status_code, 201)
        shop_id = create.json()["shop"]["id"]

        pdf = SimpleUploadedFile("rc.pdf", b"%PDF-1.4\n%test", content_type="application/pdf")
        up = self.client.post(
            "/api/shops/me/documents",
            {"commercial_register": pdf},
            format="multipart",
        )
        self.assertEqual(up.status_code, 201)
        doc_id = up.json()["documents"][0]["id"]

        # Un utilisateur non admin reçoit 403
        forbidden = self.client.patch(
            f"/api/shops/{shop_id}/status", {"status": "APPROVED"}, format="json"
        )
        self.assertEqual(forbidden.status_code, 403)

        # Admin télécharge le document et approuve la boutique
        dl = self.admin_client.get(f"/api/shops/{shop_id}/documents/{doc_id}")
        self.assertEqual(dl.status_code, 200)
        self.assertTrue(dl.content.startswith(b"%PDF-1.4"))

        approve = self.admin_client.patch(
            f"/api/shops/{shop_id}/status", {"status": "APPROVED"}, format="json"
        )
        self.assertEqual(approve.status_code, 200)
        self.assertEqual(approve.json()["shop"]["verificationStatus"], "APPROVED")

        # Le commerçant peut maintenant passer en mode merchant
        sw = self.client.post("/api/auth/switch-mode", {"mode": "merchant"}, format="json")
        self.assertEqual(sw.status_code, 200)
        self.assertEqual(sw.json()["activeMode"], "merchant")

        # Événement merchant.rejected met à jour rejectReason
        bus.publish(
            "merchant.rejected",
            {"shopId": shop_id, "reason": "Document illisible"},
        )
        shop = Shop.objects.get(id=shop_id)
        self.assertEqual(shop.verification_status, ShopStatus.REJECTED)
        self.assertEqual(shop.reject_reason, "Document illisible")

        # PUT /api/shops/me accepte openingHours en chaîne de caractères (EditCommerceModal)
        upd = self.client.put(
            "/api/shops/me",
            {"name": "Boulangerie Test Maj", "openingHours": "08:00 - 20:00"},
            format="json",
        )
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.json()["shop"]["openingHours"], "08:00 - 20:00")

    def test_create_shop_via_me_endpoint(self) -> None:
        res = self.client.post(
            "/api/shops/me",
            {
                "name": "Boutique Via Me",
                "address": "20 Rue Didouche Mourad, Alger",
                "phone": "+213551112244",
            },
            format="json",
        )
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()["shop"]["name"], "Boutique Via Me")

    def test_admin_pending_shops_listing_for_ms4(self) -> None:
        """Repli de la file admin MS4 quand le consumer a manqué l'événement."""
        pending = Shop.objects.create(
            user=self.merchant,
            name="Boutique En Attente",
            address="3 Rue des Tests, Alger",
            phone="+213551112277",
        )
        approved = Shop.objects.create(
            user=self.admin,
            name="Boutique Validee",
            address="4 Rue des Tests, Alger",
            phone="+213551112288",
            verification_status=ShopStatus.APPROVED,
        )

        res = self.admin_client.get("/api/shops/pending")
        self.assertEqual(res.status_code, 200)
        shops = res.json()["shops"]
        ids = {shop["id"] for shop in shops}
        self.assertIn(str(pending.id), ids)
        self.assertNotIn(str(approved.id), ids)
        item = next(shop for shop in shops if shop["id"] == str(pending.id))
        self.assertEqual(item["verificationStatus"], "PENDING")
        self.assertEqual(item["userId"], str(self.merchant.id))
        self.assertEqual(item["documents"], [])

        forbidden = self.client.get("/api/shops/pending")
        self.assertEqual(forbidden.status_code, 403)

    def test_admin_moderation_publishes_state_events_only(self) -> None:
        shop = Shop.objects.create(
            user=self.merchant,
            name="Boutique Modération",
            address="1 Rue des Tests, Alger",
            phone="+213551112255",
        )

        with patch.object(bus, "publish") as publish:
            approve = self.admin_client.patch(
                f"/api/shops/{shop.id}/status", {"status": "APPROVED"}, format="json"
            )
        self.assertEqual(approve.status_code, 200)
        published = [call.args[0] for call in publish.call_args_list]
        self.assertIn("shop.status_changed", published)
        self.assertNotIn("merchant.approved", published)
        self.assertNotIn("merchant.suspended", published)
        self.assertNotIn("merchant.reactivated", published)
        # Le commerçant reçoit un e-mail d'approbation (email.send direct).
        emails = [call.args[1] for call in publish.call_args_list if call.args[0] == "email.send"]
        self.assertEqual(len(emails), 1)
        self.assertEqual(emails[0]["template"], "merchant-approved")
        self.assertEqual(emails[0]["to"], "merchant@forsa.dz")
        self.assertEqual(emails[0]["data"]["shopName"], "Boutique Modération")

        with patch.object(bus, "publish") as publish:
            suspend = self.admin_client.patch(
                f"/api/shops/{shop.id}/status",
                {"status": "SUSPENDED", "reason": "Signalements"},
                format="json",
            )
        self.assertEqual(suspend.status_code, 200)
        published = [call.args[0] for call in publish.call_args_list]
        self.assertIn("shop.status_changed", published)
        self.assertIn("account.status.changed", published)
        self.assertNotIn("merchant.suspended", published)
        emails = [call.args[1] for call in publish.call_args_list if call.args[0] == "email.send"]
        self.assertEqual(len(emails), 1)
        self.assertEqual(emails[0]["template"], "merchant-suspended")
        self.assertEqual(emails[0]["to"], "merchant@forsa.dz")
        self.assertEqual(emails[0]["data"]["reason"], "Signalements")
        self.merchant.refresh_from_db()
        self.assertEqual(self.merchant.status, "SUSPENDED")

    def test_account_events_from_ms4_suspend_and_reactivate(self) -> None:
        shop = Shop.objects.create(
            user=self.merchant,
            name="Boutique Compte",
            address="2 Rue des Tests, Alger",
            phone="+213551112266",
            verification_status=ShopStatus.APPROVED,
        )

        bus.publish(
            "account.suspended",
            {"userId": str(self.merchant.id), "reason": "THRESHOLD_EXCEEDED_5_REPORTS"},
        )
        self.merchant.refresh_from_db()
        shop.refresh_from_db()
        self.assertEqual(self.merchant.status, "SUSPENDED")
        self.assertEqual(shop.verification_status, ShopStatus.SUSPENDED)

        bus.publish(
            "account.reactivated",
            {"userId": str(self.merchant.id), "reactivatedAt": "2026-12-08T12:00:00.000Z"},
        )
        self.merchant.refresh_from_db()
        shop.refresh_from_db()
        self.assertEqual(self.merchant.status, "ACTIVE")
        self.assertEqual(shop.verification_status, ShopStatus.APPROVED)

        # MS4 publie user.suspended / user.reactivated pour les utilisateurs sans boutique
        bus.publish(
            "user.suspended",
            {"userId": str(self.merchant.id), "reason": "Signalement direct MS4"},
        )
        self.merchant.refresh_from_db()
        self.assertEqual(self.merchant.status, "SUSPENDED")

        bus.publish(
            "user.reactivated",
            {"userId": str(self.merchant.id), "reactivatedAt": "2026-12-08T13:00:00.000Z"},
        )
        self.merchant.refresh_from_db()
        self.assertEqual(self.merchant.status, "ACTIVE")

    def test_merchant_jwt_contract_exposes_shop_status(self) -> None:
        User.objects.filter(id=self.merchant.id).update(
            roles=[Role.CUSTOMER, Role.MERCHANT], active_mode="merchant"
        )
        Shop.objects.create(
            user=self.merchant,
            name="Boutique JWT",
            address="3 Rue des Tests, Alger",
            phone="+213551112277",
            verification_status=ShopStatus.APPROVED,
        )

        res = APIClient().post(
            "/api/auth/login",
            {"email": "merchant@forsa.dz", "password": "Password123!"},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        payload = decode_token(res.json()["accessToken"])
        self.assertIn("MERCHANT", payload["roles"])
        self.assertEqual(payload["shopStatus"], "APPROVED")
        self.assertEqual(payload["shopId"], str(self.merchant.shop.id))
        # Rôle effectif dérivé du mode merchant pour compatibilité requireRole MS3/MS4
        self.assertEqual(payload["role"], "MERCHANT")
        self.assertEqual(payload["mode"], "merchant")

    def test_admin_document_download_non_uuid_filename_returns_404(self) -> None:
        shop = Shop.objects.create(
            user=self.merchant,
            name="Boutique Docs",
            address="4 Rue des Tests, Alger",
            phone="+213551112288",
        )
        res = self.admin_client.get(f"/api/shops/{shop.id}/documents/inexistant.pdf")
        self.assertEqual(res.status_code, 404)

    @override_settings(IS_TEST=False)
    def test_shop_update_address_geocodes_and_sets_location_cleared_on_failure(self) -> None:
        shop = Shop.objects.create(
            user=self.merchant,
            name="Boutique Geo",
            address="1 Rue Initiale, Alger",
            latitude=36.75,
            longitude=3.05,
            phone="+213551112299",
        )

        with patch.object(
            geocoder, "geocode", return_value={"latitude": 36.7186, "longitude": 3.0034}
        ), patch.object(bus, "publish") as publish:
            ok = self.client.put(
                "/api/shops/me",
                {"address": "10 Avenue de Draria, Alger"},
                format="json",
            )
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.json()["shop"]["latitude"], 36.7186)
        self.assertEqual(ok.json()["shop"]["longitude"], 3.0034)
        evt = publish.call_args.args[1]
        self.assertEqual(evt["latitude"], 36.7186)
        self.assertFalse(evt["locationCleared"])

        with patch.object(
            geocoder, "geocode", side_effect=GeocoderError(404, "ADDRESS_NOT_FOUND", "introuvable")
        ), patch.object(bus, "publish") as publish:
            cleared = self.client.put(
                "/api/shops/me",
                {"address": "Adresse introuvable XYZ"},
                format="json",
            )
        self.assertEqual(cleared.status_code, 200)
        self.assertIsNone(cleared.json()["shop"]["latitude"])
        self.assertIsNone(cleared.json()["shop"]["longitude"])
        evt_cleared = publish.call_args.args[1]
        self.assertIsNone(evt_cleared["latitude"])
        self.assertTrue(evt_cleared["locationCleared"])

        # Effacement explicite (latitude/longitude nulles) : même contrat.
        with patch.object(bus, "publish") as publish:
            restored = self.client.put(
                "/api/shops/me",
                {"latitude": 36.75, "longitude": 3.05},
                format="json",
            )
        self.assertEqual(restored.status_code, 200)
        self.assertFalse(publish.call_args.args[1]["locationCleared"])

        with patch.object(bus, "publish") as publish:
            explicit = self.client.put(
                "/api/shops/me",
                {"latitude": None, "longitude": None},
                format="json",
            )
        self.assertEqual(explicit.status_code, 200)
        self.assertIsNone(explicit.json()["shop"]["latitude"])
        self.assertIsNone(explicit.json()["shop"]["longitude"])
        evt_explicit = publish.call_args.args[1]
        self.assertIsNone(evt_explicit["latitude"])
        self.assertIsNone(evt_explicit["longitude"])
        self.assertTrue(evt_explicit["locationCleared"])

    def test_reverse_geocode_returns_address_of_clicked_point(self) -> None:
        """Clic sur la carte : lat/lng -> adresse affichable pour le repère."""
        with patch.object(
            geocoder,
            "reverse",
            return_value={
                "lat": 36.75,
                "lng": 3.06,
                "latitude": 36.75,
                "longitude": 3.06,
                "displayName": "Rue Fouar Ahmed, Alger, Algérie",
                "city": "Alger",
                "wilaya": "Alger",
            },
        ) as reverse_mock:
            res = self.client.get("/api/shops/geocode/reverse?lat=36.75&lng=3.06")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["displayName"], "Rue Fouar Ahmed, Alger, Algérie")
        self.assertEqual(res.json()["latitude"], 36.75)
        self.assertEqual(res.json()["longitude"], 3.06)
        reverse_mock.assert_called_once()
        self.assertEqual(reverse_mock.call_args.args[0], 36.75)
        self.assertEqual(reverse_mock.call_args.args[1], 3.06)

        # Paramètres invalides/absents : 400 sans appeler le service.
        with patch.object(geocoder, "reverse") as reverse_mock:
            invalid = self.client.get("/api/shops/geocode/reverse?lat=999&lng=abc")
        self.assertEqual(invalid.status_code, 400)
        reverse_mock.assert_not_called()

        missing = self.client.get("/api/shops/geocode/reverse")
        self.assertEqual(missing.status_code, 400)
