"""Tests unitaires et d'intégration complets pour MS5 (Django)."""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from django.test import Client, TestCase, override_settings

from notifications import business_events, email_worker, ingest, telegram
from notifications.email_consumer import handle_email_send
from notifications.email_sender import (
    LogMaskedEmailSender,
    SmtpEmailSender,
    create_email_sender,
    sanitize_smtp_error,
)
from notifications.email_templates import render_email
from notifications.event_key import resolve_business_event_key, resolve_event_key
from notifications.models import (
    Contact,
    Notification,
    NotificationChannel,
    NotificationStatus,
    ProcessedEvent,
    Shop,
)
from ops.auth import reset_public_key_cache
from ops.events import bus


def _generate_rsa_pair() -> tuple[str, str]:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    priv_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    pub_pem = (
        private_key.public_key()
        .public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        .decode("utf-8")
    )
    return priv_pem, pub_pem


class HealthTests(TestCase):
    def test_health_endpoint(self) -> None:
        res = Client().get("/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["service"], "ms5-notifications")
        self.assertEqual(body["status"], "UP")


class NotificationsApiTests(TestCase):
    def setUp(self) -> None:
        self.priv_pem, self.pub_pem = _generate_rsa_pair()
        reset_public_key_cache()
        self.user_id = str(uuid.uuid4())
        self.other_user_id = str(uuid.uuid4())
        self.token = jwt.encode(
            {"sub": self.user_id, "roles": ["CUSTOMER"]},
            self.priv_pem,
            algorithm="RS256",
        )
        self.auth_headers = {"HTTP_AUTHORIZATION": f"Bearer {self.token}"}

    def tearDown(self) -> None:
        reset_public_key_cache()

    def test_requires_authentication(self) -> None:
        res = Client().get("/api/notifications")
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()["error"]["code"], "UNAUTHORIZED")

    def test_accepts_httponly_cookie_session(self) -> None:
        """Le SPA n'envoie plus de Bearer : le cookie HttpOnly de MS1 suffit."""
        client = Client()
        client.cookies["forsa_access"] = self.token
        with patch.dict("os.environ", {"JWT_PUBLIC_KEY": self.pub_pem}):
            res = client.get("/api/notifications")
        self.assertEqual(res.status_code, 200)

    def test_public_key_fetched_from_ms1_url(self) -> None:
        """MS1_PUBLIC_KEY_URL : la clé du signataire est récupérée auprès de
        MS1 (prioritaire sur un fichier local potentiellement périmé)."""

        class _FakeResponse:
            status = 200

            def __init__(self, body: bytes) -> None:
                self._body = body

            def read(self) -> bytes:
                return self._body

            def __enter__(self):
                return self

            def __exit__(self, *exc) -> bool:
                return False

        env = {
            "JWT_PUBLIC_KEY": "",
            "JWT_PUBLIC_KEY_PATH": "",
            "MS1_PUBLIC_KEY_URL": "http://ms1.invalid/api/auth/public-key",
        }
        with patch.dict("os.environ", env), patch(
            "ops.auth.urllib.request.urlopen",
            return_value=_FakeResponse(self.pub_pem.encode("utf-8")),
        ):
            reset_public_key_cache()
            res = Client().get("/api/notifications", **self.auth_headers)
            self.assertEqual(res.status_code, 200)

    def test_list_returns_only_in_app_with_pagination_and_unread_count(self) -> None:
        with patch.dict("os.environ", {"JWT_PUBLIC_KEY": self.pub_pem}):
            reset_public_key_cache()
            n1 = Notification.objects.create(
                user_id=self.user_id,
                type="reservation.created",
                title="Réservation 1",
                body="Body 1",
                channel=NotificationChannel.IN_APP,
                status=NotificationStatus.SENT,
            )
            Notification.objects.create(
                user_id=self.user_id,
                type="reservation.accepted",
                title="Réservation 2",
                body="Body 2",
                channel=NotificationChannel.IN_APP,
                status=NotificationStatus.SENT,
                read_at=datetime.now(timezone.utc),
            )
            # EMAIL rows and other users' rows must not appear
            Notification.objects.create(
                user_id=self.user_id,
                type="reservation.created",
                title="Email row",
                body="Email body",
                channel=NotificationChannel.EMAIL,
                status=NotificationStatus.QUEUED,
                template="reservation-created",
            )
            Notification.objects.create(
                user_id=self.other_user_id,
                type="reservation.created",
                title="Other user",
                body="Other body",
                channel=NotificationChannel.IN_APP,
                status=NotificationStatus.SENT,
            )

            res = Client().get("/api/notifications?page=1&limit=10", **self.auth_headers)
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertEqual(body["total"], 2)
            self.assertEqual(body["unreadCount"], 1)
            self.assertEqual(len(body["items"]), 2)

            unread_res = Client().get("/api/notifications?unread=true", **self.auth_headers)
            self.assertEqual(unread_res.status_code, 200)
            unread_body = unread_res.json()
            self.assertEqual(unread_body["total"], 1)
            self.assertEqual(unread_body["unreadCount"], 1)
            self.assertEqual(unread_body["items"][0]["id"], str(n1.id))

    def test_mark_read_and_read_all(self) -> None:
        with patch.dict("os.environ", {"JWT_PUBLIC_KEY": self.pub_pem}):
            reset_public_key_cache()
            own = Notification.objects.create(
                user_id=self.user_id,
                type="merchant.approved",
                title="Approuvé",
                body="Body",
                channel=NotificationChannel.IN_APP,
                status=NotificationStatus.SENT,
            )
            other = Notification.objects.create(
                user_id=self.other_user_id,
                type="merchant.approved",
                title="Other",
                body="Body",
                channel=NotificationChannel.IN_APP,
                status=NotificationStatus.SENT,
            )

            bad = Client().patch("/api/notifications/not-a-uuid/read", **self.auth_headers)
            self.assertEqual(bad.status_code, 400)

            not_found = Client().patch(f"/api/notifications/{other.id}/read", **self.auth_headers)
            self.assertEqual(not_found.status_code, 404)

            ok = Client().patch(f"/api/notifications/{own.id}/read", **self.auth_headers)
            self.assertEqual(ok.status_code, 200)
            self.assertIsNotNone(ok.json()["notification"]["readAt"])

            Notification.objects.create(
                user_id=self.user_id,
                type="user.reactivated",
                title="Réactivé",
                body="Body",
                channel=NotificationChannel.IN_APP,
                status=NotificationStatus.SENT,
            )
            all_res = Client().post("/api/notifications/read-all", **self.auth_headers)
            self.assertEqual(all_res.status_code, 200)
            self.assertEqual(all_res.json()["updated"], 1)

    def test_read_all_ignores_email_rows(self) -> None:
        with patch.dict("os.environ", {"JWT_PUBLIC_KEY": self.pub_pem}):
            reset_public_key_cache()
            in_app = Notification.objects.create(
                user_id=self.user_id,
                type="reservation.created",
                title="In-app",
                body="In-app body",
                channel=NotificationChannel.IN_APP,
                status=NotificationStatus.SENT,
            )
            email_row = Notification.objects.create(
                user_id=self.user_id,
                type="reservation.created",
                title="Email row",
                body="Email body",
                channel=NotificationChannel.EMAIL,
                status=NotificationStatus.SENT,
                template="reservation-created",
            )

            res = Client().post("/api/notifications/read-all", **self.auth_headers)
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["updated"], 1)

            in_app.refresh_from_db()
            email_row.refresh_from_db()
            self.assertIsNotNone(in_app.read_at)
            self.assertIsNone(email_row.read_at)


