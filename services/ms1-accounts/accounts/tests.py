"""Tests unitaires et d'intégration pour les comptes utilisateurs (MS1)."""
from __future__ import annotations

from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import Role, User, UserPreferences
from authentication.models import AuthChallenge, ChallengePurpose, ChallengeStatus
from authentication.services_session import create_session


class AccountEndpointsTest(TestCase):
    def setUp(self) -> None:
        self.client = APIClient()
        self.user = User.objects.create_user(
            email="amine@forsa.dz",
            password="Password123!",
            full_name="Amine Benali",
            phone_e164="+213660000021",
            roles=[Role.CUSTOMER],
            active_mode="customer",
        )
        UserPreferences.objects.create(user=self.user)
        session = create_session(self.user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {session['accessToken']}")

    def test_get_and_update_me_and_password(self) -> None:
        res = self.client.get("/api/users/me")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["user"]["email"], "amine@forsa.dz")

        upd = self.client.put(
            "/api/users/me",
            {"fullName": "Amine B.", "preferredLocation": "Boumerdès", "searchRadiusKm": 25},
            format="json",
        )
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.json()["user"]["fullName"], "Amine B.")
        self.assertEqual(upd.json()["user"]["preferences"]["searchRadiusKm"], 25)

        pwd = self.client.put(
            "/api/users/me/password",
            {"currentPassword": "Password123!", "newPassword": "NewPassword456!"},
            format="json",
        )
        self.assertEqual(pwd.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("NewPassword456!"))

    def test_email_change_requires_verification_and_rejects_conflict(self) -> None:
        User.objects.create_user(
            email="autre@forsa.dz",
            password="Password123!",
            full_name="Autre Compte",
            phone_e164="+213660000099",
            roles=[Role.CUSTOMER],
        )

        conflict = self.client.post(
            "/api/users/me/email/change", {"email": "autre@forsa.dz"}, format="json"
        )
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(conflict.json()["error"]["code"], "EMAIL_ALREADY_EXISTS")

        ok = self.client.post(
            "/api/users/me/email/change", {"email": "Nouvelle@Forsa.dz"}, format="json"
        )
        self.assertEqual(ok.status_code, 200)
        self.assertTrue(ok.json()["requiresVerification"])

        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "amine@forsa.dz")
        self.assertEqual(self.user.pending_email, "nouvelle@forsa.dz")
        self.assertTrue(
            AuthChallenge.objects.filter(
                user_id=str(self.user.id),
                purpose=ChallengePurpose.EMAIL_VERIFY,
                status=ChallengeStatus.PENDING,
            ).exists()
        )

    def test_suspended_user_access_token_is_rejected_immediately(self) -> None:
        User.objects.filter(id=self.user.id).update(status="SUSPENDED")

        res = self.client.get("/api/users/me")

        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()["error"]["code"], "UNAUTHORIZED")

    def test_avatar_upload_serve_and_delete(self) -> None:
        png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
        upload = SimpleUploadedFile("avatar.png", png_bytes, content_type="image/png")
        res = self.client.post("/api/users/me/avatar", {"avatar": upload}, format="multipart")
        self.assertEqual(res.status_code, 200)
        avatar_url = res.json()["avatarUrl"]

        serve = APIClient().get(avatar_url)
        self.assertEqual(serve.status_code, 200)
        self.assertEqual(serve.content, png_bytes)

        delete = self.client.delete("/api/users/me/avatar")
        self.assertEqual(delete.status_code, 200)

    def test_groups_synced_and_seed_demo(self) -> None:
        self.assertTrue(self.user.groups.filter(name="CUSTOMER").exists())
        call_command("seed_demo")
        admin = User.objects.get(email="admin@forsa.dz")
        self.assertTrue(admin.check_password("Admin1234!"))
        self.assertTrue(admin.groups.filter(name="ADMIN").exists())
