"""
Native PostgreSQL enum types, identical to the ones created by the Prisma
migration:

    CREATE TYPE "ShopStatus"   AS ENUM ('ACTIVE', 'SUSPENDED', 'CLOSED');
    CREATE TYPE "ProductType"  AS ENUM ('PACKAGED', 'FRESH');
    CREATE TYPE "OfferStatus"  AS ENUM ('DRAFT', ..., 'WITHDRAWN');
    CREATE TYPE "MovementType" AS ENUM ('RESERVE', 'RELEASE', 'ADJUSTMENT', 'PICKUP');

This migration has no dependency and must run before any table that uses one of
these types (``shops.0001``, ``catalogue.0001`` and ``inventory.0001`` depend on
it explicitly).

Django does not manage enum types itself, so they are created with raw SQL. On
non-PostgreSQL vendors (the SQLite fallback used only for local smoke tests) the
operation is skipped.
"""

from django.db import migrations

ENUMS = {
    "ShopStatus": ["ACTIVE", "SUSPENDED", "CLOSED"],
    "ProductType": ["PACKAGED", "FRESH"],
    "OfferStatus": [
        "DRAFT",
        "PENDING_VERIFICATION",
        "ACTIVE",
        "EXPIRED",
        "SOLD_OUT",
        "REJECTED",
        "HIDDEN",
        "WITHDRAWN",
    ],
    "MovementType": ["RESERVE", "RELEASE", "ADJUSTMENT", "PICKUP"],
}


def create_enums(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return
    for name, values in ENUMS.items():
        quoted = ", ".join(f"'{value}'" for value in values)
        schema_editor.execute(
            f'CREATE TYPE "{name}" AS ENUM ({quoted})'
        )


def drop_enums(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return
    for name in reversed(list(ENUMS)):
        schema_editor.execute(f'DROP TYPE IF EXISTS "{name}"')


class Migration(migrations.Migration):
    initial = True

    dependencies = []

    operations = [
        migrations.RunPython(create_enums, drop_enums),
    ]
