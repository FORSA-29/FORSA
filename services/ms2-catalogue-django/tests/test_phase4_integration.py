"""Phase 4 integration, MS1 JWT parity, category seed, E2E lifecycle, and Prisma cutover tests."""

from __future__ import annotations

import copy
import io
import json
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone as dt_timezone
from pathlib import Path
from unittest.mock import patch

import psycopg
from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import connections
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from PIL import Image
from rest_framework.test import APITestCase

from catalogue.expiration import check_and_expire_offers
from catalogue.management.commands.seed_categories import CANONICAL_CATEGORIES
from catalogue.models import Category, Offer, OfferStatus
from common.algiers import algiers_calendar_date
from common.auth import reset_public_key_cache
from common.cutover import CutoverValidationError, run_prisma_cutover
from inventory.models import MovementType, StockMovement
from messaging.consumers import dispatch_queue_message
from shops.models import ShopSnapshot
from tests.api_helpers import assert_error, future, past
from tests.test_jwt_auth import PRIVATE_KEY_2, PUBLIC_KEY_1, _sign_token


def _ms1_real_payload(**overrides) -> dict:
    """Exact claim structure produced by MS1 ``session.service.ts`` / ``switchMode``."""
    now = datetime.now(dt_timezone.utc)
    payload = {
        "sub": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "roles": ["CUSTOMER", "MERCHANT"],
        "mode": "merchant",
        "shopStatus": "APPROVED",
        "role": "CUSTOMER",  # MS1 sets role = roles[0] even in merchant mode
        "email": "bakery@forsa.dz",
        "emailVerified": True,
        "phone": "+213555000111",
        "fullName": "Boulangerie Alger",
        "shopId": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        "merchantId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "iss": "forsa-ms1-accounts",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=15)).timestamp()),
    }
    payload.update(overrides)
    return payload


def _jpeg_upload(name: str = "sample.jpg") -> SimpleUploadedFile:
    buf = io.BytesIO()
    Image.new("RGB", (600, 400), color=(20, 120, 60)).save(buf, format="JPEG")
    return SimpleUploadedFile(name, buf.getvalue(), content_type="image/jpeg")


def _envelope(event_type: str, payload: dict) -> bytes:
    return json.dumps(
        {
            "eventId": str(uuid.uuid4()),
            "type": event_type,
            "occurredAt": "2026-12-01T10:00:00.000Z",
            "payload": payload,
        }
    ).encode("utf-8")


