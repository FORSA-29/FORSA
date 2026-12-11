"""Safely validate and prepare an existing Prisma PostgreSQL DB for Django cutover.

Explicit operator command only — NEVER run at application startup.
Defaults to read-only ``--dry-run`` when neither ``--dry-run`` nor ``--apply``
is provided, rejects ambiguous ``--dry-run`` + ``--apply`` together, and
requires ``--backup-verified``, ``--confirm-fake-migrations``, and
``--confirm-database <exact_database_name>`` before writing migration history.
"""

from __future__ import annotations

from django.core.management.base import BaseCommand, CommandError

from common.cutover import (
    CutoverValidationError,
    get_target_db_info,
    run_prisma_cutover,
)


class Command(BaseCommand):
    help = "Verify Prisma PostgreSQL schema parity and safely sync Django migration history."

    def add_arguments(self, parser) -> None:
        parser.add_argument(
            "--database",
            default="default",
            help="Django database alias to inspect (default: 'default').",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            default=False,
            help="Verify schema and show pending migrations without modifying django_migrations (read-only default).",
        )
        parser.add_argument(
            "--apply",
            action="store_true",
            default=False,
            help="Apply contenttypes/auth migrations and fake-record validated MS2 domain migrations.",
        )
        parser.add_argument(
            "--backup-verified",
            action="store_true",
            default=False,
            help="Required with --apply: operator declaration confirming a verified pg_dump backup exists.",
        )
        parser.add_argument(
            "--confirm-fake-migrations",
            action="store_true",
            default=False,
            help="Required with --apply: confirms recording fake history for validated MS2 migrations.",
        )
        parser.add_argument(
            "--confirm-database",
            default="",
            help="Required with --apply: exact PostgreSQL database name matching the resolved connection.",
        )

    def handle(self, *args, **options):
        if options["dry_run"] and options["apply"]:
            raise CommandError(
                "Ambiguous options: pass either --dry-run or --apply, not both."
            )

        db_alias = options["database"]
        dry_run = not bool(options["apply"])

        target = get_target_db_info(db_alias=db_alias)
        self.stdout.write(
            f"Target PostgreSQL [{target['alias']}]: "
            f"host={target['host']} port={target['port']} "
            f"database={target['name']} user={target['user']}"
        )

        try:
            report = run_prisma_cutover(
                db_alias=db_alias,
                dry_run=dry_run,
                backup_verified=bool(options["backup_verified"]),
                confirm_fake_migrations=bool(options["confirm_fake_migrations"]),
                confirm_database=options["confirm_database"] or None,
            )
        except CutoverValidationError as exc:
            raise CommandError(str(exc)) from exc

        if report.already_synced:
            self.stdout.write(
                self.style.SUCCESS(
                    f"Schema verified (0 diffs); database '{target['name']}' is already synced with Django."
                )
            )
            return

        if dry_run:
            self.stdout.write(
                self.style.SUCCESS(
                    f"Dry-run passed: schema matches Prisma MS2 reference (0 diffs). "
                    f"Pending migrations ({len(report.unapplied_migrations)}): "
                    + ", ".join(f"{a}.{n}" for a, n in report.unapplied_migrations)
                )
            )
            return

        self.stdout.write(
            self.style.SUCCESS(
                f"Cutover bookkeeping completed safely on '{target['name']}': 0 pending migrations, 0 schema diffs."
            )
        )
