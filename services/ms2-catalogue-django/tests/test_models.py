"""
Model tests — schema shape, defaults, constraints and delete behaviour.

These tests run against PostgreSQL (the service database), not SQLite, so they
exercise the real constraints created by the Django migrations.
"""

from __future__ import annotations

import re
import uuid
from datetime import timedelta
from decimal import Decimal

from django.db import DataError, IntegrityError, connection, transaction
from django.db.models import RestrictedError
from django.test import TestCase
from django.utils import timezone

from catalogue.models import (
    Category,
    Offer,
    OfferPhoto,
    OfferStatus,
    ProductType,
)
from inventory.models import MovementType, StockMovement
from shops.models import ShopSnapshot, ShopStatus

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")


def make_shop(shop_id: str = "shop-123-abc") -> ShopSnapshot:
    return ShopSnapshot.objects.create(
        id=shop_id,
        name="Superette El Bahia",
        address="1 rue des Oliviers, Alger",
        latitude=36.7538,
        longitude=3.0588,
        merchant_id="user-uuid-1234",
    )


def make_category(slug: str = "bakery") -> Category:
    return Category.objects.create(
        slug=slug,
        name_fr="Boulangerie",
        name_ar="مخبزة",
        icon="bread.svg",
    )


def make_offer(shop: ShopSnapshot, category: Category, **overrides) -> Offer:
    now = timezone.now()
    values = {
        "merchant_id": "user-uuid-1234",
        "shop": shop,
        "category": category,
        "name": "Pain de la veille",
        "description": "Lot de 10 baguettes",
        "product_type": ProductType.PACKAGED,
        "original_price": Decimal("650.00"),
        "discounted_price": Decimal("250.00"),
        "discount_percent": 62,
        "quantity_initial": 10,
        "expires_at": now + timedelta(days=1),
        "product_expiry_date": now + timedelta(days=2),
        "updated_at": now,
    }
    values.update(overrides)
    return Offer.objects.create(**values)


class TableAndIdentifierTests(TestCase):
    def test_table_names_match_prisma(self):
        self.assertEqual(Category._meta.db_table, "categories")
        self.assertEqual(Offer._meta.db_table, "offers")
        self.assertEqual(OfferPhoto._meta.db_table, "offer_photos")
        self.assertEqual(StockMovement._meta.db_table, "stock_movements")
        self.assertEqual(ShopSnapshot._meta.db_table, "shop_snapshots")

    def test_offer_id_is_a_uuid_string(self):
        category = make_category()
        shop = make_shop()
        offer = make_offer(shop, category)
        self.assertRegex(offer.id, UUID_RE)
        self.assertIsInstance(offer.id, str)

    def test_shop_id_is_an_external_opaque_string(self):
        shop = make_shop("shop-123-abc")
        self.assertEqual(shop.id, "shop-123-abc")

    def test_fk_columns_have_prisma_names(self):
        self.assertEqual(Offer._meta.get_field("shop").column, "shop_id")
        self.assertEqual(Offer._meta.get_field("category").column, "category_id")
        self.assertEqual(OfferPhoto._meta.get_field("offer").column, "offer_id")
        self.assertEqual(StockMovement._meta.get_field("offer").column, "offer_id")


