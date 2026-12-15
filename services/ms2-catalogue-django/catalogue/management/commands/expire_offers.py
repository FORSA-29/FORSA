"""Expire due offers and emit ``offer.expired`` (`python manage.py expire_offers`)."""

from __future__ import annotations

import signal
import threading
import time

from django.core.management.base import BaseCommand

from catalogue.expiration import check_and_expire_offers


class Command(BaseCommand):
    help = "Transition expired ACTIVE/PENDING_VERIFICATION offers to EXPIRED and publish offer.expired."

    def add_arguments(self, parser) -> None:
        parser.add_argument(
            "--loop",
            action="store_true",
            help="Run continuously on a fixed interval until interrupted (equivalent to Node's 1-minute cron).",
        )
        parser.add_argument(
            "--interval",
            type=float,
            default=60.0,
            help="Polling interval in seconds when --loop is enabled (default: 60).",
        )

    def handle(self, *args, **options):
        loop = bool(options["loop"])
        interval = max(1.0, float(options["interval"]))

        if not loop:
            expired = check_and_expire_offers()
            self.stdout.write(self.style.SUCCESS(f"Expired {len(expired)} offer(s)."))
            return

        stop_event = threading.Event()

        def _handle_signal(signum, frame):
            self.stdout.write(f"Received signal {signum}; stopping offer expiration loop...")
            stop_event.set()

        for sig_name in ("SIGINT", "SIGTERM"):
            sig = getattr(signal, sig_name, None)
            if sig is not None:
                signal.signal(sig, _handle_signal)

        self.stdout.write(f"Starting offer expiration loop (interval={interval}s)...")
        try:
            while not stop_event.is_set():
                try:
                    expired = check_and_expire_offers()
                    if expired:
                        self.stdout.write(f"Expired {len(expired)} offer(s).")
                except Exception as exc:
                    self.stderr.write(self.style.ERROR(f"Expiration pass failed: {exc}"))
                if stop_event.wait(interval):
                    break
        except KeyboardInterrupt:
            stop_event.set()

        self.stdout.write(self.style.SUCCESS("Offer expiration loop stopped cleanly."))
