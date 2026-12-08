"""Tests des boutiques, documents justificatifs (magic bytes) et modération admin."""
from __future__ import annotations

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import Role, User
from authentication.services_session import create_session
from ops import consumers
from ops.events import bus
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
