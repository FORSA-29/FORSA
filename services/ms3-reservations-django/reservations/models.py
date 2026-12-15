"""
Reservations domain models — Django ORM translation of the Prisma schema
``services/ms3-reservations/prisma/schema.prisma``.

Course method (MVT/ORM p.27-30): classes -> tables, attributes -> columns,
instances -> rows. Table/column names and PostgreSQL types match Prisma
exactly (``reservations``, ``reservation_status_history``,
``shop_suspensions``, ``customer_no_shows``, native ``ReservationStatus``
enum, ``timestamp(3)``), so the Django service can sit on the same database
shape as the Node service. On SQLite the enum becomes a plain text column.
"""

from __future__ import annotations

from django.db import models
from django.db.models.expressions import RawSQL
from django.utils import timezone

from common.fields import PostgresEnumField, TimestampField
from common.identifiers import generate_uuid


def current_timestamp():
    """Database default used by Prisma for ``@default(now())``."""
    return RawSQL("CURRENT_TIMESTAMP", [])


class ReservationStatus(models.TextChoices):
    PENDING = "PENDING", "Pending"
    ACCEPTED = "ACCEPTED", "Accepted"
    REFUSED = "REFUSED", "Refused"
    PICKED_UP = "PICKED_UP", "Picked up"
    CANCELLED = "CANCELLED", "Cancelled"
    EXPIRED = "EXPIRED", "Expired"


class ReservationReason(models.TextChoices):
    """Frozen reason codes from docs/events.md (not a DB enum)."""

    CUSTOMER_CANCELLED = "CUSTOMER_CANCELLED", "Customer cancelled"
    MERCHANT_REFUSED = "MERCHANT_REFUSED", "Merchant refused"
    CUSTOMER_NO_SHOW = "CUSTOMER_NO_SHOW", "Customer no-show"
    DEADLINE_PASSED = "DEADLINE_PASSED", "Deadline passed"
    MERCHANT_SUSPENDED = "MERCHANT_SUSPENDED", "Merchant suspended"
    OFFER_WITHDRAWN = "OFFER_WITHDRAWN", "Offer withdrawn"
    OFFER_EXPIRED = "OFFER_EXPIRED", "Offer expired"


class Reservation(models.Model):
    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    customer_id = models.TextField(db_column="customerId")
    customer_email = models.TextField(db_column="customerEmail")
    customer_name = models.TextField(db_column="customerName", null=True, blank=True)
    shop_id = models.TextField(db_column="shopId")
    offer_id = models.TextField(db_column="offerId")

    quantity = models.IntegerField()
    total_price = models.DecimalField(
        max_digits=10, decimal_places=2, db_column="totalPrice"
    )

    status = PostgresEnumField(
        enum_type="ReservationStatus",
        max_length=20,
        choices=ReservationStatus.choices,
        default=ReservationStatus.PENDING,
        db_default=ReservationStatus.PENDING.value,
    )

    pickup_code = models.TextField(db_column="pickupCode", unique=True)
    qr_code_data = models.TextField(db_column="qrCodeData", null=True, blank=True)

    pickup_start = TimestampField(db_column="pickupStart")
    pickup_end = TimestampField(db_column="pickupEnd")

    accepted_at = TimestampField(db_column="acceptedAt", null=True, blank=True)
    refused_at = TimestampField(db_column="refusedAt", null=True, blank=True)
    cancelled_at = TimestampField(db_column="cancelledAt", null=True, blank=True)
    picked_up_at = TimestampField(db_column="pickedUpAt", null=True, blank=True)
    expired_at = TimestampField(db_column="expiredAt", null=True, blank=True)

    refusal_reason = models.TextField(db_column="refusalReason", null=True, blank=True)
    cancel_reason = models.TextField(db_column="cancelReason", null=True, blank=True)
    expiry_reason = models.TextField(db_column="expiryReason", null=True, blank=True)

    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )
    updated_at = TimestampField(auto_now=True, db_column="updatedAt")

    class Meta:
        db_table = "reservations"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["customer_id", "created_at"], name="reservations_cust_created_idx"),
            models.Index(fields=["shop_id", "status"], name="reservations_shop_status_idx"),
            models.Index(fields=["offer_id"], name="reservations_offer_id_idx"),
            models.Index(fields=["status", "pickup_end"], name="reservations_status_pickup_idx"),
        ]

    def __str__(self) -> str:  # noqa: D105
        return f"{self.pickup_code} [{self.status}]"