class DefaultValueTests(TestCase):
    def test_category_defaults(self):
        category = Category.objects.create(slug="fruits", name_fr="Fruits", name_ar="فواكه")
        self.assertEqual(category.sort_order, 0)
        self.assertIsNotNone(category.created_at)

    def test_offer_defaults(self):
        offer = make_offer(make_shop(), make_category())
        self.assertEqual(offer.status, OfferStatus.DRAFT)
        self.assertEqual(offer.quantity_available, 1)
        self.assertFalse(offer.same_day_expiry)
        self.assertIsNone(offer.previous_status)
        self.assertIsNone(offer.published_at)
        self.assertIsNone(offer.expired_at)
        self.assertIsNotNone(offer.created_at)
        self.assertIsNotNone(offer.updated_at)

    def test_shop_defaults(self):
        shop = make_shop()
        self.assertEqual(shop.status, ShopStatus.ACTIVE)
        self.assertEqual(shop.average_rating, 0.0)
        self.assertEqual(shop.sales_count, 0)
        self.assertIsNotNone(shop.updated_at)

    def test_database_fills_created_at_on_raw_insert(self):
        """The DB default (not only the Python default) must exist."""
        category_id = str(uuid.uuid4())
        with connection.cursor() as cursor:
            cursor.execute(
                "INSERT INTO categories (id, slug, name_fr, name_ar) VALUES (%s, %s, %s, %s)",
                [category_id, "raw-insert", "Brut", "خام"],
            )
            cursor.execute(
                "SELECT sort_order, created_at FROM categories WHERE id = %s",
                [category_id],
            )
            sort_order, created_at = cursor.fetchone()
        self.assertEqual(sort_order, 0)
        self.assertIsNotNone(created_at)

    def test_database_fills_offer_defaults_on_raw_insert(self):
        shop, category = make_shop(), make_category()
        now = timezone.now()
        offer_id = str(uuid.uuid4())
        with connection.cursor() as cursor:
            cursor.execute(
                """
                INSERT INTO offers (
                    id, merchant_id, shop_id, category_id, name, description,
                    product_type, original_price, discounted_price,
                    discount_percent, quantity_initial, expires_at,
                    product_expiry_date, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                [
                    offer_id,
                    "user-uuid-1234",
                    shop.id,
                    category.id,
                    "Raw offer",
                    "inserted without status",
                    ProductType.FRESH,
                    Decimal("100.00"),
                    Decimal("50.00"),
                    50,
                    3,
                    now + timedelta(days=1),
                    now + timedelta(days=2),
                    now,
                ],
            )
            cursor.execute(
                "SELECT status, quantity_available, same_day_expiry, created_at "
                "FROM offers WHERE id = %s",
                [offer_id],
            )
            status, quantity, same_day, created_at = cursor.fetchone()
        self.assertEqual(status, "DRAFT")
        self.assertEqual(quantity, 1)
        self.assertFalse(same_day)
        self.assertIsNotNone(created_at)


class ConstraintTests(TestCase):
    def test_decimal_precision_is_ten_two(self):
        offer = make_offer(make_shop(), make_category(), original_price=Decimal("10.999"))
        offer.refresh_from_db()
        self.assertEqual(offer.original_price, Decimal("11.00"))

    def test_category_slug_is_unique(self):
        make_category("bakery")
        with self.assertRaises(IntegrityError), transaction.atomic():
            make_category("bakery")

    def test_offer_status_is_enforced_by_the_database(self):
        offer = make_offer(make_shop(), make_category())
        with self.assertRaises(DataError), transaction.atomic():
            Offer.objects.filter(pk=offer.pk).update(status="BOGUS")

    def test_offer_previous_status_is_enforced_when_not_null(self):
        offer = make_offer(make_shop(), make_category())
        with self.assertRaises(DataError), transaction.atomic():
            Offer.objects.filter(pk=offer.pk).update(previous_status="BOGUS")

    def test_product_type_is_enforced_by_the_database(self):
        offer = make_offer(make_shop(), make_category())
        with self.assertRaises(DataError), transaction.atomic():
            Offer.objects.filter(pk=offer.pk).update(product_type="FROZEN")

    def test_shop_status_is_enforced_by_the_database(self):
        shop = make_shop()
        with self.assertRaises(DataError), transaction.atomic():
            ShopSnapshot.objects.filter(pk=shop.pk).update(status="DELETED")

    def test_movement_type_is_enforced_by_the_database(self):
        offer = make_offer(make_shop(), make_category())
        with self.assertRaises(DataError), transaction.atomic():
            StockMovement.objects.create(
                offer=offer, movement_type="BOGUS", quantity=1
            )

    def test_stock_movement_is_idempotent_per_reservation_and_type(self):
        offer = make_offer(make_shop(), make_category())
        StockMovement.objects.create(
            offer=offer,
            reservation_id="res-1",
            movement_type=MovementType.RESERVE,
            quantity=2,
        )
        with self.assertRaises(IntegrityError), transaction.atomic():
            StockMovement.objects.create(
                offer=offer,
                reservation_id="res-1",
                movement_type=MovementType.RESERVE,
                quantity=2,
            )

    def test_same_reservation_may_have_reserve_and_release(self):
        offer = make_offer(make_shop(), make_category())
        StockMovement.objects.create(
            offer=offer, reservation_id="res-1",
            movement_type=MovementType.RESERVE, quantity=2,
        )
        StockMovement.objects.create(
            offer=offer, reservation_id="res-1",
            movement_type=MovementType.RELEASE, quantity=2,
        )
        self.assertEqual(StockMovement.objects.filter(reservation_id="res-1").count(), 2)

    def test_adjustments_without_reservation_are_not_blocked(self):
        offer = make_offer(make_shop(), make_category())
        StockMovement.objects.create(
            offer=offer, reservation_id=None,
            movement_type=MovementType.ADJUSTMENT, quantity=1,
        )
        StockMovement.objects.create(
            offer=offer, reservation_id=None,
            movement_type=MovementType.ADJUSTMENT, quantity=-1,
        )
        self.assertEqual(StockMovement.objects.filter(reservation_id=None).count(), 2)


class DeleteBehaviourTests(TestCase):
    def test_deleting_an_offer_cascades_to_its_photos_at_database_level(self):
        offer = make_offer(make_shop(), make_category())
        OfferPhoto.objects.create(
            offer=offer,
            url="/media/a.jpg",
            filename="a.jpg",
            size_bytes=1234,
            mime_type="image/jpeg",
        )
        with connection.cursor() as cursor:
            cursor.execute("DELETE FROM offers WHERE id = %s", [offer.id])
        self.assertFalse(OfferPhoto.objects.filter(offer_id=offer.id).exists())

    def test_category_with_offers_cannot_be_deleted_at_database_level(self):
        offer = make_offer(make_shop(), make_category())
        with self.assertRaises(IntegrityError), transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute("DELETE FROM categories WHERE id = %s", [offer.category_id])

    def test_category_with_offers_cannot_be_deleted_through_the_orm(self):
        offer = make_offer(make_shop(), make_category())
        with self.assertRaises(RestrictedError):
            offer.category.delete()

    def test_shop_with_offers_cannot_be_deleted_through_the_orm(self):
        offer = make_offer(make_shop(), make_category())
        with self.assertRaises(RestrictedError):
            offer.shop.delete()

    def test_deleting_an_offer_does_not_delete_stock_movements_silently(self):
        offer = make_offer(make_shop(), make_category())
        StockMovement.objects.create(
            offer=offer, movement_type=MovementType.ADJUSTMENT, quantity=1
        )
        with self.assertRaises(RestrictedError):
            offer.delete()


class IndexTests(TestCase):
    def test_prisma_indexes_exist(self):
        expected = {
            "offers_status_idx",
            "offers_merchant_id_idx",
            "offers_shop_id_idx",
            "offers_category_id_idx",
            "offers_expires_at_idx",
            "offers_discounted_price_idx",
            "offers_discount_percent_idx",
            "offers_product_type_idx",
            "offers_same_day_expiry_idx",
            "offer_photos_offer_id_idx",
            "stock_movements_offer_id_idx",
            "stock_movements_reservation_id_idx",
            "stock_movements_movement_type_idx",
        }
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'"
            )
            existing = {row[0] for row in cursor.fetchall()}
        self.assertTrue(expected.issubset(existing), expected - existing)

    def test_stock_idempotency_key_is_a_unique_index_like_prisma(self):
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT indexdef FROM pg_indexes
                WHERE schemaname = 'public' AND indexname = %s
                """,
                ["stock_movements_reservation_id_movement_type_key"],
            )
            row = cursor.fetchone()
        self.assertIsNotNone(row)
        self.assertIn("CREATE UNIQUE INDEX", row[0])


