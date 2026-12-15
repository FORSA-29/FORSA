"""
Native PostgreSQL enum types for MS4, identical to the Prisma schema
``services/ms4-trust/prisma/schema.prisma``.

Must run before ``trust.0001`` (which depends on it explicitly).
On SQLite (local smoke tests) the operation is skipped, like MS2/MS3.
"""

from django.db import migrations

ENUMS = {
    "VerificationStatus": ["PENDING", "APPROVED", "REJECTED", "SUSPENDED"],
    "ReportReason": [
        "EXPIRED_PRODUCT",
        "SPOILED_FOOD",
        "SHOP_CLOSED",
        "WRONG_QUANTITY",
        "HYGIENE_ISSUE",
        "MISLEADING_OFFER",
        "OTHER",
    ],
    "ReportStatus": ["OPEN", "RESOLVED", "DISMISSED", "ARCHIVED"],
    "SanctionType": ["MERCHANT_SUSPENSION", "ACCOUNT_SUSPENSION", "REACTIVATION"],
    "DateCheckResult": ["PENDING", "MATCH", "MISMATCH", "UNCERTAIN", "EXPIRED_DATE"],
    "DateCheckStatus": ["PENDING", "AUTO_DECIDED", "MANUAL_REVIEW", "APPROVED", "REJECTED"],
    "EligibleReservationStatus": ["CREATED", "PICKED_UP", "CANCELLED", "EXPIRED", "REFUSED"],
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
