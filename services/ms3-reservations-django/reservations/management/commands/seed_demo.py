"""Seed demo reservations (idempotent) — python manage.py seed_demo."""

from __future__ import annotations

import io
from datetime import timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.utils import timezone

from reservations.models import Reservation, ReservationStatus, ReservationStatusHistory

DEMO = {
    "customer_id": "dev-customer-1",
    "customer_email": "customer@test.local",
    "customer_name": "Client Test",
    "shop_id": "dev-shop-1",
    "offer_id": "off-bakery-01",
}

ROWS = [
    {
        "id": "035e6041-69d0-44a7-ad3b-de74e348df56",
        "status": ReservationStatus.PICKED_UP,
        "pickup_code": "FRS-DEMO01",
        "quantity": 1,
        "total_price": Decimal("450.00"),
        "accepted_offset_h": -3,
        "picked_up_offset_h": -2,
        "created_offset_h": -4,
    },
    {
        "id": "7c2a9f4e-3b1d-4c6a-9e8f-2d5b7a1c3e60",
        "status": ReservationStatus.ACCEPTED,
        "pickup_code": "FRS-DEMO02",
        "quantity": 2,
        "total_price": Decimal("900.00"),
        "accepted_offset_h": -0.5,
        "created_offset_h": -0.75,
    },
    {
        "id": "9b1c3d5e-7f90-4a2b-8c4d-6e0f1a3b5c70",
        "status": ReservationStatus.PENDING,
        "pickup_code": "FRS-DEMO03",
        "quantity": 1,
        "total_price": Decimal("300.00"),
        "created_offset_h": -0.08,
    },
]


def _qr_data_url(code: str) -> str | None:
    try:
        import base64

        import qrcode

        buffer = io.BytesIO()
        qrcode.make(code).save(buffer, format="PNG")
        return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")
    except Exception:  # noqa: BLE001
        return None


def seed_demo() -> None:
    now = timezone.now()
    for row in ROWS:
        created_at = now + timedelta(hours=row["created_offset_h"])
        pickup_start = created_at + timedelta(minutes=15)
        pickup_end = created_at + timedelta(minutes=120)
        accepted_at = (
            now + timedelta(hours=row["accepted_offset_h"])
            if "accepted_offset_h" in row
            else None
        )
        picked_up_at = (
            now + timedelta(hours=row["picked_up_offset_h"])
            if "picked_up_offset_h" in row
            else None
        )
        reservation, created = Reservation.objects.update_or_create(
            id=row["id"],
            defaults={
                **DEMO,
                "quantity": row["quantity"],
                "total_price": row["total_price"],
                "status": row["status"],
                "pickup_code": row["pickup_code"],
                "qr_code_data": _qr_data_url(row["pickup_code"]),
                "pickup_start": pickup_start,
                "pickup_end": pickup_end,
                "accepted_at": accepted_at,
                "picked_up_at": picked_up_at,
            },
        )
        if created:
            ReservationStatusHistory.objects.create(
                reservation=reservation,
                from_status=None,
                to_status=ReservationStatus.PENDING,
                actor_role="CUSTOMER",
            )


class Command(BaseCommand):
    help = "Insert idempotent MS3 demo reservations (PICKED_UP / ACCEPTED / PENDING)."

    def handle(self, *args, **options):
        seed_demo()
        self.stdout.write(self.style.SUCCESS("MS3 demo reservations ready (3 rows, idempotent)."))