@override_settings(
    MS1_PUBLIC_KEY_URL="http://ms1:3001/api/auth/public-key",
    MS1_JWT_PUBLIC_KEY=PUBLIC_KEY_1,
)
class MS1RealTokenInteroperabilityTests(APITestCase):
    def setUp(self) -> None:
        reset_public_key_cache()
        self.cat = Category.objects.create(
            slug="bakeries",
            name_fr="Boulangeries",
            name_ar="مخابز",
            icon="croissant",
            sort_order=1,
        )
        self.shop = ShopSnapshot.objects.create(
            id="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            name="Boulangerie Alger",
            address="12 Rue Didouche Mourad",
            latitude=36.7725,
            longitude=3.0588,
            status="ACTIVE",
            merchant_id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        )

    def tearDown(self) -> None:
        reset_public_key_cache()

    def test_ms1_merchant_mode_with_role_customer_and_shop_status_approved_succeeds(self) -> None:
        token = _sign_token(_ms1_real_payload())
        resp = self.client.post(
            "/api/offers",
            {
                "shopId": self.shop.id,
                "categoryId": self.cat.id,
                "name": "Panier MS1 Interop",
                "description": "Offre testée avec un vrai jeton multi-rôles MS1.",
                "productType": "FRESH",
                "sameDayExpiry": False,
                "originalPrice": 500,
                "discountedPrice": 250,
                "quantityAvailable": 3,
                "expiresAt": future(1).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                "productExpiryDate": future(2).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            },
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertEqual(resp.json()["data"]["merchantId"], self.shop.merchant_id)

    def test_ms1_customer_mode_is_blocked_even_when_roles_contains_merchant(self) -> None:
        token = _sign_token(_ms1_real_payload(mode="customer"))
        resp_mine = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        assert_error(
            self,
            resp_mine,
            403,
            "FORBIDDEN",
            "Role 'CUSTOMER' cannot access this resource.",
        )

        resp_create = self.client.post(
            "/api/offers",
            {},
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        assert_error(
            self,
            resp_create,
            403,
            "FORBIDDEN",
            "Role 'CUSTOMER' cannot access this resource.",
        )

    def test_ms1_suspended_missing_shop_id_forged_mode_and_bad_signature(self) -> None:
        suspended = _sign_token(_ms1_real_payload(shopStatus="SUSPENDED"))
        assert_error(
            self,
            self.client.post("/api/offers", {}, format="json", HTTP_AUTHORIZATION=f"Bearer {suspended}"),
            403,
            "FORBIDDEN",
            "Your account has been suspended. You cannot publish offers.",
        )

        missing_shop = _sign_token(_ms1_real_payload(shopId=""))
        assert_error(
            self,
            self.client.get("/api/offers/mine", HTTP_AUTHORIZATION=f"Bearer {missing_shop}"),
            401,
            "UNAUTHORIZED",
            "Invalid token",
        )

        forged_mode = _sign_token(_ms1_real_payload(roles=["CUSTOMER"], mode="merchant"))
        assert_error(
            self,
            self.client.get("/api/offers/mine", HTTP_AUTHORIZATION=f"Bearer {forged_mode}"),
            401,
            "UNAUTHORIZED",
            "Invalid token",
        )

        bad_sig = _sign_token(_ms1_real_payload(), private_key=PRIVATE_KEY_2)
        with override_settings(MS1_PUBLIC_KEY_URL=""):
            assert_error(
                self,
                self.client.get("/api/offers/mine", HTTP_AUTHORIZATION=f"Bearer {bad_sig}"),
                401,
                "UNAUTHORIZED",
                "Invalid token",
            )

    def test_ms1_pending_shop_status_rejects_merchant_writes_with_403(self) -> None:
        now = datetime.now(dt_timezone.utc)
        pending_payload = _ms1_real_payload(
            roles=["CUSTOMER", "MERCHANT"],
            role="CUSTOMER",
            mode="merchant",
            shopStatus="PENDING",
            shopId=self.shop.id,
            nbf=int((now - timedelta(minutes=1)).timestamp()),
        )
        pending_token = _sign_token(pending_payload)

        resp = self.client.post(
            "/api/offers",
            {},
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {pending_token}",
        )
        assert_error(
            self,
            resp,
            403,
            "FORBIDDEN",
            "Your merchant account must be approved to perform this action.",
        )

    def test_ms1_missing_or_malformed_mode_handling(self) -> None:
        # Token with roles claiming MERCHANT without explicit mode -> rejected (401)
        missing_mode_merchant = _ms1_real_payload(role="MERCHANT", roles=["CUSTOMER", "MERCHANT"])
        del missing_mode_merchant["mode"]
        assert_error(
            self,
            self.client.get(
                "/api/offers/mine",
                HTTP_AUTHORIZATION=f"Bearer {_sign_token(missing_mode_merchant)}",
            ),
            401,
            "UNAUTHORIZED",
            "Invalid token",
        )

        # Malformed mode values -> rejected (401)
        for bad_mode in ("", "owner", 123):
            malformed = _ms1_real_payload(mode=bad_mode)
            assert_error(
                self,
                self.client.get(
                    "/api/offers/mine",
                    HTTP_AUTHORIZATION=f"Bearer {_sign_token(malformed)}",
                ),
                401,
                "UNAUTHORIZED",
                "Invalid token",
            )

        # Pure customer token missing mode remains accepted as CUSTOMER (403 on merchant route)
        customer_no_mode = _ms1_real_payload(
            role="CUSTOMER",
            roles=["CUSTOMER"],
            shopId=None,
            shopStatus=None,
            merchantId=None,
        )
        del customer_no_mode["mode"]
        assert_error(
            self,
            self.client.get(
                "/api/offers/mine",
                HTTP_AUTHORIZATION=f"Bearer {_sign_token(customer_no_mode)}",
            ),
            403,
            "FORBIDDEN",
            "Role 'CUSTOMER' cannot access this resource.",
        )


class CategorySeedTests(TestCase):
    def test_seed_categories_populates_canonical_eight_and_is_idempotent(self) -> None:
        out1 = io.StringIO()
        call_command("seed_categories", stdout=out1)
        self.assertIn("created=8, already_present=0", out1.getvalue())
        self.assertEqual(Category.objects.count(), 8)

        # Simulate operator customization + extra custom category
        bakery = Category.objects.get(slug="bakeries")
        bakery.name_fr = "Boulangerie Custom"
        bakery.save(update_fields=["name_fr"])
        Category.objects.create(
            slug="custom-artisan",
            name_fr="Artisanat Local",
            name_ar="حرف محلية",
            icon="craft",
            sort_order=99,
        )

        out2 = io.StringIO()
        call_command("seed_categories", stdout=out2)
        self.assertIn("created=0, already_present=8", out2.getvalue())
        self.assertEqual(Category.objects.count(), 9)

        bakery.refresh_from_db()
        self.assertEqual(bakery.name_fr, "Boulangerie Custom")
        self.assertEqual(
            list(
                Category.objects.filter(
                    slug__in=[c["slug"] for c in CANONICAL_CATEGORIES]
                )
                .order_by("sort_order")
                .values_list("slug", flat=True)
            ),
            [c["slug"] for c in CANONICAL_CATEGORIES],
        )


@override_settings(
    MS1_PUBLIC_KEY_URL="http://ms1:3001/api/auth/public-key",
    MS1_JWT_PUBLIC_KEY=PUBLIC_KEY_1,
    INTERNAL_API_KEY="phase4-internal-key-at-least-32-characters-long",
)
class EndToEndLifecycleIntegrationTests(APITestCase):
    def setUp(self) -> None:
        reset_public_key_cache()
        call_command("seed_categories", stdout=io.StringIO())

    def tearDown(self) -> None:
        reset_public_key_cache()

    @patch("catalogue.expiration.publish_event", return_value=True)
    @patch("messaging.consumers.publish_event", return_value=True)
    @patch("catalogue.services.publish_event", return_value=True)
    def test_full_marketplace_flow_events_search_stock_pickup_dashboard_and_expiration(
        self, mock_svc_pub, mock_cons_pub, mock_exp_pub
    ) -> None:
        merchant_id = str(uuid.uuid4())
        shop_id = str(uuid.uuid4())

        # 1. MS1 emits shop.created (PENDING) + merchant.approved
        dispatch_queue_message(
            "ms2.shop.events",
            _envelope(
                "shop.created",
                {
                    "shopId": shop_id,
                    "merchantId": merchant_id,
                    "name": "Boulangerie E2E",
                    "address": "Alger Centre",
                    "latitude": 36.7725,
                    "longitude": 3.0588,
                    "status": "PENDING",
                },
            ),
        )
        dispatch_queue_message(
            "ms2.merchant.events",
            _envelope("merchant.approved", {"shopId": shop_id, "merchantId": merchant_id}),
        )
        self.assertEqual(ShopSnapshot.objects.get(pk=shop_id).status, "ACTIVE")

        # 2. Merchant creates PACKAGED offer with real MS1 token
        token = _sign_token(
            _ms1_real_payload(sub=merchant_id, merchantId=merchant_id, shopId=shop_id)
        )
        category_id = Category.objects.get(slug="bakeries").id
        expiry_dt = future(3)

        create_resp = self.client.post(
            "/api/offers",
            {
                "shopId": shop_id,
                "categoryId": category_id,
                "name": "Biscuits Secs Assortis",
                "description": "Boîte de biscuits secs emballés, DLUO vérifiable.",
                "productType": "PACKAGED",
                "sameDayExpiry": False,
                "originalPrice": 1000,
                "discountedPrice": 400,
                "quantityAvailable": 5,
                "expiresAt": future(1).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                "productExpiryDate": expiry_dt.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            },
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(create_resp.status_code, 201, create_resp.content)
        offer_id = create_resp.json()["data"]["id"]

        # 3. Upload product + date-label photos
        p_resp = self.client.post(
            f"/api/offers/{offer_id}/photos",
            {"photos": [_jpeg_upload("box.jpg")]},
            format="multipart",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(p_resp.status_code, 201, p_resp.content)
        d_resp = self.client.post(
            f"/api/offers/{offer_id}/date-photo",
            {"photo": _jpeg_upload("label.jpg")},
            format="multipart",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(d_resp.status_code, 200, d_resp.content)

        # 4. Submit offer -> emits offer.needs_verification
        s_resp = self.client.post(
            f"/api/offers/{offer_id}/submit",
            {},
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(s_resp.status_code, 200, s_resp.content)
        self.assertEqual(s_resp.json()["data"]["status"], OfferStatus.PENDING_VERIFICATION)
        verif_evt = mock_svc_pub.call_args.args[0]
        self.assertEqual(verif_evt["type"], "offer.needs_verification")
        verification_event_id = verif_evt["payload"]["verificationEventId"]

        # 5. MS4 sends offer.date_verified -> offer becomes ACTIVE + emits offer.published
        dispatch_queue_message(
            "ms2.offer.verified",
            _envelope(
                "offer.date_verified",
                {
                    "offerId": offer_id,
                    "verificationEventId": verification_event_id,
                    "verified": True,
                    "verifiedDate": algiers_calendar_date(expiry_dt),
                },
            ),
        )
        self.assertEqual(Offer.objects.get(pk=offer_id).status, OfferStatus.ACTIVE)
        self.assertEqual(mock_cons_pub.call_args.args[0]["type"], "offer.published")

        # 6. Customer public search & distance filter finds offer
        search_resp = self.client.get(
            "/api/offers",
            {"lat": "36.77", "lng": "3.06", "radius": "5", "sort": "distance", "category": "bakeries"},
        )
        self.assertEqual(search_resp.status_code, 200)
        self.assertEqual(search_resp.json()["pagination"]["total"], 1)
        self.assertEqual(search_resp.json()["data"][0]["id"], offer_id)

        # 7. MS3 reserves 2, releases 2, then reserves 3 and confirms pickup
        headers = {"HTTP_X_INTERNAL_API_KEY": "phase4-internal-key-at-least-32-characters-long"}
        res1 = str(uuid.uuid4())
        res2 = str(uuid.uuid4())
        self.assertEqual(
            self.client.post(
                f"/internal/offers/{offer_id}/reserve",
                {"quantity": 2, "reservationId": res1},
                format="json",
                **headers,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/internal/offers/{offer_id}/release",
                {"quantity": 2, "reservationId": res1},
                format="json",
                **headers,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/internal/offers/{offer_id}/reserve",
                {"quantity": 3, "reservationId": res2},
                format="json",
                **headers,
            ).status_code,
            200,
        )
        dispatch_queue_message(
            "ms2.reservation.events",
            _envelope(
                "reservation.picked_up",
                {"reservationId": res2, "offerId": offer_id, "shopId": shop_id},
            ),
        )

        # 8. Dashboard reflects real inventory & pickup statistics
        dash = self.client.get("/api/merchant/dashboard", HTTP_AUTHORIZATION=f"Bearer {token}").json()["data"]
        self.assertEqual(dash["stats"]["activeOffers"], 1)
        self.assertEqual(dash["stats"]["reservedProducts"], 0)
        self.assertEqual(dash["stats"]["pickups"], 1)
        self.assertEqual(dash["shops"][0]["salesCount"], 1)

        # 9. Expiration transitions offer past deadline and publishes offer.expired once
        Offer.objects.filter(pk=offer_id).update(expires_at=past(1))
        expired = check_and_expire_offers()
        self.assertEqual(len(expired), 1)
        self.assertEqual(Offer.objects.get(pk=offer_id).status, OfferStatus.EXPIRED)
        self.assertEqual(mock_exp_pub.call_args.args[0]["type"], "offer.expired")


@override_settings(INTERNAL_API_KEY="phase4-concurrency-key-at-least-32-chars")
class ConcurrentStockReservationTests(TransactionTestCase):
    @patch("inventory.services.publish_event", return_value=True)
    def test_concurrent_reservations_prevent_oversell_and_keep_stock_consistent(
        self, _mock_pub
    ) -> None:
        cat = Category.objects.create(
            slug="conc-cat",
            name_fr="Test",
            name_ar="تست",
            sort_order=1,
        )
        shop = ShopSnapshot.objects.create(
            id=str(uuid.uuid4()),
            name="Concurrent Shop",
            address="Alger",
            latitude=36.75,
            longitude=3.05,
            status="ACTIVE",
            merchant_id=str(uuid.uuid4()),
        )
        offer = Offer.objects.create(
            merchant_id=shop.merchant_id,
            shop_id=shop.id,
            category_id=cat.id,
            name="Limited Pack",
            description="Only 3 packs left for concurrency validation.",
            product_type="FRESH",
            same_day_expiry=False,
            original_price=500,
            discounted_price=250,
            discount_percent=50,
            quantity_available=3,
            quantity_initial=3,
            expires_at=timezone.now() + timedelta(days=1),
            product_expiry_date=timezone.now() + timedelta(days=2),
            status=OfferStatus.ACTIVE,
        )

        reservation_ids = [str(uuid.uuid4()) for _ in range(5)]

        def _reserve(rid: str) -> int:
            from rest_framework.test import APIClient

            try:
                client = APIClient()
                resp = client.post(
                    f"/internal/offers/{offer.id}/reserve",
                    {"quantity": 1, "reservationId": rid},
                    format="json",
                    HTTP_X_INTERNAL_API_KEY="phase4-concurrency-key-at-least-32-chars",
                )
                return resp.status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=5) as pool:
            statuses = list(pool.map(_reserve, reservation_ids))

        self.assertEqual(statuses.count(200), 3)
        self.assertEqual(statuses.count(409), 2)

        offer.refresh_from_db()
        self.assertEqual(offer.quantity_available, 0)
        self.assertEqual(offer.status, OfferStatus.SOLD_OUT)
        self.assertEqual(
            StockMovement.objects.filter(
                offer_id=offer.id, movement_type=MovementType.RESERVE
            ).count(),
            3,
        )


class PrismaDatabaseCutoverTests(unittest.TestCase):
    """Test cutover tooling against an isolated DB built from Node's migration.sql."""

    def test_cutover_validates_prisma_db_preserves_rows_and_refuses_drift(self) -> None:
        migration_sql_path = (
            Path(settings.BASE_DIR).parent
            / "ms2-catalogue"
            / "prisma"
            / "migrations"
            / "20261120000000_init_ms2_catalogue"
            / "migration.sql"
        )
        if not migration_sql_path.exists():
            self.skipTest(f"Prisma migration SQL missing at {migration_sql_path}")

        default_db = copy.deepcopy(connections.databases["default"])
        if default_db.get("ENGINE") != "django.db.backends.postgresql":
            self.skipTest("PostgreSQL required for Prisma cutover test.")

        ephemeral_db_name = f"test_ms2_cutover_{uuid.uuid4().hex[:10]}"
        admin_kwargs = {
            "dbname": "postgres",
            "user": default_db["USER"],
            "password": default_db["PASSWORD"],
            "host": default_db["HOST"],
            "port": default_db["PORT"],
        }
        alias = "prisma_cutover_isolated"
        ephemeral_cfg = copy.deepcopy(default_db)
        ephemeral_cfg["NAME"] = ephemeral_db_name

        # Create isolated ephemeral database from Node's exact migration.sql
        with psycopg.connect(**admin_kwargs, autocommit=True) as admin_conn:
            admin_conn.execute(f'CREATE DATABASE "{ephemeral_db_name}"')

        try:
            iso_kwargs = {**admin_kwargs, "dbname": ephemeral_db_name}
            with psycopg.connect(**iso_kwargs) as iso_conn:
                iso_conn.execute(migration_sql_path.read_text(encoding="utf-8"))
                # Insert representative Node Prisma data
                iso_conn.execute(
                    """
                    INSERT INTO categories (id, slug, name_fr, name_ar, icon, sort_order)
                    VALUES ('cat-1', 'bakeries', 'Boulangeries', 'مخابز', 'croissant', 1)
                    """
                )
                iso_conn.execute(
                    """
                    INSERT INTO shop_snapshots (id, name, address, latitude, longitude, merchant_id, updated_at)
                    VALUES ('shop-1', 'Shop Cutover', 'Alger', 36.75, 3.05, 'merch-1', NOW())
                    """
                )
                iso_conn.commit()

            connections.databases[alias] = ephemeral_cfg

            # 1. CLI dry-run succeeds with 0 diffs, prints host/port/db/user without passwords
            dry_out = io.StringIO()
            call_command("prepare_prisma_cutover", "--database", alias, "--dry-run", stdout=dry_out)
            dry_text = dry_out.getvalue()
            self.assertIn(f"database={ephemeral_db_name}", dry_text)
            self.assertIn("Dry-run passed", dry_text)
            if default_db.get("PASSWORD"):
                self.assertNotIn(str(default_db["PASSWORD"]), dry_text)

            # 2. Ambiguous --dry-run + --apply is rejected
            with self.assertRaises(CommandError):
                call_command(
                    "prepare_prisma_cutover",
                    "--database",
                    alias,
                    "--dry-run",
                    "--apply",
                    "--backup-verified",
                    "--confirm-fake-migrations",
                    "--confirm-database",
                    ephemeral_db_name,
                )

            # 3. Apply refused when any safety confirmation flag is missing or mismatched
            with self.assertRaises(CommandError):
                call_command(
                    "prepare_prisma_cutover",
                    "--database",
                    alias,
                    "--apply",
                    "--confirm-fake-migrations",
                    "--confirm-database",
                    ephemeral_db_name,
                )
            with self.assertRaises(CommandError):
                call_command(
                    "prepare_prisma_cutover",
                    "--database",
                    alias,
                    "--apply",
                    "--backup-verified",
                    "--confirm-database",
                    ephemeral_db_name,
                )
            with self.assertRaises(CommandError):
                call_command(
                    "prepare_prisma_cutover",
                    "--database",
                    alias,
                    "--apply",
                    "--backup-verified",
                    "--confirm-fake-migrations",
                )
            with self.assertRaises(CommandError):
                call_command(
                    "prepare_prisma_cutover",
                    "--database",
                    alias,
                    "--apply",
                    "--backup-verified",
                    "--confirm-fake-migrations",
                    "--confirm-database",
                    "wrong_database_name",
                )

            # 4. Valid CLI --apply executes bookkeeping cleanly without losing Prisma data
            apply_out = io.StringIO()
            call_command(
                "prepare_prisma_cutover",
                "--database",
                alias,
                "--apply",
                "--backup-verified",
                "--confirm-fake-migrations",
                "--confirm-database",
                ephemeral_db_name,
                stdout=apply_out,
            )
            apply_text = apply_out.getvalue()
            self.assertIn(f"database={ephemeral_db_name}", apply_text)
            self.assertIn("Cutover bookkeeping completed safely", apply_text)
            if default_db.get("PASSWORD"):
                self.assertNotIn(str(default_db["PASSWORD"]), apply_text)

            # Re-running is idempotent (reports already synced)
            second_report = run_prisma_cutover(
                db_alias=alias,
                dry_run=False,
                backup_verified=True,
                confirm_fake_migrations=True,
                confirm_database=ephemeral_db_name,
            )
            self.assertTrue(second_report.already_synced)

            # Verify Prisma data intact
            with psycopg.connect(**iso_kwargs) as iso_conn:
                cat_row = iso_conn.execute("SELECT slug FROM categories WHERE id = 'cat-1'").fetchone()
                shop_row = iso_conn.execute("SELECT name FROM shop_snapshots WHERE id = 'shop-1'").fetchone()
                self.assertEqual(cat_row, ("bakeries",))
                self.assertEqual(shop_row, ("Shop Cutover",))

            # 5. Schema drift (extra column) causes strict refusal before any write
            with psycopg.connect(**iso_kwargs, autocommit=True) as iso_conn:
                iso_conn.execute('ALTER TABLE categories ADD COLUMN unexpected_col TEXT')
            with self.assertRaises(CutoverValidationError):
                run_prisma_cutover(db_alias=alias, dry_run=True)
            with self.assertRaises(CommandError):
                call_command("prepare_prisma_cutover", "--database", alias, "--dry-run")

        finally:
            if alias in connections:
                connections[alias].close()
            connections.databases.pop(alias, None)
            with psycopg.connect(**admin_kwargs, autocommit=True) as admin_conn:
                admin_conn.execute(
                    f"""
                    SELECT pg_terminate_backend(pid)
                    FROM pg_stat_activity
                    WHERE datname = '{ephemeral_db_name}' AND pid <> pg_backend_pid()
                    """
                )
                admin_conn.execute(f'DROP DATABASE IF EXISTS "{ephemeral_db_name}"')
