"""
Exact PostgreSQL foreign key for ``stock_movements`` (see catalogue/0002).

    stock_movements.offer_id -> offers(id) ON DELETE RESTRICT ON UPDATE CASCADE
"""

from django.db import migrations

CONSTRAINT_NAME = "stock_movements_offer_id_fkey"


def create_constraint(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return
    schema_editor.execute(
        f'ALTER TABLE "stock_movements" ADD CONSTRAINT "{CONSTRAINT_NAME}" '
        'FOREIGN KEY ("offer_id") REFERENCES "offers" ("id") '
        "ON DELETE RESTRICT ON UPDATE CASCADE"
    )


def drop_constraint(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return
    schema_editor.execute(
        f'ALTER TABLE "stock_movements" DROP CONSTRAINT IF EXISTS "{CONSTRAINT_NAME}"'
    )


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0001_initial"),
        ("catalogue", "0002_prisma_foreign_keys"),
    ]

    operations = [
        migrations.RunPython(create_constraint, drop_constraint),
    ]
