"""
Seed de démonstration MS3 (Django) — idempotent.

Reproduit les 3 réservations de démo du seed Node :
PICKED_UP, ACCEPTED, PENDING pour le client dev-customer-1.

Usage : python manage.py seed_demo   (ou : python seed_demo.py)
"""

from __future__ import annotations

import os
import sys
from datetime import timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

if __name__ == "__main__":
    import django

    django.setup()
    from reservations.management.commands.seed_demo import seed_demo

    seed_demo()
    print("seed OK (3 reservations, idempotent)")
