"""
Exact PostgreSQL foreign keys from the Prisma migration.

Django implements ``on_delete`` in Python and creates plain ``NO ACTION``
constraints. The original schema used:

    offers.category_id    -> categories(id)     ON DELETE RESTRICT ON UPDATE CASCADE
    offers.shop_id        -> shop_snapshots(id) ON DELETE RESTRICT ON UPDATE CASCADE
    offer_photos.offer_id -> offers(id)         ON DELETE CASCADE  ON UPDATE CASCADE

The models therefore declare ``db_constraint=False`` and this migration creates
the real constraints with the original names and actions.

Only PostgreSQL is targeted; SQLite (local fallback) keeps Django's Python-level
behaviour and skips these statements.
"""

from django.db import migrations

CONSTRAINTS = [
    (
        "offers_category_id_fkey",
        "offers",
        "category_id",
        "categories",
        "RESTRICT",
    ),
    (
        "offers_shop_id_fkey",
        "offers",
        "shop_id",
        "shop_snapshots",
        "RESTRICT",
    ),
    (
        "offer_photos_offer_id_fkey",
        "offer_photos",
        "offer_id",
        "offers",
        "CASCADE",
    ),
]


def create_constraints(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return
    for name, table, column, target_table, on_delete in CONSTRAINTS:
        schema_editor.execute(
            f'ALTER TABLE "{table}" ADD CONSTRAINT "{name}" '
            f'FOREIGN KEY ("{column}") REFERENCES "{target_table}" ("id") '
            f"ON DELETE {on_delete} ON UPDATE CASCADE"
        )


def drop_constraints(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return
    for name, table, *_ in CONSTRAINTS:
        schema_editor.execute(
            f'ALTER TABLE "{table}" DROP CONSTRAINT IF EXISTS "{name}"'
        )


class Migration(migrations.Migration):
    dependencies = [
        ("catalogue", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(create_constraints, drop_constraints),
    ]
