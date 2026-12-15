"""Tests d'authentification, JWT RS256, Telegram OTP, refresh rotation et événements."""
from __future__ import annotations

from datetime import timedelta

from unittest.mock import MagicMock, patch

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, SocialAccount, User
from authentication.models import AuthChallenge, ChallengePurpose, ChallengeStatus
from authentication.services_session import create_session
from ops import consumers
from ops.events import bus
from ops.hashing import hash_string


class AuthEndpointsTest(TestCase):
    def setUp(self) -> None:
        self.client = APIClient()
        self.published: list[tuple[str, dict]] = []
        consumers.register_memory_handlers()

    def test_register_login_refresh_logout_and_replay_protection(self) -> None:
        events: list[dict] = []
        bus.subscribe_memory(["user.registered"], lambda env: events.append(env))

        reg = self.client.post(
            "/api/auth/register",
            {
                "email": "nouveau@forsa.dz",
                "password": "Secret123!",
                "fullName": "Karim Test",
                "role": "CUSTOMER",
            },
            format="json",
        )
        self.assertEqual(reg.status_code, 201)
        data = reg.json()
        self.assertIn("accessToken", data)
        self.assertIn("refreshToken", data)
        self.assertTrue(any(e["payload"]["email"] == "nouveau@forsa.dz" for e in events))

        login = self.client.post(
            "/api/auth/login",
            {"email": "nouveau@forsa.dz", "password": "Secret123!"},
            format="json",
        )
        self.assertEqual(login.status_code, 200)
        refresh1 = login.json()["refreshToken"]

        rot = self.client.post("/api/auth/refresh", {"refreshToken": refresh1}, format="json")
        self.assertEqual(rot.status_code, 200)
        refresh2 = rot.json()["refreshToken"]
        self.assertNotEqual(refresh1, refresh2)

        # Rejeu du token déjà consommé -> 401 et révocation de toutes les sessions
        replay = self.client.post("/api/auth/refresh", {"refreshToken": refresh1}, format="json")
        self.assertEqual(replay.status_code, 401)
        rot_after = self.client.post("/api/auth/refresh", {"refreshToken": refresh2}, format="json")
        self.assertEqual(rot_after.status_code, 401)

    def _make_admin(self, email: str = "admin@forsa.dz", password: str = "Admin123!") -> User:
        return User.objects.create_user(
            email=email,
            password=password,
            full_name="Admin FORSA",
            roles=[Role.ADMIN],
        )

    def test_admin_login_succeeds_and_admin_profile_roundtrip(self) -> None:
        self._make_admin()

        res = self.client.post(
            "/api/auth/admin/login",
            {"email": "admin@forsa.dz", "password": "Admin123!"},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("accessToken", data)
        self.assertIn("refreshToken", data)
        self.assertEqual(data["user"]["role"], "ADMIN")
        self.assertTrue(data["user"]["isAdmin"])
        self.assertIn("ADMIN", data["user"]["roles"])

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {data['accessToken']}")
        me = self.client.get("/api/auth/admin/me")
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.json()["user"]["fullName"], "Admin FORSA")
        self.assertTrue(me.json()["user"]["isAdmin"])

        upd = self.client.put(
            "/api/auth/admin/me",
            {"fullName": "Admin Modifié"},
            format="json",
        )
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.json()["user"]["fullName"], "Admin Modifié")

        me_after = self.client.get("/api/users/me")
        self.assertEqual(me_after.json()["user"]["fullName"], "Admin Modifié")

    def test_admin_login_rejects_non_admin_and_wrong_password(self) -> None:
        User.objects.create_user(
            email="client@forsa.dz",
            password="Secret123!",
            full_name="Client Test",
        )
        res = self.client.post(
            "/api/auth/admin/login",
            {"email": "client@forsa.dz", "password": "Secret123!"},
            format="json",
        )
        self.assertEqual(res.status_code, 403)
        self.assertNotIn("accessToken", res.json())

        self._make_admin()
        bad = self.client.post(
            "/api/auth/admin/login",
            {"email": "admin@forsa.dz", "password": "wrong"},
            format="json",
        )
        self.assertEqual(bad.status_code, 401)

    def test_admin_me_rejects_non_admin(self) -> None:
        reg = self.client.post(
            "/api/auth/register",
            {
                "email": "client2@forsa.dz",
                "password": "Secret123!",
                "fullName": "Client Deux",
                "role": "CUSTOMER",
            },
            format="json",
        )
        self.assertEqual(reg.status_code, 201)
        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {reg.json()['accessToken']}"
        )
        me = self.client.get("/api/auth/admin/me")
        self.assertEqual(me.status_code, 403)

    def test_register_cannot_take_over_existing_passwordless_account(self) -> None:
        User.objects.create_user(
            email="telegram-only@forsa.dz",
            password=None,
            full_name="Compte Telegram",
            phone_e164="+213660000088",
            roles=[Role.CUSTOMER],
        )

        res = self.client.post(
            "/api/auth/register",
            {
                "email": "telegram-only@forsa.dz",
                "password": "Pirate123!",
                "fullName": "Pirate",
                "role": "CUSTOMER",
            },
            format="json",
        )

        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.json()["error"]["code"], "CONFLICT")
        self.assertNotIn("accessToken", res.json())
        user = User.objects.get(email="telegram-only@forsa.dz")
        self.assertFalse(user.has_usable_password())

    def test_verify_email_token_alias_route_exists(self) -> None:
        user = User.objects.create_user(
            email="lien@forsa.dz",
            password="Secret123!",
            full_name="Lien Mail",
            phone_e164="+213660000077",
            roles=[Role.CUSTOMER],
        )
        session = create_session(user)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {session['accessToken']}")

        wrong_code = client.post("/api/auth/verify-email/123456")
        self.assertEqual(wrong_code.status_code, 400)

        malformed = client.post("/api/auth/verify-email/abc")
        self.assertEqual(malformed.status_code, 400)

    def test_telegram_start_contact_received_verify_and_rejected(self) -> None:
        start = self.client.post(
            "/api/auth/telegram/start", {"phone": "0550123456"}, format="json"
        )
        self.assertEqual(start.status_code, 200)
        challenge_id = start.json()["challengeId"]

        # Simulation événement MS5 -> MS1 contact reçu
        bus.publish(
            "telegram.contact.received",
            {
                "challengeId": challenge_id,
                "phone": "+213550123456",
                "telegramUserId": "998877",
                "chatId": "998877",
            },
        )

        status_res = self.client.get(f"/api/auth/telegram/challenges/{challenge_id}")
        self.assertEqual(status_res.status_code, 200)
        self.assertTrue(status_res.json()["codeSent"])
        otp = status_res.json()["autoCode"]

        verify = self.client.post(
            "/api/auth/telegram/verify",
            {"challengeId": challenge_id, "code": otp, "role": "CUSTOMER"},
            format="json",
        )
        self.assertEqual(verify.status_code, 200)
        self.assertEqual(verify.json()["user"]["phoneE164"], "+213550123456")

        # Test rejet contact Telegram
        start2 = self.client.post(
            "/api/auth/telegram/start", {"phone": "0661223344"}, format="json"
        )
        cid2 = start2.json()["challengeId"]
        bus.publish(
            "telegram.contact.rejected",
            {"challengeId": cid2, "reason": "PHONE_MISMATCH", "telegramUserId": "111"},
        )
        ch2 = AuthChallenge.objects.get(id=cid2)
        self.assertEqual(ch2.status, ChallengeStatus.FAILED)

    def test_jwks_public_key_and_health(self) -> None:
        health = self.client.get("/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json()["service"], "ms1-accounts")
        self.assertEqual(health.json()["db"], "up")

        jwks = self.client.get("/api/auth/jwks")
        self.assertEqual(jwks.status_code, 200)
        self.assertEqual(jwks.json()["keys"][0]["alg"], "RS256")
        pub = self.client.get("/api/auth/public-key")
        self.assertEqual(pub.status_code, 200)
        self.assertIn("BEGIN PUBLIC KEY", pub.content.decode())

        # MS4 (Axios) attend un JSON { publicKey, algorithm, issuer }.
        json_pub = self.client.get("/api/auth/public-key", HTTP_ACCEPT="application/json")
        self.assertEqual(json_pub.status_code, 200)
        self.assertIn("BEGIN PUBLIC KEY", json_pub.json()["publicKey"])
        self.assertEqual(json_pub.json()["algorithm"], "RS256")
        self.assertEqual(json_pub.json()["issuer"], "forsa-ms1-accounts")

        # MS3 / navigateur / scripts gardent le PEM brut.
        pem_pub = self.client.get("/api/auth/public-key", HTTP_ACCEPT="text/plain")
        self.assertEqual(pem_pub.status_code, 200)
        self.assertIn("BEGIN PUBLIC KEY", pem_pub.content.decode())
        explicit_pem = self.client.get("/api/auth/public-key?output=pem")
        self.assertIn("BEGIN PUBLIC KEY", explicit_pem.content.decode())
        explicit_json = self.client.get("/api/auth/public-key?output=json")
        self.assertIn("BEGIN PUBLIC KEY", explicit_json.json()["publicKey"])

    def test_telegram_verify_rejects_confirm_sensitive_and_spoofed_headers_and_email_overwrite(self) -> None:
        user = User.objects.create_user(
            email="protege@forsa.dz",
            password="Password123!",
            full_name="Protégé",
            phone_e164="+213550998877",
            email_verified_at=timezone.now(),
            roles=[Role.CUSTOMER],
        )
        sensitive = AuthChallenge.objects.create(
            phone=user.phone_e164,
            purpose=ChallengePurpose.CONFIRM_SENSITIVE,
            user_id=str(user.id),
            code_hash=hash_string("112233"),
            expires_at=timezone.now() + timedelta(minutes=5),
            status=ChallengeStatus.PENDING,
        )
        blocked = self.client.post(
            "/api/auth/telegram/verify",
            {"challengeId": str(sensitive.id), "code": "112233"},
            format="json",
        )
        self.assertEqual(blocked.status_code, 400)

        login_ch = AuthChallenge.objects.create(
            phone=user.phone_e164,
            purpose=ChallengePurpose.LOGIN,
            code_hash=hash_string("445566"),
            expires_at=timezone.now() + timedelta(minutes=5),
            status=ChallengeStatus.PENDING,
        )
        res = self.client.post(
            "/api/auth/telegram/verify",
            {"challengeId": str(login_ch.id), "code": "445566", "email": "pirate@forsa.dz"},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        user.refresh_from_db()
        self.assertEqual(user.email, "protege@forsa.dz")
        self.assertIsNotNone(user.email_verified_at)

        recover_ch = AuthChallenge.objects.create(
            phone="+213550776655",
            purpose=ChallengePurpose.RECOVER_PHONE,
            user_id=str(user.id),
            code_hash=hash_string("778899"),
            expires_at=timezone.now() + timedelta(minutes=5),
            status=ChallengeStatus.PENDING,
        )
        rec = self.client.post(
            "/api/auth/telegram/verify",
            {"challengeId": str(recover_ch.id), "code": "778899"},
            format="json",
            HTTP_X_TELEGRAM_USER_ID="spoofed-tg-id",
            HTTP_X_TELEGRAM_CHAT_ID="spoofed-chat-id",
        )
        self.assertEqual(rec.status_code, 200)
        user.refresh_from_db()
        self.assertNotEqual(user.telegram_user_id, "spoofed-tg-id")
        self.assertNotEqual(user.telegram_chat_id, "spoofed-chat-id")

    def test_revoke_session_rejects_malformed_uuid(self) -> None:
        user = User.objects.create_user(
            email="sess@forsa.dz",
            password="Password123!",
            full_name="Session Test",
            phone_e164="+213550009911",
            roles=[Role.CUSTOMER],
        )
        session = create_session(user)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {session['accessToken']}")
        res = client.delete("/api/auth/sessions/not-a-uuid")
        self.assertEqual(res.status_code, 400)

    def test_telegram_registration_sets_password_fullname_pending_email_and_verifies(self) -> None:
        start = self.client.post(
            "/api/auth/telegram/start",
            {
                "phone": "+213555443322",
                "email": "Inscr@Forsa.dz",
                "isRegistration": True,
            },
            format="json",
        )
        self.assertEqual(start.status_code, 200)
        challenge_id = start.json()["challengeId"]
        AuthChallenge.objects.filter(id=challenge_id).update(code_hash=hash_string("123456"))

        verify = self.client.post(
            "/api/auth/telegram/verify",
            {
                "challengeId": challenge_id,
                "code": "123456",
                "role": "CUSTOMER",
                "isRegistration": True,
                "fullName": "Nadia Test",
                "email": "Inscr@Forsa.dz",
                "password": "Forsa2026!",
            },
            format="json",
        )
        self.assertEqual(verify.status_code, 200)
        body = verify.json()
        self.assertIsNone(body["user"]["email"])
        self.assertEqual(body["user"]["pendingEmail"], "inscr@forsa.dz")
        self.assertEqual(body["user"]["fullName"], "Nadia Test")
        self.assertFalse(body["user"]["emailVerified"])

        created = User.objects.get(phone_e164="+213555443322")
        self.assertTrue(created.has_usable_password())
        self.assertTrue(created.check_password("Forsa2026!"))

        dup = self.client.post(
            "/api/auth/telegram/start",
            {"phone": "+213555443322", "isRegistration": True},
            format="json",
        )
        self.assertEqual(dup.status_code, 409)

        email_ch = AuthChallenge.objects.get(
            user_id=str(created.id),
            purpose=ChallengePurpose.EMAIL_VERIFY,
            status=ChallengeStatus.PENDING,
        )
        AuthChallenge.objects.filter(id=email_ch.id).update(code_hash=hash_string("654321"))

        authed = APIClient()
        authed.credentials(HTTP_AUTHORIZATION=f"Bearer {body['accessToken']}")
        email_ok = authed.post("/api/auth/email/verify", {"code": "654321"}, format="json")
        self.assertEqual(email_ok.status_code, 200)

        me = authed.get("/api/users/me")
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.json()["user"]["email"], "inscr@forsa.dz")
        self.assertIsNone(me.json()["user"]["pendingEmail"])
        self.assertTrue(me.json()["user"]["emailVerified"])

    def test_telegram_registration_rejects_existing_phone_on_verify(self) -> None:
        User.objects.create_user(
            email="existant@forsa.dz",
            password="Password123!",
            full_name="Deja La",
            phone_e164="+213550119988",
            roles=[Role.CUSTOMER],
        )
        ch = AuthChallenge.objects.create(
            phone="+213550119988",
            purpose=ChallengePurpose.LOGIN,
            code_hash=hash_string("222333"),
            expires_at=timezone.now() + timedelta(minutes=5),
            status=ChallengeStatus.PENDING,
        )
        res = self.client.post(
            "/api/auth/telegram/verify",
            {
                "challengeId": str(ch.id),
                "code": "222333",
                "role": "CUSTOMER",
                "isRegistration": True,
                "fullName": "Pirate",
                "email": "pirate@forsa.dz",
                "password": "Password123!",
            },
            format="json",
        )
        self.assertEqual(res.status_code, 409)

    def test_telegram_merchant_registration_converts_existing_customer_account(self) -> None:
        """Même personne : un client existant dépose un dossier commerçant
        avec le même e-mail et le même numéro. Le démarrage et la
        vérification Telegram passent, le rôle MERCHANT est ajouté au
        compte (la confirmation du mode commerçant reste soumise à la
        boutique approuvée via SwitchModeView)."""
        user = User.objects.create_user(
            email="client2commercant@forsa.dz",
            password="Password123!",
            full_name="Cliente Existante",
            phone_e164="+213550778899",
            roles=[Role.CUSTOMER],
        )
        user.email_verified_at = timezone.now()
        user.save(update_fields=["email_verified_at"])

        # L'e-mail d'un AUTRE compte (numéro différent) reste bloqué.
        blocked = self.client.post(
            "/api/auth/telegram/start",
            {
                "phone": "+213666778899",
                "email": "client2commercant@forsa.dz",
                "isRegistration": True,
            },
            format="json",
        )
        self.assertEqual(blocked.status_code, 409)
        self.assertEqual(blocked.json()["error"]["code"], "EMAIL_ALREADY_USED")

        start = self.client.post(
            "/api/auth/telegram/start",
            {
                "phone": "+213550778899",
                "email": "client2commercant@forsa.dz",
                "isRegistration": True,
            },
            format="json",
        )
        self.assertEqual(start.status_code, 200)
        challenge_id = start.json()["challengeId"]
        AuthChallenge.objects.filter(id=challenge_id).update(code_hash=hash_string("334455"))

        verify = self.client.post(
            "/api/auth/telegram/verify",
            {
                "challengeId": challenge_id,
                "code": "334455",
                "role": "MERCHANT",
                "isRegistration": True,
                "fullName": "Cliente Existante",
                "email": "client2commercant@forsa.dz",
                "password": "Password123!",
            },
            format="json",
        )
        self.assertEqual(verify.status_code, 200)
        body = verify.json()
        self.assertTrue(body["user"]["emailVerified"])
        self.assertEqual(body["user"]["activeMode"], "merchant")

        user.refresh_from_db()
        self.assertEqual(user.roles, [Role.CUSTOMER, Role.MERCHANT])
        self.assertEqual(user.active_mode, "merchant")
        self.assertEqual(User.objects.filter(email__iexact="client2commercant@forsa.dz").count(), 1)

    def test_password_reset_sends_link_and_new_password_logs_in(self) -> None:
        """Mot de passe oublié : un LIEN /reset-password?token=... est envoyé
        (pas un code), valide 1 usage, puis le nouveau mot de passe connecte."""
        import time
        from urllib.parse import parse_qs, urlparse

        user = User.objects.create_user(
            email="oubli@forsa.dz",
            password="Ancien123!",
            full_name="Compte Oublié",
            phone_e164="+213550112233",
            roles=[Role.CUSTOMER],
        )
        user.email_verified_at = timezone.now()
        user.save(update_fields=["email_verified_at"])

        sent: list[dict] = []
        bus.subscribe_memory(["email.send"], lambda env: sent.append(env))

        start = self.client.post(
            "/api/auth/password-reset/start", {"email": "oubli@forsa.dz"}, format="json"
        )
        self.assertEqual(start.status_code, 202)

        # L'envoi est asynchrone (anti-énumération) : attendre le message.
        reset_url = None
        for _ in range(50):
            for env in sent:
                payload = env.get("payload") or {}
                if payload.get("template") == "password-reset":
                    reset_url = (payload.get("data") or {}).get("resetUrl")
            if reset_url:
                break
            time.sleep(0.05)
        self.assertIsNotNone(reset_url)
        self.assertIn("/reset-password?token=", reset_url)
        token = parse_qs(urlparse(reset_url).query)["token"][0]

        # Mot de passe faible : rejeté SANS brûler le token.
        weak = self.client.post(
            "/api/auth/recover/reset",
            {"token": token, "newPassword": "faible"},
            format="json",
        )
        self.assertEqual(weak.status_code, 400)

        done = self.client.post(
            "/api/auth/recover/reset",
            {"token": token, "newPassword": "Nouveau123!"},
            format="json",
        )
        self.assertEqual(done.status_code, 200)

        # Le lien est à usage unique.
        reuse = self.client.post(
            "/api/auth/recover/reset",
            {"token": token, "newPassword": "Autre12345!"},
            format="json",
        )
        self.assertEqual(reuse.status_code, 401)

        # Nouveau mot de passe actif, ancien refusé.
        login = self.client.post(
            "/api/auth/login",
            {"email": "oubli@forsa.dz", "password": "Nouveau123!"},
            format="json",
        )
        self.assertEqual(login.status_code, 200)
        old_login = self.client.post(
            "/api/auth/login",
            {"email": "oubli@forsa.dz", "password": "Ancien123!"},
            format="json",
        )
        self.assertNotEqual(old_login.status_code, 200)

        # E-mail inconnu : même réponse générique (pas d'énumération).
        unknown = self.client.post(
            "/api/auth/password-reset/start", {"email": "inconnu@forsa.dz"}, format="json"
        )
        self.assertEqual(unknown.status_code, 202)

    @override_settings(GOOGLE_CLIENT_ID="test-google-client-id")
    def test_google_login_refused_when_email_not_in_database(self) -> None:
        """Google réservé aux comptes FORSA existants : e-mail absent de la
        base -> 404 ACCOUNT_NOT_FOUND, et aucun compte créé."""
        payload = {
            "aud": "test-google-client-id",
            "iss": "https://accounts.google.com",
            "sub": "google-unknown-1",
            "email": "inconnu@gmail.com",
            "email_verified": "true",
            "name": "Inconnu",
        }
        fake_response = MagicMock(status_code=200)
        fake_response.json.return_value = payload
        with patch("authentication.views.http.get", return_value=fake_response):
            res = self.client.post(
                "/api/auth/google", {"idToken": "fake-token"}, format="json"
            )
        self.assertEqual(res.status_code, 404)
        self.assertEqual(res.json()["error"]["code"], "ACCOUNT_NOT_FOUND")
        self.assertFalse(User.objects.filter(email__iexact="inconnu@gmail.com").exists())

    @override_settings(GOOGLE_CLIENT_ID="test-google-client-id")
    def test_google_login_unverified_email_refused(self) -> None:
        payload = {
            "aud": "test-google-client-id",
            "iss": "https://accounts.google.com",
            "sub": "google-unverified-1",
            "email": "non-verifie@gmail.com",
            "email_verified": "false",
        }
        fake_response = MagicMock(status_code=200)
        fake_response.json.return_value = payload
        with patch("authentication.views.http.get", return_value=fake_response):
            res = self.client.post(
                "/api/auth/google", {"idToken": "fake-token"}, format="json"
            )
        self.assertEqual(res.status_code, 403)
        self.assertEqual(res.json()["error"]["code"], "EMAIL_NOT_VERIFIED")

    @override_settings(GOOGLE_CLIENT_ID="test-google-client-id")
    def test_google_login_existing_linked_account_succeeds(self) -> None:
        user = User.objects.create_user(
            email="lie@forsa.dz",
            password="Password123!",
            full_name="Compte Lie",
            phone_e164="+213550987654",
            roles=[Role.CUSTOMER],
        )
        SocialAccount.objects.create(
            provider="GOOGLE", provider_user_id="google-linked-1", user=user
        )
        payload = {
            "aud": "test-google-client-id",
            "iss": "https://accounts.google.com",
            "sub": "google-linked-1",
            "email": "lie@forsa.dz",
            "email_verified": "true",
        }
        fake_response = MagicMock(status_code=200)
        fake_response.json.return_value = payload
        with patch("authentication.views.http.get", return_value=fake_response):
            res = self.client.post(
                "/api/auth/google", {"idToken": "fake-token"}, format="json"
            )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["user"]["email"], "lie@forsa.dz")

    @override_settings(GOOGLE_CLIENT_ID="test-google-client-id")
    def test_google_login_existing_unlinked_account_auto_links_and_logs_in(self) -> None:
        """E-mail Google vérifié correspondant à un compte FORSA non lié :
        liaison automatique + connexion directe (sans mot de passe)."""
        user = User.objects.create_user(
            email="nonlie@forsa.dz",
            password="Password123!",
            full_name="Compte Non Lie",
            phone_e164="+213550987655",
            roles=[Role.CUSTOMER],
        )
        payload = {
            "aud": "test-google-client-id",
            "iss": "https://accounts.google.com",
            "sub": "google-unlinked-1",
            "email": "nonlie@forsa.dz",
            "email_verified": "true",
        }
        fake_response = MagicMock(status_code=200)
        fake_response.json.return_value = payload
        with patch("authentication.views.http.get", return_value=fake_response):
            res = self.client.post(
                "/api/auth/google", {"idToken": "fake-token"}, format="json"
            )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["user"]["email"], "nonlie@forsa.dz")
        self.assertTrue(
            SocialAccount.objects.filter(
                provider="GOOGLE", provider_user_id="google-unlinked-1", user=user
            ).exists()
        )