class ReservationStatusHistory(models.Model):
    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    reservation = models.ForeignKey(
        Reservation,
        db_column="reservationId",
        on_delete=models.CASCADE,
        related_name="status_history",
        db_index=False,
        db_constraint=False,
    )
    from_status = PostgresEnumField(
        enum_type="ReservationStatus",
        max_length=20,
        choices=ReservationStatus.choices,
        null=True,
        blank=True,
        db_column="fromStatus",
    )
    to_status = PostgresEnumField(
        enum_type="ReservationStatus",
        max_length=20,
        choices=ReservationStatus.choices,
        db_column="toStatus",
    )
    reason = models.TextField(null=True, blank=True)
    actor_id = models.TextField(db_column="actorId", null=True, blank=True)
    actor_role = models.TextField(db_column="actorRole", null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )

    class Meta:
        db_table = "reservation_status_history"
        ordering = ["created_at"]
        indexes = [
            models.Index(
                fields=["reservation", "created_at"],
                name="status_history_res_created_idx",
            ),
        ]

    def __str__(self) -> str:  # noqa: D105
        return f"{self.from_status or '—'} -> {self.to_status}"


class ShopSuspension(models.Model):
    """Persistent suspension state (source of truth replacing the old Set)."""

    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    shop_id = models.TextField(db_column="shopId", unique=True)
    reason = models.TextField(null=True, blank=True)
    source_event_id = models.TextField(db_column="sourceEventId", null=True, blank=True)
    suspended_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), db_column="suspendedAt"
    )
    reactivated_at = TimestampField(db_column="reactivatedAt", null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )
    updated_at = TimestampField(auto_now=True, db_column="updatedAt")

    class Meta:
        db_table = "shop_suspensions"

    def __str__(self) -> str:  # noqa: D105
        state = "ACTIVE" if self.reactivated_at else "SUSPENDED"
        return f"{self.shop_id} [{state}]"


class CustomerNoShow(models.Model):
    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    customer_id = models.TextField(db_column="customerId", unique=True)
    total_no_shows = models.IntegerField(
        default=0, db_default=0, db_column="totalNoShows"
    )
    last_no_show_at = TimestampField(db_column="lastNoShowAt", null=True, blank=True)
    blocked_until = TimestampField(db_column="blockedUntil", null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )
    updated_at = TimestampField(auto_now=True, db_column="updatedAt")

    class Meta:
        db_table = "customer_no_shows"

    def __str__(self) -> str:  # noqa: D105
        return f"{self.customer_id} no-shows={self.total_no_shows}"


class CartItem(models.Model):
    """Server-side cart row (per MS1 customer).

    The cart used to live only in browser localStorage, so the same account
    had a different cart in every browser. Persisting it here (keyed by the
    MS1 user id from the JWT) makes the cart follow the account. Snapshot
    fields (title/price/shop) mirror the frontend CartItem shape; stock is
    revalidated by MS3/MS2 at reservation confirmation time.
    """

    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    customer_id = models.TextField(db_column="customerId")
    offer_id = models.TextField(db_column="offerId")
    shop_id = models.TextField(db_column="shopId")
    offer_title = models.TextField(db_column="offerTitle")
    shop_name = models.TextField(db_column="shopName", null=True, blank=True)
    shop_address = models.TextField(db_column="shopAddress", null=True, blank=True)
    photo_url = models.TextField(db_column="photoUrl", null=True, blank=True)
    unit_price = models.DecimalField(
        max_digits=10, decimal_places=2, db_column="unitPrice"
    )
    quantity_available = models.IntegerField(default=0, db_column="quantityAvailable")
    quantity = models.IntegerField()
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )
    updated_at = TimestampField(auto_now=True, db_column="updatedAt")

    class Meta:
        db_table = "cart_items"
        ordering = ["created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["customer_id", "offer_id"], name="cart_items_customer_offer_uq"
            )
        ]
        indexes = [
            models.Index(fields=["customer_id"], name="cart_items_customer_idx"),
        ]

    def __str__(self) -> str:  # noqa: D105
        return f"{self.customer_id} cart {self.offer_id} x{self.quantity}"
