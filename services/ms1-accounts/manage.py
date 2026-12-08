#!/usr/bin/env python
"""Point d'entrée CLI Django pour le microservice MS1 — Accounts & Shops."""
import os
import sys


def main() -> None:
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    from django.core.management import execute_from_command_line

    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()
