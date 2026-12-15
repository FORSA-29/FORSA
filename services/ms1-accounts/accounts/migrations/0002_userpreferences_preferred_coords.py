# Coordonnées serveur de la localisation préférée (synchro multi-navigateurs).

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="preferred_latitude",
            field=models.FloatField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="userpreferences",
            name="preferred_longitude",
            field=models.FloatField(blank=True, null=True),
        ),
    ]
