"""Commande manuelle de démarrage des consommateurs RabbitMQ et du bot Telegram."""
from __future__ import annotations

import threading
import time

from django.core.management.base import BaseCommand

from notifications import business_events, email_worker, ingest, telegram
from notifications.email_consumer import run as run_email_consumer


class Command(BaseCommand):
    help = "Démarre les consommateurs RabbitMQ, le worker e-mail et le bot Telegram FORSA."

    def handle(self, *args, **options) -> None:
        targets = [
            ("consumer-challenge", telegram.run_challenge_consumer),
            ("consumer-otp", telegram.run_otp_consumer),
            ("consumer-message", telegram.run_message_consumer),
            ("consumer-email", run_email_consumer),
            ("consumer-user-registered", ingest.run_user_registered_consumer),
            ("consumer-shop-created", ingest.run_shop_created_consumer),
            ("consumer-reservations", business_events.run_reservations_consumer),
            ("consumer-merchants", business_events.run_merchants_consumer),
            ("consumer-users", business_events.run_users_consumer),
            ("consumer-offers", business_events.run_offers_consumer),
            ("consumer-reviews", business_events.run_reviews_consumer),
            ("email-worker", email_worker.run_forever),
            ("telegram-bot", telegram.start_telegram_bot),
        ]
        for name, target in targets:
            threading.Thread(target=target, name=name, daemon=True).start()

        self.stdout.write(self.style.SUCCESS("Consommateurs MS5, worker e-mail et bot Telegram démarrés."))
        try:
            while True:
                time.sleep(60)
        except KeyboardInterrupt:
            telegram.stop_telegram_bot()
            self.stdout.write("Arrêt MS5.")
