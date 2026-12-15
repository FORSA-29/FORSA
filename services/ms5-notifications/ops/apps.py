"""Démarrage des consommateurs RabbitMQ, du worker e-mail, du bot Telegram et de Consul pour MS5."""
from __future__ import annotations

import os
import sys
import threading

from django.apps import AppConfig

_started = False


class OpsConfig(AppConfig):
    name = "ops"
    verbose_name = "MS5 — Opérations transverses (bus, Consul, santé)"

    def ready(self) -> None:
        global _started
        if _started:
            return
        _started = True

        maintenance = {
            "makemigrations",
            "migrate",
            "collectstatic",
            "test",
            "shell",
            "check",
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

        from notifications import business_events, email_worker, ingest, telegram
        from notifications.email_consumer import run as run_email_consumer
        from ops import consul
        from ops.events import bus

        if settings.CONSUL_ENABLED:
            threading.Thread(
                target=consul.register_forever, name="consul-registry", daemon=True
            ).start()

        if str(settings.EVENT_BUS_DRIVER).lower() == "rabbitmq":
            threading.Thread(
                target=bus.connect_silently, name="rabbitmq-preconnect", daemon=True
            ).start()
            threading.Thread(
                target=telegram.run_challenge_consumer, name="consumer-challenge", daemon=True
            ).start()
            threading.Thread(
                target=telegram.run_otp_consumer, name="consumer-otp", daemon=True
            ).start()
            threading.Thread(
                target=telegram.run_message_consumer, name="consumer-message", daemon=True
            ).start()
            threading.Thread(
                target=run_email_consumer, name="consumer-email", daemon=True
            ).start()
            threading.Thread(
                target=ingest.run_user_registered_consumer,
                name="consumer-user-registered",
                daemon=True,
            ).start()
            threading.Thread(
                target=ingest.run_shop_created_consumer,
                name="consumer-shop-created",
                daemon=True,
            ).start()
            threading.Thread(
                target=business_events.run_reservations_consumer,
                name="consumer-reservations",
                daemon=True,
            ).start()
            threading.Thread(
                target=business_events.run_merchants_consumer,
                name="consumer-merchants",
                daemon=True,
            ).start()
            threading.Thread(
                target=business_events.run_users_consumer,
                name="consumer-users",
                daemon=True,
            ).start()
            threading.Thread(
                target=business_events.run_offers_consumer,
                name="consumer-offers",
                daemon=True,
            ).start()
            threading.Thread(
                target=business_events.run_reviews_consumer,
                name="consumer-reviews",
                daemon=True,
            ).start()

        threading.Thread(
            target=email_worker.run_forever, name="email-worker", daemon=True
        ).start()
        threading.Thread(
            target=telegram.start_telegram_bot, name="telegram-bot", daemon=True
        ).start()
