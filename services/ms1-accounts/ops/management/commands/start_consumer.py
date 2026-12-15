"""Commande Django personnalisée pour lancer les consommateurs RabbitMQ de MS1 (pika)."""
from django.core.management.base import BaseCommand

from ops import consumers


class Command(BaseCommand):
    help = "Lance les consommateurs RabbitMQ (pika) du microservice MS1"

    def handle(self, *args, **options) -> None:
        self.stdout.write("Démarrage des consommateurs RabbitMQ MS1 (en attente de messages)...")
        consumers.run()
