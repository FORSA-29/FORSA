# Préférence e-mail (toggle MS5 « Notifications par e-mail ») : jusqu'ici le
# frontend pouvait basculer le switch mais MS1 n'avait aucun champ pour le
# persister, contrairement à push_enabled / telegram_notifications.

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0002_userpreferences_preferred_coords"),
    ]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="email_notifications",
            field=models.BooleanField(default=True),
        ),
    ]