class IngestAndBusinessEventsTests(TestCase):
    def test_ingest_user_registered_and_shop_created_idempotent(self) -> None:
        uid = str(uuid.uuid4())
        sid = str(uuid.uuid4())
        evt = {
            "eventId": "evt-user-1",
            "type": "user.registered",
            "payload": {
                "userId": uid,
                "email": "asma@forsa.dz",
                "role": "MERCHANT",
                "fullName": "Asma",
            },
        }
        ingest.handle_user_registered(evt)
        ingest.handle_user_registered(evt)

        self.assertEqual(Contact.objects.filter(user_id=uid).count(), 1)
        self.assertEqual(
            Notification.objects.filter(user_id=uid, channel=NotificationChannel.EMAIL).count(),
            1,
        )

        shop_evt = {
            "eventId": "evt-shop-1",
            "type": "shop.created",
            "payload": {"shopId": sid, "userId": uid, "name": "Boulangerie El Amal"},
        }
        ingest.handle_shop_created(shop_evt)
        self.assertEqual(Shop.objects.get(shop_id=sid).name, "Boulangerie El Amal")

    def test_reservation_created_notifies_customer_with_code_and_merchant_without_code(self) -> None:
        customer_id = str(uuid.uuid4())
        merchant_id = str(uuid.uuid4())
        shop_id = str(uuid.uuid4())
        res_id = str(uuid.uuid4())
        offer_id = str(uuid.uuid4())

        Contact.objects.create(user_id=customer_id, email="client@forsa.dz", role="CUSTOMER")
        Contact.objects.create(user_id=merchant_id, email="merchant@forsa.dz", role="MERCHANT")
        Shop.objects.create(shop_id=shop_id, user_id=merchant_id, name="Chez Ali")

        business_events.handle_reservation_event(
            {
                "eventId": "evt-res-1",
                "type": "reservation.created",
                "payload": {
                    "reservationId": res_id,
                    "customerId": customer_id,
                    "shopId": shop_id,
                    "offerId": offer_id,
                    "quantity": 2,
                    "code": "987654",
                },
            }
        )

        cust_notifs = Notification.objects.filter(user_id=customer_id)
        merch_notifs = Notification.objects.filter(user_id=merchant_id)
        self.assertEqual(cust_notifs.count(), 2)
        self.assertEqual(merch_notifs.count(), 2)
        self.assertIn("987654", cust_notifs.get(channel=NotificationChannel.IN_APP).body)
        self.assertNotIn("987654", merch_notifs.get(channel=NotificationChannel.IN_APP).body)

    def test_reservation_created_self_heals_missing_shop_from_payload(self) -> None:
        customer_id = str(uuid.uuid4())
        merchant_id = str(uuid.uuid4())
        shop_id = str(uuid.uuid4())
        res_id = str(uuid.uuid4())
        offer_id = str(uuid.uuid4())

        Contact.objects.create(user_id=customer_id, email="client2@forsa.dz", role="CUSTOMER")
        Contact.objects.create(user_id=merchant_id, email="merchant2@forsa.dz", role="MERCHANT")
        # Aucune boutique en base : le payload enrichi doit permettre de la créer.
        self.assertFalse(Shop.objects.filter(shop_id=shop_id).exists())

        business_events.handle_reservation_event(
            {
                "eventId": "evt-res-selfheal-1",
                "type": "reservation.created",
                "payload": {
                    "reservationId": res_id,
                    "customerId": customer_id,
                    "merchantId": merchant_id,
                    "shopId": shop_id,
                    "shopName": "Boutique SelfHeal",
                    "offerId": offer_id,
                    "quantity": 1,
                    "code": "135790",
                },
            }
        )

        shop = Shop.objects.get(shop_id=shop_id)
        self.assertEqual(str(shop.user_id), merchant_id)
        self.assertEqual(shop.name, "Boutique SelfHeal")
        merch_notifs = Notification.objects.filter(user_id=merchant_id)
        self.assertEqual(merch_notifs.count(), 2)
        self.assertNotIn("135790", merch_notifs.get(channel=NotificationChannel.IN_APP).body)

    def test_business_event_key_deduplicates_merchant_decisions(self) -> None:
        shop_id = str(uuid.uuid4())
        user_id = str(uuid.uuid4())
        Shop.objects.create(shop_id=shop_id, user_id=user_id, name="Bio Shop")

        e1 = {
            "eventId": "producer-a-1",
            "type": "merchant.approved",
            "payload": {"shopId": shop_id, "userId": user_id, "decidedAt": "2026-12-10T10:00:00Z"},
        }
        e2 = {
            "eventId": "producer-b-2",
            "type": "merchant.approved",
            "payload": {"shopId": shop_id, "userId": user_id, "decidedAt": "2026-12-10T10:00:00Z"},
        }
        self.assertEqual(resolve_business_event_key(e1), resolve_business_event_key(e2))
        business_events.handle_merchant_event(e1)
        business_events.handle_merchant_event(e2)
        self.assertEqual(
            Notification.objects.filter(user_id=user_id, channel=NotificationChannel.IN_APP).count(),
            1,
        )

    def test_merchant_decision_email_falls_back_to_payload_when_contact_missing(self) -> None:
        """Décision admin : si Contact/Shop MS5 manquent (ingestion ratée),
        le payload (shopName + email) suffit à créer l'e-mail commerçant."""
        shop_id = str(uuid.uuid4())
        user_id = str(uuid.uuid4())
        evt = {
            "eventId": "evt-merchant-fallback-1",
            "type": "merchant.suspended",
            "payload": {
                "shopId": shop_id,
                "shopName": "Épicerie Test",
                "userId": user_id,
                "merchantId": user_id,
                "email": "marchand-test@forsa.dz",
                "reason": "Signalements répétés",
            },
        }
        business_events.handle_merchant_event(evt)

        email_row = Notification.objects.get(
            user_id=user_id, channel=NotificationChannel.EMAIL, template="merchant-suspended"
        )
        self.assertEqual(email_row.data.get("shopName"), "Épicerie Test")
        self.assertEqual(email_row.data.get("reason"), "Signalements répétés")
        self.assertEqual(Contact.objects.get(user_id=user_id).email, "marchand-test@forsa.dz")
        self.assertEqual(Shop.objects.get(shop_id=shop_id).name, "Épicerie Test")

    def test_resolve_event_key_is_deterministic_regardless_of_key_order(self) -> None:
        e1 = {"type": "offer.date_verified", "payload": {"a": 1, "b": {"y": 2, "x": 3}}}
        e2 = {"type": "offer.date_verified", "payload": {"b": {"x": 3, "y": 2}, "a": 1}}
        self.assertEqual(resolve_event_key(e1), resolve_event_key(e2))

    def test_review_created_notifies_shop_owner_and_ignores_unknown_shop(self) -> None:
        merchant_id = str(uuid.uuid4())
        shop_id = str(uuid.uuid4())
        review_id = str(uuid.uuid4())
        offer_id = str(uuid.uuid4())
        customer_id = str(uuid.uuid4())

        Contact.objects.create(user_id=merchant_id, email="owner@forsa.dz", role="MERCHANT")
        Shop.objects.create(shop_id=shop_id, user_id=merchant_id, name="Pâtisserie Délice")

        evt = {
            "eventId": "evt-rev-1",
            "type": "review.created",
            "payload": {
                "reviewId": review_id,
                "shopId": shop_id,
                "offerId": offer_id,
                "customerId": customer_id,
                "rating": 5,
                "createdAt": "2026-12-14T20:00:00Z",
            },
        }
        business_events.handle_review_event(evt)
        business_events.handle_review_event({**evt, "eventId": "evt-rev-duplicate"})

        notifs = Notification.objects.filter(user_id=merchant_id)
        self.assertEqual(notifs.count(), 2)
        in_app = notifs.get(channel=NotificationChannel.IN_APP)
        email_row = notifs.get(channel=NotificationChannel.EMAIL)
        self.assertEqual(in_app.type, "review.created")
        self.assertIn("5/5", in_app.body)
        self.assertIn("Pâtisserie Délice", in_app.body)
        self.assertEqual(email_row.template, "review-created")

        business_events.handle_review_event(
            {
                "eventId": "evt-rev-missing-shop",
                "type": "review.created",
                "payload": {
                    "reviewId": str(uuid.uuid4()),
                    "shopId": str(uuid.uuid4()),
                    "rating": 4,
                    "createdAt": "2026-12-14T20:05:00Z",
                },
            }
        )
        self.assertEqual(Notification.objects.filter(user_id=merchant_id).count(), 2)


