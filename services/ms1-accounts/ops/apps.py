"""Configuration applicative MS1 : groupes Django, Consul et consommateurs RabbitMQ."""
from __future__ import annotations

import os
import sys
import threading

from django.apps import AppConfig

_started = False


class OpsConfig(AppConfig):
    name = "ops"
    verbose_name = "MS1 — Opérations transverses (bus, Consul, santé)"

    def ready(self) -> None:
        global _started
        if _started:
            return
        _started = True

        from django.db.models.signals import post_migrate

        def _ensure_role_groups(sender, **kwargs) -> None:
            from django.contrib.auth.models import Group

            for role_name in ("CUSTOMER", "MERCHANT", "ADMIN"):
                Group.objects.get_or_create(name=role_name)

        post_migrate.connect(_ensure_role_groups, weak=False)

        maintenance = {
            "makemigrations",
            "migrate",
            "collectstatic",
            "test",
            "shell",
            "check",
            "seed_demo",
            "start_consumer",
        }
        if any(cmd in sys.argv for cmd in maintenance):
            return

        if (
            "runserver" in sys.argv
            and "--noreload" not in sys.argv
            and os.environ.get("RUN_MAIN") != "true"
        ):
            return

        from django.conf import settings

        if settings.CONSUL_ENABLED:
            from ops.consul import register_forever

            threading.Thread(
                target=register_forever, name="consul-registry", daemon=True
            ).start()

        from ops import consumers
        from ops.events import bus

        if str(settings.EVENT_BUS_DRIVER).lower() == "rabbitmq":
            threading.Thread(
                target=bus.connect_silently, name="rabbitmq-preconnect", daemon=True
            ).start()
            threading.Thread(
                target=consumers.run, name="rabbitmq-consumer", daemon=True
            ).start()
        else:
            consumers.register_memory_handlers()
