"""
Stock audit ledger.

Every stock change (reservation, release, adjustment, pickup) is recorded here.
The unique key ``(reservation_id, movement_type)`` is what makes the internal
endpoints idempotent: replaying the same reserve/release/pickup cannot create a
second movement.

``reservation_id`` is an opaque identifier owned by MS3, and may be NULL for
manual adjustments. PostgreSQL treats NULLs as distinct, so several adjustments
without a reservation remain allowed — exactly like the original schema.

``movement_type`` is the native PostgreSQL ``MovementType`` enum, and
``created_at`` is a ``timestamp(3)`` defaulting to ``CURRENT_TIMESTAMP``.
"""

from __future__ import annotations

from django.db import models
from django.utils import timezone

from common.fields import PostgresEnumField, TimestampField
from common.identifiers import generate_uuid
from catalogue.models import current_timestamp


class MovementType(models.TextChoices):
    RESERVE = "RESERVE", "Reserve"
    RELEASE = "RELEASE", "Release"
    ADJUSTMENT = "ADJUSTMENT", "Adjustment"
    PICKUP = "PICKUP", "Pickup"


class StockMovement(models.Model):
    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    offer = models.ForeignKey(
        "catalogue.Offer",
        db_column="offer_id",
        on_delete=models.RESTRICT,
        related_name="stock_movements",
        db_index=False,
        db_constraint=False,
    )
    reservation_id = models.TextField(null=True, blank=True)
    movement_type = PostgresEnumField(
        enum_type="MovementType", max_length=20, choices=MovementType.choices
    )
    quantity = models.IntegerField()
    reason = models.TextField(null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False
    )

    class Meta:
        db_table = "stock_movements"
        indexes = [
            models.Index(fields=["offer"], name="stock_movements_offer_id_idx"),
            # Django limits index names to 30 characters (Oracle compatibility),
            # while Prisma used the column name. common.0002 renames these two
            # indexes in PostgreSQL to the original Prisma names.
            models.Index(
                fields=["reservation_id"],
                name="stock_movements_reserv_id_idx",
            ),
            models.Index(
                fields=["movement_type"],
                name="stock_movements_type_idx",
            ),
        ]
        constraints = [
            # Kept as a UniqueConstraint because its Prisma name is longer than
            # Django's 30-character index-name limit. common.0002 converts it to
            # a unique index with the same name, like Prisma's CREATE UNIQUE INDEX.
            models.UniqueConstraint(
                fields=["reservation_id", "movement_type"],
                name="stock_movements_reservation_id_movement_type_key",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.movement_type} {self.quantity} on {self.offer_id}"