class EmailPipelineTests(TestCase):
    def test_email_consumer_valid_invalid_and_idempotent(self) -> None:
        evt = {
            "eventId": "evt-email-1",
            "occurredAt": datetime.now(timezone.utc).isoformat(),
            "payload": {"to": "client@forsa.dz", "template": "verify", "code": "123456"},
        }
        with patch("notifications.email_consumer._sender.send", return_value=True) as mock_send:
            handle_email_send(evt)
            handle_email_send(evt)
            self.assertEqual(mock_send.call_count, 1)
        self.assertTrue(ProcessedEvent.objects.filter(event_id="evt-email-1").exists())

        with self.assertRaises(ValueError):
            handle_email_send(
                {
                    "eventId": "evt-email-bad",
                    "payload": {"to": "client@forsa.dz", "template": "unknown-tpl"},
                }
            )

    def test_email_worker_sends_retries_and_redacts_pii(self) -> None:
        uid = str(uuid.uuid4())
        Contact.objects.create(user_id=uid, email="secret.user@forsa.dz", role="CUSTOMER")
        notif = Notification.objects.create(
            user_id=uid,
            type="user.registered",
            title="Bienvenue",
            body="Body",
            data={"fullName": "Test", "locale": "fr"},
            channel=NotificationChannel.EMAIL,
            status=NotificationStatus.QUEUED,
            template="welcome",
        )

        failing_sender = MagicMock()
        failing_sender.send.side_effect = RuntimeError("SMTP error for secret.user@forsa.dz")
        sent = email_worker.process_pending_emails(
            now=datetime.now(timezone.utc),
            sender=failing_sender,
            max_attempts=2,
            retry_base_ms=1000,
        )
        self.assertEqual(sent, 0)
        notif.refresh_from_db()
        self.assertEqual(notif.status, NotificationStatus.QUEUED)
        self.assertEqual(notif.attempts, 1)
        self.assertNotIn("secret.user@forsa.dz", notif.last_error or "")

        ok_sender = MagicMock()
        ok_sender.send.return_value = True
        sent_ok = email_worker.process_pending_emails(
            now=datetime.now(timezone.utc) + timedelta(seconds=5),
            sender=ok_sender,
            max_attempts=2,
            retry_base_ms=1000,
        )
        self.assertEqual(sent_ok, 1)
        notif.refresh_from_db()
        self.assertEqual(notif.status, NotificationStatus.SENT)
        self.assertIsNone(notif.last_error)

    @override_settings(EMAIL_DRIVER="mailpit", SMTP_HOST="127.0.0.1", SMTP_PORT=1025, SMTP_PASS="s3cret")
    def test_mailpit_sender_skips_tls_and_sanitizes_errors(self) -> None:
        with patch("notifications.email_sender.smtplib.SMTP") as mock_smtp:
            instance = mock_smtp.return_value.__enter__.return_value
            sender = SmtpEmailSender()
            ok = sender.send(to="user@forsa.dz", template="verify", code="654321")
            self.assertTrue(ok)
            self.assertFalse(instance.starttls.called)
            self.assertTrue(instance.send_message.called)

        sanitized = sanitize_smtp_error("auth failed for user@forsa.dz pass=s3cret", "user@forsa.dz")
        self.assertNotIn("user@forsa.dz", sanitized)
        self.assertNotIn("s3cret", sanitized)

    def test_email_templates_escape_html_and_support_arabic(self) -> None:
        rendered_fr = render_email(
            "merchant-rejected",
            {"shopName": "<script>alert(1)</script>", "reason": "Doc & invalide"},
            "fr",
        )
        self.assertNotIn("<script>", rendered_fr.html)
        self.assertIn("&lt;script&gt;", rendered_fr.html)

        rendered_ar = render_email("verify", {"code": "112233"}, "ar")
        self.assertIn('direction: rtl', rendered_ar.html)
        self.assertIn("112233", rendered_ar.text)

    def test_password_reset_template_contains_link_not_code(self) -> None:
        url = "http://localhost:5173/reset-password?token=abc123-token"
        rendered = render_email("password-reset", {"resetUrl": url}, "fr")
        self.assertIn("Réinitialisation", rendered.subject)
        self.assertIn(url, rendered.text)
        self.assertIn(f'href="{url}"', rendered.html)
        self.assertIn("Réinitialiser mon mot de passe", rendered.html)


