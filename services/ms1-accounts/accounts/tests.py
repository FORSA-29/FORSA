"""Tests unitaires et d'intégration pour les comptes utilisateurs (MS1)."""
from __future__ import annotations

from datetime import timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User, UserPreferences
from authentication.models import AuthChallenge, ChallengePurpose, ChallengeStatus
from authentication.services_session import create_session
from ops.hashing import hash_string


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
            "/api/users/me/email/change",
            {"email": "autre@forsa.dz", "currentPassword": "Password123!"},
            format="json",
        )
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(conflict.json()["error"]["code"], "EMAIL_ALREADY_EXISTS")

        ok = self.client.post(
            "/api/users/me/email/change",
            {"email": "Nouvelle@Forsa.dz", "currentPassword": "Password123!"},
            format="json",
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

    def test_email_change_requires_current_password(self) -> None:
        res = self.client.post(
            "/api/users/me/email/change", {"email": "sans-mot-de-passe@forsa.dz"}, format="json"
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"]["code"], "BAD_REQUEST")

    def test_profile_update_rejects_direct_email_change(self) -> None:
        res = self.client.put(
            "/api/users/me", {"email": "attaque@forsa.dz"}, format="json"
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"]["code"], "USE_EMAIL_CHANGE_ENDPOINT")
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "amine@forsa.dz")

    def test_profile_update_allows_pending_email_for_passwordless_account(self) -> None:
        telegram_user = User.objects.create_user(
            email=None,
            password=None,
            full_name="Compte Telegram",
            phone_e164="+213660000088",
            roles=[Role.CUSTOMER],
        )
        session = create_session(telegram_user)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {session['accessToken']}")

        res = client.put(
            "/api/users/me", {"email": "nouveau@forsa.dz"}, format="json"
        )

        self.assertEqual(res.status_code, 200)
        telegram_user.refresh_from_db()
        self.assertIsNone(telegram_user.email)
        self.assertEqual(telegram_user.pending_email, "nouveau@forsa.dz")
        self.assertTrue(
            AuthChallenge.objects.filter(
                user_id=str(telegram_user.id),
                purpose=ChallengePurpose.EMAIL_VERIFY,
                status=ChallengeStatus.PENDING,
            ).exists()
        )

    def test_password_change_requires_current_password(self) -> None:
        res = self.client.put(
            "/api/users/me/password", {"newPassword": "Autre123!"}, format="json"
        )
        self.assertEqual(res.status_code, 400)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Password123!"))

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

    def test_phone_change_verify_rejects_wrong_purpose_or_other_user_challenge(self) -> None:
        login_challenge = AuthChallenge.objects.create(
            phone=self.user.phone_e164,
            purpose=ChallengePurpose.LOGIN,
            code_hash=hash_string("123456"),
            expires_at=timezone.now() + timedelta(minutes=5),
            status=ChallengeStatus.PENDING,
        )
        res_login = self.client.post(
            "/api/users/me/phone/change/verify",
            {
                "challengeId": str(login_challenge.id),
                "code": "123456",
                "newPhone": "+213550112233",
            },
            format="json",
        )
        self.assertEqual(res_login.status_code, 400)

        other = User.objects.create_user(
            email="autre-tel@forsa.dz",
            password="Password123!",
            full_name="Autre Tel",
            phone_e164="+213660000033",
            roles=[Role.CUSTOMER],
        )
        other_challenge = AuthChallenge.objects.create(
            phone=other.phone_e164,
            purpose=ChallengePurpose.CONFIRM_SENSITIVE,
            user_id=str(other.id),
            code_hash=hash_string("654321"),
            expires_at=timezone.now() + timedelta(minutes=5),
            status=ChallengeStatus.PENDING,
        )
        res_other = self.client.post(
            "/api/users/me/phone/change/verify",
            {
                "challengeId": str(other_challenge.id),
                "code": "654321",
                "newPhone": "+213550112233",
            },
            format="json",
        )
        self.assertEqual(res_other.status_code, 400)

    def test_groups_synced_and_seed_demo(self) -> None:
        self.assertTrue(self.user.groups.filter(name="CUSTOMER").exists())
        call_command("seed_demo")
        admin = User.objects.get(email="admin@forsa.dz")
        self.assertTrue(admin.check_password("Admin1234!"))
        self.assertTrue(admin.groups.filter(name="ADMIN").exists())

    def test_email_change_rejects_passwordless_user_with_existing_email(self) -> None:
        social = User.objects.create_user(
            email="social@forsa.dz",
            password=None,
            full_name="Social Only",
            phone_e164="+213550998877",
            roles=[Role.CUSTOMER],
        )
        session = create_session(social)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {session['accessToken']}")

        res = client.post(
            "/api/users/me/email/change",
            {"email": "new-attacker@forsa.dz"},
            format="json",
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["error"]["code"], "PASSWORD_REQUIRED")

    def test_phone_add_without_current_phone_unique_number(self) -> None:
        # Compte avec numéro : l'ajout direct est refusé (flux change à utiliser).
        res_has = self.client.post(
            "/api/users/me/phone/add", {"newPhone": "+213550123456"}, format="json"
        )
        self.assertEqual(res_has.status_code, 400)
        self.assertEqual(res_has.json()["error"]["code"], "USE_PHONE_CHANGE_ENDPOINT")

        # Compte sans numéro (ex. Google) : saisie directe, aucun code « actuel ».
        no_phone = User.objects.create_user(
            email="sans-numero@forsa.dz",
            password=None,
            full_name="Sans Numéro",
            phone_e164=None,
            roles=[Role.CUSTOMER],
        )
        session = create_session(no_phone)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {session['accessToken']}")

        res = client.post(
            "/api/users/me/phone/add", {"newPhone": "0550123456"}, format="json"
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertFalse(body["requiresCurrentConfirmation"])
        self.assertTrue(body["deepLink"].startswith("https://t.me/"))
        challenge = AuthChallenge.objects.get(id=body["step2ChallengeId"])
        self.assertEqual(challenge.purpose, ChallengePurpose.CHANGE_PHONE)
        self.assertEqual(str(challenge.user_id), str(no_phone.id))
        self.assertEqual(challenge.phone, "+213550123456")

        # Confirmation Telegram du numéro saisi -> le numéro est lié au compte.
        from ops import consumers

        consumers.handle_telegram_contact(
            {
                "payload": {
                    "challengeId": str(challenge.id),
                    "phone": "+213550123456",
                    "telegramUserId": "424242",
                    "chatId": "98765",
                }
            }
        )
        no_phone.refresh_from_db()
        self.assertEqual(no_phone.phone_e164, "+213550123456")
        self.assertEqual(no_phone.telegram_chat_id, "98765")

        # 1 personne = 1 numéro : un autre compte ne peut pas prendre ce numéro.
        other = User.objects.create_user(
            email="autre-sans-numero@forsa.dz",
            password=None,
            full_name="Autre Sans Numéro",
            phone_e164=None,
            roles=[Role.CUSTOMER],
        )
        other_session = create_session(other)
        other_client = APIClient()
        other_client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {other_session['accessToken']}"
        )
        conflict = other_client.post(
            "/api/users/me/phone/add", {"newPhone": "+213550123456"}, format="json"
        )
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(conflict.json()["error"]["code"], "PHONE_ALREADY_EXISTS")

    def test_delete_account_requires_valid_password_and_removes_user_from_db(self) -> None:
        from accounts.models import AuditLog
        from authentication.models import RefreshToken

        victim = User.objects.create_user(
            email="delete-me@forsa.dz",
            password="DeleteMe123!",
            full_name="Delete Victim",
            phone_e164="+213550778899",
            roles=[Role.CUSTOMER],
        )
        session = create_session(victim)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {session['accessToken']}")

        # Sans mot de passe -> 400, utilisateur conservé en base
        missing = client.delete("/api/users/me", {}, format="json")
        self.assertEqual(missing.status_code, 400)
        self.assertTrue(User.objects.filter(id=victim.id).exists())

        # Mauvais mot de passe -> 401, utilisateur conservé en base
        wrong = client.delete(
            "/api/users/me", {"password": "WrongPassword!"}, format="json"
        )
        self.assertEqual(wrong.status_code, 401)
        self.assertTrue(User.objects.filter(id=victim.id).exists())

        # Bon mot de passe -> 200, utilisateur et sessions supprimés en base
        ok = client.delete(
            "/api/users/me", {"password": "DeleteMe123!"}, format="json"
        )
        self.assertEqual(ok.status_code, 200)
        self.assertTrue(ok.json()["success"])
        self.assertFalse(User.objects.filter(id=victim.id).exists())
        self.assertFalse(RefreshToken.objects.filter(user_id=victim.id).exists())
        self.assertTrue(
            AuditLog.objects.filter(
                action="USER_DELETED", metadata__deletedUserId=str(victim.id)
            ).exists()
        )

    def test_delete_passwordless_account_removes_user_from_db(self) -> None:
        social = User.objects.create_user(
            email="social-delete@forsa.dz",
            password=None,
            full_name="Social Delete",
            phone_e164="+213550445566",
            roles=[Role.CUSTOMER],
        )
        session = create_session(social)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {session['accessToken']}")

        res = client.delete("/api/users/me", {}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertFalse(User.objects.filter(id=social.id).exists())

    def test_deactivate_account_sets_status_and_revokes_sessions(self) -> None:
        from accounts.models import UserStatus
        from authentication.models import RefreshToken

        target = User.objects.create_user(
            email="deactivate-me@forsa.dz",
            password="Deactivate123!",
            full_name="Deactivate User",
            phone_e164="+213550334455",
            roles=[Role.CUSTOMER],
        )
        session = create_session(target)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {session['accessToken']}")

        res = client.post("/api/users/me/deactivate", {}, format="json")
        self.assertEqual(res.status_code, 200)
        target.refresh_from_db()
        self.assertEqual(target.status, UserStatus.DEACTIVATED)
        self.assertFalse(
            RefreshToken.objects.filter(user=target, revoked=False).exists()
        )
