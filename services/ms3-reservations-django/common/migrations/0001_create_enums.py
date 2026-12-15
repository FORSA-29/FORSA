"""
Native PostgreSQL enum types for MS3, identical to the Prisma schema:

    CREATE TYPE "ReservationStatus" AS ENUM
        ('PENDING', 'ACCEPTED', 'REFUSED', 'PICKED_UP', 'CANCELLED', 'EXPIRED');

Must run before ``reservations.0001`` (which depends on it explicitly).
On SQLite (local smoke tests) the operation is skipped, like MS2.
"""

from django.db import migrations

ENUMS = {
    "ReservationStatus": [
        "PENDING",
        "ACCEPTED",
        "REFUSED",
        "PICKED_UP",
        "CANCELLED",
        "EXPIRED",
    ],
}


def create_enums(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return
    for name, values in ENUMS.items():
        quoted = ", ".join(f"'{value}'" for value in values)
        schema_editor.execute(f'CREATE TYPE "{name}" AS ENUM ({quoted})')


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
