"""MS3 Django tests: service rules + HTTP contract + internal recovery."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.conf import settings
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from common.auth import MS1Claims
from reservations.models import (
    CustomerNoShow,
    Reservation,
    ReservationStatus,
    ShopSuspension,
)
from reservations.services import (
    change_status,
    create_reservation,
    generate_pickup_code,
    pickup,
)

from .api_helpers import CUSTOMER_ID, MERCHANT_SHOP_ID, customer_claims, make_reservation, merchant_claims


class ServiceRuleTests(TestCase):
    def test_generate_pickup_code_format(self):
        code = generate_pickup_code()
        self.assertRegex(code, r"^FRS-[A-Za-z0-9]{6}$")
        self.assertNotEqual(code, generate_pickup_code())

    @patch("reservations.services.reserve_stock")
    @patch("reservations.services.fetch_offer_best_effort", return_value={
        "discountedPrice": 500,
        "expiresAt": "2030-01-01T00:00:00Z",
        "status": "ACTIVE",
    })
    @patch("reservations.services.publish_reservation_event")
    def test_create_uses_server_price_and_expiry(self, _pub, _fetch, mock_reserve):
        reservation = create_reservation(
            customer_id=CUSTOMER_ID,
            customer_email="customer@test.local",
            customer_name="Client Test",
            shop_id=MERCHANT_SHOP_ID,
            offer_id="off-bakery-01",
            quantity=2,
            unit_price="999.00",
        )
        self.assertEqual(str(reservation.total_price), "1000.00")
        self.assertEqual(reservation.status, ReservationStatus.PENDING)
        mock_reserve.assert_called_once()

    @patch("reservations.services.reserve_stock")
    @patch("reservations.services.fetch_offer_best_effort", return_value=None)
    @patch("reservations.services.publish_reservation_event")
    def test_create_falls_back_when_ms2_unavailable(self, _pub, _fetch, mock_reserve):
        reservation = create_reservation(
            customer_id=CUSTOMER_ID,
            customer_email="customer@test.local",
            customer_name=None,
            shop_id=MERCHANT_SHOP_ID,
            offer_id="off-bakery-01",
            quantity=1,
            unit_price="450.00",
        )
        self.assertGreater(reservation.pickup_end, reservation.pickup_start)
        mock_reserve.assert_called_once()

    @patch("reservations.services.release_stock")
    @patch("reservations.services.publish_reservation_event")
    def test_no_show_only_for_customer_no_show(self, _pub, _rel):
        reservation = make_reservation(status=ReservationStatus.ACCEPTED, accepted_at=timezone.now())
        change_status(
            reservation_id=reservation.id,
            to_status=ReservationStatus.EXPIRED,
            actor_id="ms3-reservations",
            actor_role="SYSTEM",
            reason="CUSTOMER_NO_SHOW",
        )
        record = CustomerNoShow.objects.get(customer_id=CUSTOMER_ID)
        self.assertEqual(record.total_no_shows, 1)

    @patch("reservations.services.release_stock")
    @patch("reservations.services.publish_reservation_event")
    def test_no_show_not_counted_when_merchant_suspended(self, _pub, _rel):
        reservation = make_reservation(status=ReservationStatus.ACCEPTED, accepted_at=timezone.now())
        change_status(
            reservation_id=reservation.id,
            to_status=ReservationStatus.EXPIRED,
            actor_id="ms3-reservations",
            actor_role="SYSTEM",
            reason="MERCHANT_SUSPENDED",
        )
        self.assertFalse(CustomerNoShow.objects.filter(customer_id=CUSTOMER_ID).exists())

    def test_pickup_refused_when_accepted_during_suspension(self):
        now = timezone.now()
        ShopSuspension.objects.create(
            shop_id=MERCHANT_SHOP_ID,
            suspended_at=now - timedelta(hours=2),
            reactivated_at=None,
        )
        reservation = make_reservation(
            status=ReservationStatus.ACCEPTED,
            accepted_at=now - timedelta(hours=1),  # after suspension
            pickup_start=now - timedelta(minutes=5),
            pickup_end=now + timedelta(hours=1),
        )
        with self.assertRaises(Exception) as ctx:
            pickup(reservation.id, MERCHANT_SHOP_ID)
        self.assertEqual(getattr(ctx.exception, "status", None), 403)

    @patch("reservations.services.release_stock")
    @patch("reservations.services.publish_reservation_event")
    def test_first_writer_wins_cancellation(self, _pub, _rel):
        reservation = make_reservation(status=ReservationStatus.PENDING)
        change_status(
            reservation_id=reservation.id,
            to_status=ReservationStatus.CANCELLED,
            actor_id="ms3-reservations",
            actor_role="SYSTEM",
            reason="MERCHANT_SUSPENDED",
        )
        with self.assertRaises(Exception):
            change_status(
                reservation_id=reservation.id,
                to_status=ReservationStatus.CANCELLED,
                actor_id="ms3-reservations",
                actor_role="SYSTEM",
                reason="OFFER_WITHDRAWN",
            )
        reservation.refresh_from_db()
        self.assertEqual(reservation.cancel_reason, "MERCHANT_SUSPENDED")


class HttpContractTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def _auth(self, claims: MS1Claims):
        self.client.force_authenticate(user=claims)

    def test_mine_requires_customer(self):
        response = self.client.get("/api/reservations/mine")
        self.assertIn(response.status_code, (401, 403))

    def test_health_up(self):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)

    @patch("reservations.services.publish_reservation_event")
    @patch("reservations.services.reserve_stock")
    @patch("reservations.services.fetch_offer_best_effort", return_value={
        "discountedPrice": 500, "expiresAt": "2030-01-01T00:00:00Z", "status": "ACTIVE",
    })
    def test_create_then_mine_paginated(self, _fetch, _reserve, _pub):
        self._auth(customer_claims())
        response = self.client.post(
            "/api/reservations",
            {"shopId": MERCHANT_SHOP_ID, "offerId": "off-bakery-01", "quantity": 1, "unitPrice": "500.00"},
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.content)

        response = self.client.get("/api/reservations/mine?page=1&limit=10")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        items = body.get("items") or body.get("data") or []
        self.assertEqual(len(items), 1)
        self.assertIn("statusHistory", items[0])

    def test_internal_requires_key(self):
        response = self.client.get("/internal/reservations/picked-up")
        self.assertEqual(response.status_code, 403)

    def test_internal_cursor_feed_empty(self):
        self.client.credentials(HTTP_X_INTERNAL_API_KEY=settings.INTERNAL_API_KEY)
        response = self.client.get("/internal/reservations/picked-up?limit=5")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        data = body.get("data", {}).get("data") if isinstance(body.get("data"), dict) else body.get("data")
        self.assertEqual(data, [])

    def test_internal_invalid_cursor(self):
        self.client.credentials(HTTP_X_INTERNAL_API_KEY=settings.INTERNAL_API_KEY)
        response = self.client.get("/internal/reservations/picked-up?cursor=zzz")
        self.assertEqual(response.status_code, 400)
