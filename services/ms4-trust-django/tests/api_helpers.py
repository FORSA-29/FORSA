"""Shared test fixtures for MS4 Django tests (not collected by the runner)."""

from __future__ import annotations

from datetime import timedelta

from django.utils import timezone

from common.auth import MS1Claims
from trust.models import (
    EligibleReservation,
    EligibleReservationStatus,
    VerificationRequest,
    VerificationStatus,
)

SHOP_ID = "dev-shop-1"
MERCHANT_ID = "dev-merchant-1"
OFFER_ID = "off-test-01"
ADMIN_ID = "dev-admin-1"


def customer_claims(**overrides) -> MS1Claims:
    values = {
        "sub": "dev-customer-1",
        "role": "CUSTOMER",
        "email_verified": True,
        "email": "customer@test.local",
        "full_name": "Karim Benali",
    }
    values.update(overrides)
    return MS1Claims(**values)


def merchant_claims(**overrides) -> MS1Claims:
    values = {
        "sub": MERCHANT_ID,
        "role": "MERCHANT",
        "email_verified": True,
        "email": "merchant@test.local",
        "full_name": "Marchand Test",
        "shop_id": SHOP_ID,
        "shop_status": "APPROVED",
        "merchant_status": "APPROVED",
    }
    values.update(overrides)
    return MS1Claims(**values)


def admin_claims(**overrides) -> MS1Claims:
    values = {
        "sub": ADMIN_ID,
        "role": "ADMIN",
        "email_verified": True,
        "email": "admin@forsa.dz",
        "full_name": "Admin FORSA",
    }
    values.update(overrides)
    return MS1Claims(**values)


def make_verification_request(**overrides) -> VerificationRequest:
    values = {
        "shop_id": SHOP_ID,
        "user_id": MERCHANT_ID,
        "shop_name": "Épicerie Test",
        "address": "12 rue des Oliviers, Alger",
        "documents": [],
        "documents_count": 0,
        "status": VerificationStatus.APPROVED,
    }
    values.update(overrides)
    return VerificationRequest.objects.create(**values)


def make_picked_up_reservation(**overrides) -> EligibleReservation:
    now = timezone.now()
    values = {
        "reservation_id": "resa-test-1",
        "customer_id": "dev-customer-1",
        "customer_email": "customer@test.local",
        "customer_name": "Karim Benali",
        "shop_id": SHOP_ID,
        "offer_id": OFFER_ID,
        "status": EligibleReservationStatus.PICKED_UP,
        "picked_up": True,
        "completed_at": now - timedelta(hours=1),
    }
    values.update(overrides)
    return EligibleReservation.objects.create(**values)
