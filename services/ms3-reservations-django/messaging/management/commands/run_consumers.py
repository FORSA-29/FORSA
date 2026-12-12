"""Run MS3 RabbitMQ consumers (`python manage.py run_consumers`)."""

from __future__ import annotations

import signal
import threading

from django.core.management.base import BaseCommand

from messaging.consumers import start_consumers


class Command(BaseCommand):
    help = "Consume FORSA domain events (merchant.*, offer.*) until interrupted."

    def handle(self, *args, **options):
        stop_event = threading.Event()

        def _handle_signal(signum, frame):
            self.stdout.write(f"Received signal {signum}; shutting down RabbitMQ consumers...")
            stop_event.set()

        for sig_name in ("SIGINT", "SIGTERM"):
            sig = getattr(signal, sig_name, None)
            if sig is not None:
                signal.signal(sig, _handle_signal)

        self.stdout.write("Starting MS3 RabbitMQ consumers...")
        try:
            start_consumers(stop_event=stop_event)
        except KeyboardInterrupt:
            stop_event.set()
        self.stdout.write(self.style.SUCCESS("RabbitMQ consumers stopped cleanly."))
