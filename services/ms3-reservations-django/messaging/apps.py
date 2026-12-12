from __future__ import annotations

import atexit

from django.apps import AppConfig


class MessagingConfig(AppConfig):
    """Django app configuration for RabbitMQ messaging and event consumers."""

    default_auto_field = "django.db.models.BigAutoField"
    name = "messaging"

    def ready(self) -> None:
        from messaging.rabbitmq import close_rabbitmq

        atexit.register(close_rabbitmq)
