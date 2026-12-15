from django.apps import AppConfig


class CommonConfig(AppConfig):
    """Shared API foundation: response envelope, errors, pagination, health."""

    name = "common"
    verbose_name = "Common API foundation"
    default_auto_field = "django.db.models.BigAutoField"
