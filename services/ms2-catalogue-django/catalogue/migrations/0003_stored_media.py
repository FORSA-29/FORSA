"""Add StoredMedia table so compressed offer photos persist across container restarts."""

import django.utils.timezone
from django.db import migrations, models
from django.db.models.expressions import RawSQL

import common.fields


class Migration(migrations.Migration):
    dependencies = [
        ("catalogue", "0002_prisma_foreign_keys"),
    ]

    operations = [
        migrations.CreateModel(
            name="StoredMedia",
            fields=[
                ("filename", models.TextField(primary_key=True, serialize=False)),
                ("mime_type", models.TextField(default="image/jpeg")),
                ("content", models.BinaryField()),
                (
                    "created_at",
                    common.fields.TimestampField(
                        db_default=RawSQL("CURRENT_TIMESTAMP", []),
                        default=django.utils.timezone.now,
                        editable=False,
                    ),
                ),
            ],
            options={
                "db_table": "stored_media",
            },
        ),
    ]
