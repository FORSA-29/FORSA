"""Shared test fixtures for MS3 Django tests (not collected by the runner)."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal

from django.utils import timezone

from common.auth import MS1Claims
from reservations.models import Reservation

CUSTOMER_ID = "dev-customer-1"
MERCHANT_SHOP_ID = "dev-shop-1"
OFFER_ID = "off-bakery-01"


def customer_claims(**overrides) -> MS1Claims:
    values = {
        "sub": CUSTOMER_ID,
        "role": "CUSTOMER",
        "email_verified": True,
        "email": "customer@test.local",
        "full_name": "Client Test",
    }
    values.update(overrides)
    return MS1Claims(**values)


def merchant_claims(**overrides) -> MS1Claims:
    values = {
        "sub": "dev-merchant-1",
        "role": "MERCHANT",
        "email_verified": True,
        "email": "merchant@test.local",
        "full_name": "Merchant Test",
        "shop_id": MERCHANT_SHOP_ID,
        "shop_status": "APPROVED",
        "merchant_status": "APPROVED",
    }
    values.update(overrides)
    return MS1Claims(**values)


def make_reservation(**overrides) -> Reservation:
    now = timezone.now()
    values = {
        "customer_id": CUSTOMER_ID,
        "customer_email": "customer@test.local",
        "customer_name": "Client Test",
        "shop_id": MERCHANT_SHOP_ID,
        "offer_id": OFFER_ID,
        "quantity": 1,
        "total_price": Decimal("450.00"),
        "status": "PENDING",
        "pickup_code": "FRS-TEST01",
        "pickup_start": now - timedelta(minutes=5),
        "pickup_end": now + timedelta(hours=2),
    }
    values.update(overrides)
    return Reservation.objects.create(**values)
