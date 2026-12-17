"""
Catalogue domain models — direct translation of the Prisma models
``Category``, ``Offer`` and ``OfferPhoto``.

Design rules for this phase (models and schema only):

* Table and column names are identical to the Prisma/PostgreSQL schema.
* String columns that were ``TEXT`` in Prisma remain ``TextField`` (no
  arbitrary ``max_length`` was invented).
* Enum columns use the native PostgreSQL types created by
  ``common.0001_create_enums`` (``ShopStatus``, ``ProductType``,
  ``OfferStatus``), exactly like the Prisma migration — values are therefore
  enforced by the database itself.
* Timestamps use ``TimestampField`` (``timestamp(3)``) with the original
  ``CURRENT_TIMESTAMP`` default, matching Prisma's ``TIMESTAMP(3)`` columns.
* ``updated_at`` stays a non-editable field without a database default: the
  Node service set it on every write (Prisma ``@updatedAt``), and
  ``auto_now=True`` reproduces that.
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


class ProductType(models.TextChoices):
    PACKAGED = "PACKAGED", "Packaged"
    FRESH = "FRESH", "Fresh"


class OfferStatus(models.TextChoices):
    DRAFT = "DRAFT", "Draft"
    PENDING_VERIFICATION = "PENDING_VERIFICATION", "Pending verification"
    ACTIVE = "ACTIVE", "Active"
    EXPIRED = "EXPIRED", "Expired"
    SOLD_OUT = "SOLD_OUT", "Sold out"
    REJECTED = "REJECTED", "Rejected"
    HIDDEN = "HIDDEN", "Hidden"
    WITHDRAWN = "WITHDRAWN", "Withdrawn"


class Category(models.Model):
    """Product category (8 seeded rows, French + Arabic names)."""

    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    slug = models.TextField()
    name_fr = models.TextField()
    name_ar = models.TextField()
    icon = models.TextField(null=True, blank=True)
    sort_order = models.IntegerField(default=0, db_default=0)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False
    )

    class Meta:
        db_table = "categories"
        ordering = ["sort_order"]
        constraints = [
            # Prisma: CREATE UNIQUE INDEX "categories_slug_key".
            # common.0002 converts this unique constraint into a plain unique
            # index so the PostgreSQL catalogue matches Prisma exactly.
            models.UniqueConstraint(fields=["slug"], name="categories_slug_key"),
        ]

    def __str__(self) -> str:
        return f"{self.slug} ({self.name_fr})"


class Offer(models.Model):
    """A merchant offer (surplus/discounted product).

    ``shop`` is a foreign key to the local MS1 read-model, ``category`` to the
    catalogue. Both use ``RESTRICT``: PostgreSQL refuses to delete a category
    or shop that still has offers.
    """

    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    merchant_id = models.TextField()
    shop = models.ForeignKey(
        "shops.ShopSnapshot",
        db_column="shop_id",
        on_delete=models.RESTRICT,
        related_name="offers",
        db_index=False,
        db_constraint=False,
    )
    category = models.ForeignKey(
        Category,
        db_column="category_id",
        on_delete=models.RESTRICT,
        related_name="offers",
        db_index=False,
        db_constraint=False,
    )

    # Product information
    name = models.TextField()
    description = models.TextField()
    product_type = PostgresEnumField(
        enum_type="ProductType", max_length=20, choices=ProductType.choices
    )
    same_day_expiry = models.BooleanField(default=False, db_default=False)
    original_price = models.DecimalField(max_digits=10, decimal_places=2)
    discounted_price = models.DecimalField(max_digits=10, decimal_places=2)
    discount_percent = models.IntegerField()

    # Stock
    quantity_available = models.IntegerField(default=1, db_default=1)
    quantity_initial = models.IntegerField()

    # Dates
    expires_at = TimestampField()
    product_expiry_date = TimestampField()

    # Status & verification tracking
    status = PostgresEnumField(
        enum_type="OfferStatus",
        max_length=20,
        choices=OfferStatus.choices,
        default=OfferStatus.DRAFT,
        db_default=OfferStatus.DRAFT.value,
    )
    previous_status = PostgresEnumField(
        enum_type="OfferStatus",
        max_length=20,
        choices=OfferStatus.choices,
        null=True,
        blank=True,
    )
    date_photo_url = models.TextField(null=True, blank=True)
    verification_event_id = models.TextField(null=True, blank=True)
    rejection_reason = models.TextField(null=True, blank=True)

    # Timestamps
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False
    )
    updated_at = TimestampField(auto_now=True)
    published_at = TimestampField(null=True, blank=True)
    expired_at = TimestampField(null=True, blank=True)

    class Meta:
        db_table = "offers"
        indexes = [
            models.Index(fields=["status"], name="offers_status_idx"),
            models.Index(fields=["merchant_id"], name="offers_merchant_id_idx"),
            models.Index(fields=["shop"], name="offers_shop_id_idx"),
            models.Index(fields=["category"], name="offers_category_id_idx"),
            models.Index(fields=["expires_at"], name="offers_expires_at_idx"),
            models.Index(
                fields=["discounted_price"], name="offers_discounted_price_idx"
            ),
            models.Index(
                fields=["discount_percent"], name="offers_discount_percent_idx"
            ),
            models.Index(fields=["product_type"], name="offers_product_type_idx"),
            models.Index(
                fields=["same_day_expiry"], name="offers_same_day_expiry_idx"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.name} [{self.status}]"


class OfferPhoto(models.Model):
    """Compressed product photo attached to an offer (max 5 in business rules)."""

    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    offer = models.ForeignKey(
        Offer,
        db_column="offer_id",
        on_delete=models.CASCADE,
        related_name="photos",
        db_index=False,
        db_constraint=False,
    )
    url = models.TextField()
    filename = models.TextField()
    size_bytes = models.IntegerField()
    mime_type = models.TextField()
    sort_order = models.IntegerField(default=0, db_default=0)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False
    )

    class Meta:
        db_table = "offer_photos"
        ordering = ["sort_order"]
        indexes = [
            models.Index(fields=["offer"], name="offer_photos_offer_id_idx"),
        ]

    def __str__(self) -> str:
        return self.filename


class StoredMedia(models.Model):
    """Persisted media bytes so uploaded offer photos survive ephemeral disks."""

    filename = models.TextField(primary_key=True)
    mime_type = models.TextField(default="image/jpeg")
    content = models.BinaryField()
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False
    )

    class Meta:
        db_table = "stored_media"

    def __str__(self) -> str:
        return self.filename