class AuthCookieSessionTest(TestCase):
    """La session durable est un cookie HttpOnly, jamais lisible par un XSS."""

    def setUp(self) -> None:
        self.client = APIClient()
        consumers.register_memory_handlers()
        User.objects.create_user(
            email="cookie@forsa.dz",
            password="Secret123!",
            full_name="Cookie Test",
        )

    def _login(self):
        res = self.client.post(
            "/api/auth/login",
            {"email": "cookie@forsa.dz", "password": "Secret123!"},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        return res

    def test_login_sets_httponly_cookies(self) -> None:
        res = self._login()
        access = res.cookies.get("forsa_access")
        refresh = res.cookies.get("forsa_refresh")

        self.assertIsNotNone(access)
        self.assertIsNotNone(refresh)
        self.assertTrue(access["httponly"])
        self.assertEqual(access["samesite"], "Lax")
        self.assertEqual(access["path"], "/")
        self.assertTrue(refresh["httponly"])
        self.assertEqual(refresh["samesite"], "Strict")
        self.assertEqual(refresh["path"], "/api/auth")

    def test_cookie_alone_authenticates_api_calls(self) -> None:
        self._login()
        # Aucun en-t�te Authorization : seul le cookie doit suffire.
        me = self.client.get("/api/users/me")
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.json()["user"]["email"], "cookie@forsa.dz")

    def test_refresh_rotates_from_cookie_only(self) -> None:
        login = self._login()
        old_refresh = login.cookies["forsa_refresh"].value

        rotated = self.client.post("/api/auth/refresh", {}, format="json")
        self.assertEqual(rotated.status_code, 200)
        self.assertNotEqual(rotated.cookies["forsa_refresh"].value, old_refresh)

    def test_logout_clears_cookies(self) -> None:
        self._login()
        res = self.client.post("/api/auth/logout", {}, format="json")

        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.cookies["forsa_access"]["max-age"], 0)
        self.assertEqual(res.cookies["forsa_refresh"]["max-age"], 0)
        # Le cookie d'acc�s effac� ne doit plus authentifier.
        self.client.cookies.clear()
        self.assertEqual(self.client.get("/api/users/me").status_code, 401)