class TelegramBotTests(TestCase):
    def setUp(self) -> None:
        telegram.pending_challenges.clear()
        telegram.chat_to_challenge.clear()
        bus.clear_memory_handlers()

    def test_telegram_challenge_start_contact_received_and_rejected(self) -> None:
        received_events: list[dict] = []
        rejected_events: list[dict] = []
        bus.subscribe_memory(["telegram.contact.received"], lambda e: received_events.append(e))
        bus.subscribe_memory(["telegram.contact.rejected"], lambda e: rejected_events.append(e))

        nonce = "abc123nonce"
        nonce_hash = telegram.hash_string(nonce)
        expires_at = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()

        telegram.handle_challenge_created(
            {
                "payload": {
                    "challengeId": "ch-1",
                    "nonceHash": nonce_hash,
                    "phone": "+213550123456",
                    "expiresAt": expires_at,
                }
            }
        )

        with patch("notifications.telegram.send_telegram_message") as mock_send:
            telegram.handle_telegram_update(
                {"message": {"chat": {"id": 42}, "from": {"id": 42}, "text": f"/start {nonce}"}}
            )
            self.assertTrue(mock_send.called)

            telegram.handle_telegram_update(
                {
                    "message": {
                        "chat": {"id": 42},
                        "from": {"id": 42},
                        "contact": {"phone_number": "0661000000", "user_id": 42},
                    }
                }
            )
            self.assertEqual(len(rejected_events), 1)
            self.assertEqual(rejected_events[0]["payload"]["reason"], "PHONE_MISMATCH")

            telegram.handle_telegram_update(
                {"message": {"chat": {"id": 42}, "from": {"id": 42}, "text": f"/start {nonce}"}}
            )
            telegram.handle_telegram_update(
                {
                    "message": {
                        "chat": {"id": 42},
                        "from": {"id": 42},
                        "contact": {"phone_number": "+213550123456", "user_id": 42},
                    }
                }
            )
            self.assertEqual(len(received_events), 1)
            self.assertEqual(received_events[0]["payload"]["challengeId"], "ch-1")

    @override_settings(DEBUG=False, TELEGRAM_BOT_TOKEN="")
    def test_empty_telegram_token_disables_poller_in_production(self) -> None:
        """Un token Telegram vide désactive le poller sans faire échouer le démarrage."""
        telegram.stop_telegram_bot()
        with patch("notifications.telegram.threading.Thread") as mock_thread:
            telegram.start_telegram_bot()
            self.assertFalse(mock_thread.called)


