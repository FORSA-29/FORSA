"""Expire overdue reservations (`python manage.py expire_reservations`)."""

from __future__ import annotations

import signal
import threading

from django.core.management.base import BaseCommand

from reservations.services import expire_overdue_reservations


class Command(BaseCommand):
    help = "Expire PENDING/ACCEPTED reservations past pickupEnd and publish reservation.expired."

    def add_arguments(self, parser) -> None:
        parser.add_argument(
            "--loop",
            action="store_true",
            help="Run continuously on a fixed interval (default 60s, like Node).",
        )
        parser.add_argument(
            "--interval",
            type=float,
            default=60.0,
            help="Polling interval in seconds when --loop is enabled.",
        )

    def handle(self, *args, **options):
        loop = bool(options["loop"])
        interval = max(1.0, float(options["interval"]))

        if not loop:
            expired = expire_overdue_reservations()
            self.stdout.write(self.style.SUCCESS(f"Expired {expired} reservation(s)."))
            return

        stop_event = threading.Event()

        def _handle_signal(signum, frame):
            self.stdout.write(f"Received signal {signum}; stopping expiration loop...")
            stop_event.set()

        for sig_name in ("SIGINT", "SIGTERM"):
            sig = getattr(signal, sig_name, None)
            if sig is not None:
                signal.signal(sig, _handle_signal)

        self.stdout.write(f"Starting reservation expiration loop (interval={interval}s)...")
        try:
            while not stop_event.is_set():
                try:
                    expired = expire_overdue_reservations()
                    if expired:
                        self.stdout.write(f"Expired {expired} reservation(s).")
                except Exception as exc:  # noqa: BLE001
                    self.stderr.write(self.style.ERROR(f"Expiration pass failed: {exc}"))
                if stop_event.wait(interval):
                    break
        except KeyboardInterrupt:
            stop_event.set()

        self.stdout.write(self.style.SUCCESS("Reservation expiration loop stopped cleanly."))
