"""
Make the PostgreSQL index catalogue identical to the Prisma migration.

Django adds technical indexes that Prisma never created, and shortens two names
because of its 30-character index-name limit (an Oracle compatibility rule):

1. Every ``TEXT`` primary key gets an extra ``..._like`` index using the
   ``text_pattern_ops`` operator class (Django uses it for ``LIKE`` queries).
   Prisma's schema has no such indexes.
2. ``stock_movements_reserv_id_idx`` and ``stock_movements_type_idx`` are the
   shortened names; Prisma used the full column names.
3. ``categories_slug_key`` and
   ``stock_movements_reservation_id_movement_type_key`` were created by Django
   as unique *constraints*. Prisma created unique *indexes*. They are converted
   to plain unique indexes with the same names, so ``pg_constraint`` and
   ``pg_indexes`` both match the reference database.

Only PostgreSQL is targeted; other vendors keep Django's behaviour.

Reverse note: the ``..._like`` indexes are not recreated on reverse. They are
purely technical and are re-dropped by any forward re-run of this migration.
"""

from django.db import migrations

TABLES = [
    "categories",
    "shop_snapshots",
    "offers",
    "offer_photos",
    "stock_movements",
]

RENAMED_INDEXES = [
    (
        "stock_movements_reserv_id_idx",
        "stock_movements_reservation_id_idx",
    ),
    (
        "stock_movements_type_idx",
        "stock_movements_movement_type_idx",
    ),
]

UNIQUE_INDEXES = [
    ("categories", "categories_slug_key", "slug"),
    (
        "stock_movements",
        "stock_movements_reservation_id_movement_type_key",
        "reservation_id, movement_type",
    ),
]


def normalise_indexes(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return

    with schema_editor.connection.cursor() as cursor:
        # 1. Drop Django's extra text_pattern_ops indexes on TEXT primary keys.
        cursor.execute(
            """
            SELECT indexname
            FROM pg_indexes
            WHERE schemaname = 'public'
              AND tablename = ANY(%s)
              AND indexname LIKE %s
            """,
            [TABLES, "%\\_like"],
        )
        for (index_name,) in cursor.fetchall():
            cursor.execute(f'DROP INDEX IF EXISTS "{index_name}"')

        # 2. Restore the index names used by Prisma.
        for old_name, new_name in RENAMED_INDEXES:
            cursor.execute(
                f'ALTER INDEX IF EXISTS "{old_name}" RENAME TO "{new_name}"'
            )

        # 3. Unique constraint -> unique index, with the Prisma names.
        for table, name, columns in UNIQUE_INDEXES:
            cursor.execute(
                f'ALTER TABLE "{table}" DROP CONSTRAINT IF EXISTS "{name}"'
            )
            cursor.execute(
                f'CREATE UNIQUE INDEX IF NOT EXISTS "{name}" '
                f'ON "{table}" ({columns})'
            )


def restore_constraints(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return

    with schema_editor.connection.cursor() as cursor:
        for table, name, columns in UNIQUE_INDEXES:
            cursor.execute(f'DROP INDEX IF EXISTS "{name}"')
            cursor.execute(
                f'ALTER TABLE "{table}" ADD CONSTRAINT "{name}" '
                f"UNIQUE ({columns})"
            )

        for old_name, new_name in RENAMED_INDEXES:
            cursor.execute(
                f'ALTER INDEX IF EXISTS "{new_name}" RENAME TO "{old_name}"'
            )


class Migration(migrations.Migration):
    dependencies = [
        ("common", "0001_create_enums"),
        ("shops", "0001_initial"),
        ("catalogue", "0001_initial"),
        ("inventory", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(normalise_indexes, restore_constraints),
    ]