class MultiNodeDemoSafetyTests(TestCase):
    @override_settings(EMAIL_DRIVER="log")
    def test_log_driver_creates_log_masked_sender(self) -> None:
        sender = create_email_sender()
        self.assertIsInstance(sender, LogMaskedEmailSender)
        self.assertTrue(sender.send(to="demo@forsa.dz", template="verify", code="654321"))

    @override_settings(EMAIL_DRIVER="smtp", SMTP_HOST="")
    def test_smtp_sender_without_host_is_non_fatal(self) -> None:
        sender = SmtpEmailSender()
        self.assertFalse(sender.send(to="demo@forsa.dz", template="verify", code="123456"))

    def test_email_consumer_queues_retry_and_never_crashes_on_smtp_failure(self) -> None:
        uid = str(uuid.uuid4())
        Contact.objects.create(user_id=uid, email="campus@forsa.dz", role="CUSTOMER")
        evt = {
            "eventId": "evt-smtp-blocked-1",
            "occurredAt": datetime.now(timezone.utc).isoformat(),
            "payload": {"to": "campus@forsa.dz", "template": "verify", "code": "987654"},
        }
        with patch(
            "notifications.email_consumer._sender.send",
            side_effect=TimeoutError("Port 587 blocked on campus WiFi"),
        ):
            handle_email_send(evt)

        self.assertTrue(ProcessedEvent.objects.filter(event_id="evt-smtp-blocked-1").exists())
        queued = Notification.objects.filter(
            user_id=uid, channel=NotificationChannel.EMAIL, status=NotificationStatus.QUEUED
        ).first()
        self.assertIsNotNone(queued)
        self.assertEqual(queued.attempts, 1)
        self.assertEqual(queued.template, "verify")

    @override_settings(EMAIL_DRIVER="log", ADMIN_ALERT_EMAIL="forsatest35@gmail.com")
    def test_admin_signup_alert_sent_once_and_non_fatal_on_smtp_error(self) -> None:
        rendered = render_email(
            "admin-user-registered",
            {
                "fullName": "<script>Ali</script>",
                "email": "ali@forsa.dz",
                "role": "CUSTOMER",
                "userId": "u-1",
            },
            "fr",
        )
        self.assertNotIn("<script>", rendered.html)
        self.assertIn("&lt;script&gt;Ali&lt;/script&gt;", rendered.html)

        uid = str(uuid.uuid4())
        evt = {
            "eventId": "evt-admin-alert-1",
            "payload": {
                "userId": uid,
                "email": "ali@forsa.dz",
                "fullName": "Ali",
                "role": "CUSTOMER",
            },
        }
        mock_sender = MagicMock()
        mock_sender.send.side_effect = RuntimeError("SMTP down")
        with patch("notifications.ingest.create_email_sender", return_value=mock_sender):
            ingest.handle_user_registered(evt)
            ingest.handle_user_registered(evt)

        self.assertEqual(mock_sender.send.call_count, 1)
        call_kwargs = mock_sender.send.call_args.kwargs
        self.assertEqual(call_kwargs["to"], "forsatest35@gmail.com")
        self.assertEqual(call_kwargs["template"], "admin-user-registered")
        self.assertEqual(call_kwargs["data"]["email"], "ali@forsa.dz")

    def test_supabase_transaction_pooler_disables_prepared_statements(self) -> None:
        from config.settings import _parse_database_url

        cfg = _parse_database_url(
            "postgresql://postgres.demo:secret@aws-1-eu-west-1.pooler.supabase.com:6543/postgres"
        )
        self.assertEqual(cfg["CONN_MAX_AGE"], 0)
        self.assertFalse(cfg["CONN_HEALTH_CHECKS"])
        self.assertEqual(cfg["OPTIONS"]["sslmode"], "require")
        self.assertIsNone(cfg["OPTIONS"]["prepare_threshold"])
