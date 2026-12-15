"""Safe verification and non-destructive Django migration cutover for Prisma DBs.

Validates that an existing PostgreSQL database matches the complete MS2 Prisma
schema (all 4 enum types and labels, 5 domain tables, 58 columns with exact
nullability and defaults, 5 primary keys, 4 foreign keys with ON DELETE/ON UPDATE
actions, and 20 btree/unique indexes) BEFORE recording Django's migration history.

Never executes automatically at application startup. Refuses any database that
fails verification or lacks explicit confirmation/backup flags.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from django.core.management import call_command
from django.db import connections
from django.db.migrations.executor import MigrationExecutor

MS2_DOMAIN_APPS: tuple[str, ...] = ("common", "shops", "catalogue", "inventory")
MS2_FAKE_TARGETS: tuple[tuple[str, str], ...] = (
    ("common", "0001_create_enums"),
    ("shops", "0001_initial"),
    ("catalogue", "0002_prisma_foreign_keys"),
    ("inventory", "0002_prisma_foreign_keys"),
    ("common", "0002_prisma_indexes"),
)

EXPECTED_ENUMS: dict[str, tuple[str, ...]] = {
    "ShopStatus": ("ACTIVE", "SUSPENDED", "CLOSED"),
    "ProductType": ("PACKAGED", "FRESH"),
    "OfferStatus": (
        "DRAFT",
        "PENDING_VERIFICATION",
        "ACTIVE",
        "EXPIRED",
        "SOLD_OUT",
        "REJECTED",
        "HIDDEN",
        "WITHDRAWN",
    ),
    "MovementType": ("RESERVE", "RELEASE", "ADJUSTMENT", "PICKUP"),
}

# Exact expected column metadata (table, column) -> (type, is_nullable, default)
EXPECTED_COLUMNS: dict[tuple[str, str], tuple[str, str, str]] = {
    ("categories", "id"): ("text", "NO", "—"),
    ("categories", "slug"): ("text", "NO", "—"),
    ("categories", "name_fr"): ("text", "NO", "—"),
    ("categories", "name_ar"): ("text", "NO", "—"),
    ("categories", "icon"): ("text", "YES", "—"),
    ("categories", "sort_order"): ("integer", "NO", "0"),
    ("categories", "created_at"): ("timestamp(3)", "NO", "CURRENT_TIMESTAMP"),
    ("shop_snapshots", "id"): ("text", "NO", "—"),
    ("shop_snapshots", "name"): ("text", "NO", "—"),
    ("shop_snapshots", "address"): ("text", "NO", "—"),
    ("shop_snapshots", "latitude"): ("double precision", "NO", "—"),
    ("shop_snapshots", "longitude"): ("double precision", "NO", "—"),
    ("shop_snapshots", "status"): ('enum "ShopStatus"', "NO", "'ACTIVE'"),
    ("shop_snapshots", "average_rating"): ("double precision", "NO", "0"),
    ("shop_snapshots", "sales_count"): ("integer", "NO", "0"),
    ("shop_snapshots", "merchant_id"): ("text", "NO", "—"),
    ("shop_snapshots", "updated_at"): ("timestamp(3)", "NO", "—"),
    ("offers", "id"): ("text", "NO", "—"),
    ("offers", "merchant_id"): ("text", "NO", "—"),
    ("offers", "shop_id"): ("text", "NO", "—"),
    ("offers", "category_id"): ("text", "NO", "—"),
    ("offers", "name"): ("text", "NO", "—"),
    ("offers", "description"): ("text", "NO", "—"),
    ("offers", "product_type"): ('enum "ProductType"', "NO", "—"),
    ("offers", "same_day_expiry"): ("boolean", "NO", "false"),
    ("offers", "original_price"): ("numeric(10,2)", "NO", "—"),
    ("offers", "discounted_price"): ("numeric(10,2)", "NO", "—"),
    ("offers", "discount_percent"): ("integer", "NO", "—"),
    ("offers", "quantity_available"): ("integer", "NO", "1"),
    ("offers", "quantity_initial"): ("integer", "NO", "—"),
    ("offers", "expires_at"): ("timestamp(3)", "NO", "—"),
    ("offers", "product_expiry_date"): ("timestamp(3)", "NO", "—"),
    ("offers", "status"): ('enum "OfferStatus"', "NO", "'DRAFT'"),
    ("offers", "previous_status"): ('enum "OfferStatus"', "YES", "—"),
    ("offers", "date_photo_url"): ("text", "YES", "—"),
    ("offers", "verification_event_id"): ("text", "YES", "—"),
    ("offers", "rejection_reason"): ("text", "YES", "—"),
    ("offers", "created_at"): ("timestamp(3)", "NO", "CURRENT_TIMESTAMP"),
    ("offers", "updated_at"): ("timestamp(3)", "NO", "—"),
    ("offers", "published_at"): ("timestamp(3)", "YES", "—"),
    ("offers", "expired_at"): ("timestamp(3)", "YES", "—"),
    ("offer_photos", "id"): ("text", "NO", "—"),
    ("offer_photos", "offer_id"): ("text", "NO", "—"),
    ("offer_photos", "url"): ("text", "NO", "—"),
    ("offer_photos", "filename"): ("text", "NO", "—"),
    ("offer_photos", "mime_type"): ("text", "NO", "—"),
    ("offer_photos", "size_bytes"): ("integer", "NO", "—"),
    ("offer_photos", "sort_order"): ("integer", "NO", "0"),
    ("offer_photos", "created_at"): ("timestamp(3)", "NO", "CURRENT_TIMESTAMP"),
    ("stock_movements", "id"): ("text", "NO", "—"),
    ("stock_movements", "offer_id"): ("text", "NO", "—"),
    ("stock_movements", "reservation_id"): ("text", "YES", "—"),
    ("stock_movements", "movement_type"): ('enum "MovementType"', "NO", "—"),
    ("stock_movements", "quantity"): ("integer", "NO", "—"),
    ("stock_movements", "reason"): ("text", "YES", "—"),
    ("stock_movements", "created_at"): ("timestamp(3)", "NO", "CURRENT_TIMESTAMP"),
}

# (table, index_name) -> (is_unique, method, columns_tuple)
EXPECTED_INDEXES: dict[tuple[str, str], tuple[bool, str, tuple[str, ...]]] = {
    ("categories", "categories_pkey"): (True, "btree", ("id",)),
    ("categories", "categories_slug_key"): (True, "btree", ("slug",)),
    ("offer_photos", "offer_photos_pkey"): (True, "btree", ("id",)),
    ("offer_photos", "offer_photos_offer_id_idx"): (False, "btree", ("offer_id",)),
    ("offers", "offers_pkey"): (True, "btree", ("id",)),
    ("offers", "offers_category_id_idx"): (False, "btree", ("category_id",)),
    ("offers", "offers_discount_percent_idx"): (False, "btree", ("discount_percent",)),
    ("offers", "offers_discounted_price_idx"): (False, "btree", ("discounted_price",)),
    ("offers", "offers_expires_at_idx"): (False, "btree", ("expires_at",)),
    ("offers", "offers_merchant_id_idx"): (False, "btree", ("merchant_id",)),
    ("offers", "offers_product_type_idx"): (False, "btree", ("product_type",)),
    ("offers", "offers_same_day_expiry_idx"): (False, "btree", ("same_day_expiry",)),
    ("offers", "offers_shop_id_idx"): (False, "btree", ("shop_id",)),
    ("offers", "offers_status_idx"): (False, "btree", ("status",)),
    ("shop_snapshots", "shop_snapshots_pkey"): (True, "btree", ("id",)),
    ("stock_movements", "stock_movements_pkey"): (True, "btree", ("id",)),
    ("stock_movements", "stock_movements_movement_type_idx"): (False, "btree", ("movement_type",)),
    ("stock_movements", "stock_movements_offer_id_idx"): (False, "btree", ("offer_id",)),
    ("stock_movements", "stock_movements_reservation_id_idx"): (False, "btree", ("reservation_id",)),
    ("stock_movements", "stock_movements_reservation_id_movement_type_key"): (
        True,
        "btree",
        ("reservation_id", "movement_type"),
    ),
}

EXPECTED_PKS: dict[tuple[str, str], tuple[str, ...]] = {
    ("categories", "categories_pkey"): ("id",),
    ("shop_snapshots", "shop_snapshots_pkey"): ("id",),
    ("offers", "offers_pkey"): ("id",),
    ("offer_photos", "offer_photos_pkey"): ("id",),
    ("stock_movements", "stock_movements_pkey"): ("id",),
}

# (table, fk_name) -> (local_cols, ref_table, ref_cols, on_delete, on_update)
EXPECTED_FKS: dict[tuple[str, str], tuple[tuple[str, ...], str, tuple[str, ...], str, str]] = {
    ("offer_photos", "offer_photos_offer_id_fkey"): (("offer_id",), "offers", ("id",), "c", "c"),
    ("offers", "offers_category_id_fkey"): (("category_id",), "categories", ("id",), "r", "c"),
    ("offers", "offers_shop_id_fkey"): (("shop_id",), "shop_snapshots", ("id",), "r", "c"),
    ("stock_movements", "stock_movements_offer_id_fkey"): (("offer_id",), "offers", ("id",), "r", "c"),
}

TABLES = ["categories", "shop_snapshots", "offers", "offer_photos", "stock_movements"]
ENUM_TABLES = {
    ("shop_snapshots", "status"): "ShopStatus",
    ("offers", "product_type"): "ProductType",
    ("offers", "status"): "OfferStatus",
    ("offers", "previous_status"): "OfferStatus",
    ("stock_movements", "movement_type"): "MovementType",
}


class CutoverValidationError(RuntimeError):
    """Raised when target PostgreSQL state does not satisfy safe cutover invariants."""


@dataclass
class CutoverReport:
    schema_diffs: list[str] = field(default_factory=list)
    existing_domain_migrations: list[tuple[str, str]] = field(default_factory=list)
    unapplied_migrations: list[tuple[str, str]] = field(default_factory=list)
    target_info: dict[str, str] = field(default_factory=dict)
    applied: bool = False
    already_synced: bool = False


def get_target_db_info(db_alias: str = "default") -> dict[str, str]:
    """Return non-secret PostgreSQL target metadata (never includes passwords)."""
    conn = connections[db_alias]
    settings_dict = conn.settings_dict
    return {
        "alias": db_alias,
        "host": str(settings_dict.get("HOST") or "localhost"),
        "port": str(settings_dict.get("PORT") or "5432"),
        "name": str(settings_dict.get("NAME") or ""),
        "user": str(settings_dict.get("USER") or ""),
    }


def _normalise_type(row: dict[str, Any]) -> str:
    table, column, data_type = row["table_name"], row["column_name"], row["data_type"]
    if data_type == "USER-DEFINED":
        return f'enum "{ENUM_TABLES.get((table, column), row["udt_name"])}"'
    if data_type == "character varying":
        return f"varchar({row['character_maximum_length']})"
    if data_type == "numeric":
        return f"numeric({row['numeric_precision']},{row['numeric_scale']})"
    if data_type == "timestamp with time zone":
        return f"timestamptz({row['datetime_precision']})"
    if data_type == "timestamp without time zone":
        return f"timestamp({row['datetime_precision']})"
    return data_type


def _normalise_default(raw: str | None) -> str:
    if not raw:
        return "—"
    value = re.sub(r'::(?:"[^"]+"|[a-zA-Z_ ]+)(\(\d+(,\d+)?\))?', "", raw).strip()
    if value.startswith("(") and value.endswith(")"):
        value = value[1:-1]
    if re.fullmatch(r"-?\d+\.0", value):
        value = value[:-2]
    return value


def inspect_postgres_schema(db_alias: str = "default") -> list[str]:
    """Return a list of schema discrepancies against the canonical Prisma MS2 schema."""
    conn = connections[db_alias]
    if conn.vendor != "postgresql":
        raise CutoverValidationError(
            f"Prisma cutover requires PostgreSQL (detected vendor={conn.vendor!r})."
        )

    diffs: list[str] = []
    with conn.cursor() as cur:
        # 1. Enum types & values
        cur.execute(
            """
            SELECT t.typname, e.enumlabel
            FROM pg_type t
            JOIN pg_enum e ON e.enumtypid = t.oid
            JOIN pg_namespace n ON n.oid = t.typnamespace
            WHERE n.nspname = 'public' AND t.typname = ANY(%s)
            ORDER BY t.typname, e.enumsortorder
            """,
            (list(EXPECTED_ENUMS.keys()),),
        )
        actual_enums: dict[str, list[str]] = {}
        for typname, label in cur.fetchall():
            actual_enums.setdefault(typname, []).append(label)

        for enum_name, expected_labels in EXPECTED_ENUMS.items():
            actual_labels = tuple(actual_enums.get(enum_name, ()))
            if actual_labels != expected_labels:
                diffs.append(
                    f"Enum {enum_name} mismatch: expected={expected_labels}, actual={actual_labels}"
                )

        # 2. Tables & columns
        cur.execute(
            """
            SELECT table_name, column_name, data_type, udt_name,
                   character_maximum_length, numeric_precision, numeric_scale,
                   datetime_precision, is_nullable, column_default
            FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = ANY(%s)
            ORDER BY table_name, ordinal_position
            """,
            (TABLES,),
        )
        cols_desc = [col[0] for col in cur.description]
        actual_columns: dict[tuple[str, str], dict[str, Any]] = {}
        for raw_row in cur.fetchall():
            row = dict(zip(cols_desc, raw_row))
            actual_columns[(row["table_name"], row["column_name"])] = row

        for key in sorted(set(EXPECTED_COLUMNS) | set(actual_columns)):
            exp = EXPECTED_COLUMNS.get(key)
            act = actual_columns.get(key)
            if exp is None:
                diffs.append(f"Unexpected column {key[0]}.{key[1]} present in database.")
            elif act is None:
                diffs.append(f"Missing expected column {key[0]}.{key[1]}.")
            else:
                act_sig = (
                    _normalise_type(act),
                    act["is_nullable"],
                    _normalise_default(act["column_default"]),
                )
                if act_sig != exp:
                    diffs.append(
                        f"Column {key[0]}.{key[1]} mismatch: expected={exp}, actual={act_sig}"
                    )

        # 3. Indexes
        cur.execute(
            """
            SELECT t.relname AS table_name,
                   i.relname AS index_name,
                   ix.indisunique AS is_unique,
                   am.amname AS method,
                   (
                       SELECT array_agg(a.attname ORDER BY k.ord)
                       FROM unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
                       JOIN pg_attribute a
                         ON a.attrelid = t.oid AND a.attnum = k.attnum
                       WHERE k.attnum > 0
                   ) AS columns
            FROM pg_index ix
            JOIN pg_class i ON i.oid = ix.indexrelid
            JOIN pg_class t ON t.oid = ix.indrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            JOIN pg_am am ON am.oid = i.relam
            WHERE n.nspname = 'public' AND t.relname = ANY(%s)
            ORDER BY t.relname, i.relname
            """,
            (TABLES,),
        )
        actual_indexes: dict[tuple[str, str], tuple[bool, str, tuple[str, ...]]] = {}
        for table_name, index_name, is_unique, method, cols in cur.fetchall():
            actual_indexes[(table_name, index_name)] = (
                bool(is_unique),
                str(method),
                tuple(cols or ()),
            )

        for key in sorted(set(EXPECTED_INDEXES) | set(actual_indexes)):
            exp = EXPECTED_INDEXES.get(key)
            act = actual_indexes.get(key)
            if exp is None:
                diffs.append(f"Unexpected index {key[1]} on {key[0]}.")
            elif act is None:
                diffs.append(f"Missing expected index {key[1]} on {key[0]}.")
            elif act != exp:
                diffs.append(f"Index {key[0]}.{key[1]} mismatch: expected={exp}, actual={act}")

        # 4. Primary keys & Foreign keys
        cur.execute(
            """
            SELECT t.relname AS table_name,
                   c.conname AS constraint_name,
                   c.contype,
                   c.confdeltype,
                   c.confupdtype,
                   (
                       SELECT array_agg(a.attname ORDER BY k.ord)
                       FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                       JOIN pg_attribute a
                         ON a.attrelid = c.conrelid AND a.attnum = k.attnum
                   ) AS local_columns,
                   CASE WHEN c.contype = 'f'
                        THEN c.confrelid::regclass::text
                   END AS referenced_table,
                   CASE WHEN c.contype = 'f' THEN (
                       SELECT array_agg(a.attname ORDER BY k.ord)
                       FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
                       JOIN pg_attribute a
                         ON a.attrelid = c.confrelid AND a.attnum = k.attnum
                   ) END AS referenced_columns
            FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = ANY(%s)
            """,
            (TABLES,),
        )
        actual_pks: dict[tuple[str, str], tuple[str, ...]] = {}
        actual_fks: dict[tuple[str, str], tuple[tuple[str, ...], str, tuple[str, ...], str, str]] = {}
        for table_name, cname, contype, deltype, updtype, lcols, rtable, rcols in cur.fetchall():
            if contype == "p":
                actual_pks[(table_name, cname)] = tuple(lcols or ())
            elif contype == "f":
                clean_ref = str(rtable or "").replace('"', "").replace("public.", "")
                actual_fks[(table_name, cname)] = (
                    tuple(lcols or ()),
                    clean_ref,
                    tuple(rcols or ()),
                    str(deltype),
                    str(updtype),
                )

        for key in sorted(set(EXPECTED_PKS) | set(actual_pks)):
            if actual_pks.get(key) != EXPECTED_PKS.get(key):
                diffs.append(
                    f"Primary key {key[0]}.{key[1]} mismatch: expected={EXPECTED_PKS.get(key)}, actual={actual_pks.get(key)}"
                )

        for key in sorted(set(EXPECTED_FKS) | set(actual_fks)):
            if actual_fks.get(key) != EXPECTED_FKS.get(key):
                diffs.append(
                    f"Foreign key {key[0]}.{key[1]} mismatch: expected={EXPECTED_FKS.get(key)}, actual={actual_fks.get(key)}"
                )

    return diffs


def run_prisma_cutover(
    *,
    db_alias: str = "default",
    dry_run: bool = True,
    backup_verified: bool = False,
    confirm_fake_migrations: bool = False,
    confirm_database: str | None = None,
) -> CutoverReport:
    """Validate an existing Prisma PostgreSQL schema and safely sync Django migrations."""
    target_info = get_target_db_info(db_alias=db_alias)

    # 1. Always verify full PostgreSQL schema before any migration check or write.
    schema_diffs = inspect_postgres_schema(db_alias=db_alias)
    if schema_diffs:
        raise CutoverValidationError(
            "Schema verification failed; refusing cutover:\n- "
            + "\n- ".join(schema_diffs)
        )

    conn = connections[db_alias]
    executor = MigrationExecutor(conn)
    applied_map = executor.recorder.applied_migrations()
    existing_domain = sorted(
        (app, name)
        for (app, name) in applied_map
        if app in MS2_DOMAIN_APPS
    )
    targets = executor.loader.graph.leaf_nodes()
    plan = executor.migration_plan(targets)
    unapplied = [(mig.app_label, mig.name) for mig, backward in plan if not backward]

    expected_domain_set = {
        ("common", "0001_create_enums"),
        ("common", "0002_prisma_indexes"),
        ("shops", "0001_initial"),
        ("catalogue", "0001_initial"),
        ("catalogue", "0002_prisma_foreign_keys"),
        ("inventory", "0001_initial"),
        ("inventory", "0002_prisma_foreign_keys"),
    }

    if existing_domain and set(existing_domain) != expected_domain_set:
        raise CutoverValidationError(
            f"Unexpected partial Django migration history already present for MS2 apps: {existing_domain}"
        )

    if dry_run:
        already_synced = set(existing_domain) == expected_domain_set and not unapplied
        return CutoverReport(
            schema_diffs=[],
            existing_domain_migrations=existing_domain,
            unapplied_migrations=[] if already_synced else unapplied,
            target_info=target_info,
            applied=False,
            already_synced=already_synced,
        )

    # Explicit confirmation gates required for ALL --apply runs.
    if not backup_verified:
        raise CutoverValidationError(
            "Refusing cutover without --backup-verified confirmation of a PostgreSQL backup."
        )
    if not confirm_fake_migrations:
        raise CutoverValidationError(
            "Refusing cutover without explicit --confirm-fake-migrations confirmation."
        )
    actual_db_name = target_info["name"]
    if not confirm_database:
        raise CutoverValidationError(
            "Refusing cutover without --confirm-database <exact_database_name>."
        )
    if confirm_database != actual_db_name:
        raise CutoverValidationError(
            f"Target database confirmation mismatch: expected {actual_db_name!r}, got {confirm_database!r}."
        )

    if set(existing_domain) == expected_domain_set and not unapplied:
        return CutoverReport(
            schema_diffs=[],
            existing_domain_migrations=existing_domain,
            unapplied_migrations=[],
            target_info=target_info,
            applied=False,
            already_synced=True,
        )

    # Apply Django bookkeeping apps (contenttypes, auth) first so dependencies are satisfied.
    call_command("migrate", "contenttypes", database=db_alias, interactive=False, verbosity=0)
    call_command("migrate", "auth", database=db_alias, interactive=False, verbosity=0)

    # Fake-record strictly validated MS2 domain migrations without altering tables/rows.
    for app_label, target_name in MS2_FAKE_TARGETS:
        call_command(
            "migrate",
            app_label,
            target_name,
            database=db_alias,
            fake=True,
            interactive=False,
            verbosity=0,
        )

    # Re-verify zero pending migrations and intact schema post-cutover.
    post_executor = MigrationExecutor(connections[db_alias])
    remaining_plan = post_executor.migration_plan(post_executor.loader.graph.leaf_nodes())
    remaining = [(m.app_label, m.name) for m, backward in remaining_plan if not backward]
    if remaining:
        raise CutoverValidationError(f"Unapplied migrations remained after cutover: {remaining}")

    post_diffs = inspect_postgres_schema(db_alias=db_alias)
    if post_diffs:
        raise CutoverValidationError(f"Post-cutover schema verification failed: {post_diffs}")

    return CutoverReport(
        schema_diffs=[],
        existing_domain_migrations=sorted(expected_domain_set),
        unapplied_migrations=[],
        target_info=target_info,
        applied=True,
        already_synced=False,
    )
