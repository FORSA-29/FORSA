"""
Shop read-model — local copy of MS1 shop data, fed by RabbitMQ events
(``shop.created``, ``merchant.approved``, ``merchant.suspended``, ...).

The identifier is an external, opaque value produced by MS1. The Node
implementation never validated it as a UUID (tests use ``shop-123-abc``), so it
is stored as ``TEXT`` exactly like in the Prisma schema.

``status`` is the native PostgreSQL ``ShopStatus`` enum, and ``updated_at`` is a
``timestamp(3)`` without database default (the event consumer provides it), as
in the original schema.
"""

from __future__ import annotations

from django.db import models

from common.fields import PostgresEnumField, TimestampField


class ShopStatus(models.TextChoices):
    ACTIVE = "ACTIVE", "Active"
    SUSPENDED = "SUSPENDED", "Suspended"
    CLOSED = "CLOSED", "Closed"


class ShopSnapshot(models.Model):
    id = models.TextField(primary_key=True, editable=False)
    name = models.TextField()
    address = models.TextField()
    latitude = models.FloatField()
    longitude = models.FloatField()
    status = PostgresEnumField(
        enum_type="ShopStatus",
        max_length=20,
        choices=ShopStatus.choices,
        default=ShopStatus.ACTIVE,
        db_default=ShopStatus.ACTIVE.value,
    )
    average_rating = models.FloatField(default=0.0, db_default=0)
    sales_count = models.IntegerField(default=0, db_default=0)
    merchant_id = models.TextField()
    updated_at = TimestampField(auto_now=True)

    class Meta:
        db_table = "shop_snapshots"

    def __str__(self) -> str:
        return f"{self.name} [{self.status}]"