class PostgresTypeTests(TestCase):
    """The database types themselves must match Prisma, not just ORM behaviour."""

    def test_enum_columns_use_native_postgres_enum_types(self):
        expected = {
            ("shop_snapshots", "status"): "ShopStatus",
            ("offers", "product_type"): "ProductType",
            ("offers", "status"): "OfferStatus",
            ("offers", "previous_status"): "OfferStatus",
            ("stock_movements", "movement_type"): "MovementType",
        }
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT table_name, column_name, data_type, udt_name
                FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = ANY(%s)
                """,
                [["shop_snapshots", "offers", "stock_movements"]],
            )
            rows = {
                (table, column): (data_type, udt_name)
                for table, column, data_type, udt_name in cursor.fetchall()
            }
        for key, enum_name in expected.items():
            self.assertEqual(rows[key], ("USER-DEFINED", enum_name), key)

    def test_timestamps_are_timestamp_three_without_time_zone(self):
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT table_name, column_name, data_type, datetime_precision
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = ANY(%s)
                  AND column_name LIKE %s
                """,
                [
                    [
                        "categories",
                        "shop_snapshots",
                        "offers",
                        "offer_photos",
                        "stock_movements",
                    ],
                    "%\\_at",
                ],
            )
            rows = cursor.fetchall()
        self.assertTrue(rows)
        for table, column, data_type, precision in rows:
            self.assertEqual(
                (data_type, precision),
                ("timestamp without time zone", 3),
                f"{table}.{column}",
            )


class EnumValueTests(TestCase):
    def test_offer_status_values_match_prisma(self):
        self.assertEqual(
            OfferStatus.values,
            [
                "DRAFT",
                "PENDING_VERIFICATION",
                "ACTIVE",
                "EXPIRED",
                "SOLD_OUT",
                "REJECTED",
                "HIDDEN",
                "WITHDRAWN",
            ],
        )

    def test_other_enum_values_match_prisma(self):
        self.assertEqual(ProductType.values, ["PACKAGED", "FRESH"])
        self.assertEqual(ShopStatus.values, ["ACTIVE", "SUSPENDED", "CLOSED"])
        self.assertEqual(
            MovementType.values, ["RESERVE", "RELEASE", "ADJUSTMENT", "PICKUP"]
        )
