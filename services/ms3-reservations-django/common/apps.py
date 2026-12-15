from django.apps import AppConfig


class CommonConfig(AppConfig):
    """Shared API foundation: envelope, errors, pagination, health, auth."""

    name = "common"
    verbose_name = "Common API foundation"
    default_auto_field = "django.db.models.BigAutoField"
