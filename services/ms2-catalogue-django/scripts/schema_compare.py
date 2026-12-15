r"""
Reproducible schema comparison: original Prisma schema vs Django-created schema.

Both are real PostgreSQL databases:

  * reference : the exact SQL produced by
                prisma/migrations/20261120000000_init_ms2_catalogue/migration.sql
  * django    : the schema created by the Django migrations

Usage (PowerShell, from services/ms2-catalogue-django):

    .\.venv\Scripts\python.exe scripts\schema_compare.py

Only the five MS2 domain tables are compared; Django's own bookkeeping tables
(django_migrations, auth_*, django_content_type) are intentionally excluded.

The comparison is definition-based, not count-based. It checks:

  * every column type, nullability and default;
  * every index definition (columns, uniqueness, method, predicate);
  * primary-key columns;
  * foreign-key local columns, referenced table/columns, ON DELETE and
    ON UPDATE actions;
  * unique constraints and unique indexes.
"""

from __future__ import annotations

import os
import re
import sys

import psycopg
from psycopg.rows import dict_row

REFERENCE_URL = os.environ.get(
    "REFERENCE_DATABASE_URL",
    "postgresql://postgres@127.0.0.1:5433/ms2_prisma_reference",
)
DJANGO_URL = os.environ.get(
    "DJANGO_DATABASE_URL",
    "postgresql://postgres@127.0.0.1:5433/ms2_catalogue_django",
)

TABLES = ["categories", "shop_snapshots", "offers", "offer_photos", "stock_movements"]
ENUM_TABLES = {
    ("shop_snapshots", "status"): "ShopStatus",
    ("offers", "product_type"): "ProductType",
    ("offers", "status"): "OfferStatus",
    ("offers", "previous_status"): "OfferStatus",
    ("stock_movements", "movement_type"): "MovementType",
}
FK_ACTIONS = {
    "a": "NO ACTION",
    "r": "RESTRICT",
    "c": "CASCADE",
    "n": "SET NULL",
    "d": "SET DEFAULT",
}

COLUMNS_SQL = """
SELECT table_name, column_name, data_type, udt_name,
       character_maximum_length, numeric_precision, numeric_scale,
       datetime_precision, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = ANY(%s)
ORDER BY table_name, ordinal_position
"""

INDEXES_SQL = """
SELECT t.relname AS table_name,
       i.relname AS index_name,
       ix.indisunique AS is_unique,
       ix.indisprimary AS is_primary,
       am.amname AS method,
       pg_get_indexdef(ix.indexrelid) AS definition,
       pg_get_expr(ix.indpred, ix.indrelid) AS predicate,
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
"""

CONSTRAINTS_SQL = """
SELECT c.conrelid::regclass::text AS table_name,
       c.conname AS constraint_name,
       c.contype,
       c.confdeltype,
       c.confupdtype,
       pg_get_constraintdef(c.oid) AS definition,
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
ORDER BY table_name, c.conname
"""


def normalise_type(row: dict) -> str:
    table, column = row["table_name"], row["column_name"]
    if row["data_type"] == "USER-DEFINED":
        return f'enum "{ENUM_TABLES.get((table, column), row["udt_name"])}"'
    if row["data_type"] == "character varying":
        return f"varchar({row['character_maximum_length']})"
    if row["data_type"] == "numeric":
        return f"numeric({row['numeric_precision']},{row['numeric_scale']})"
    if row["data_type"] == "timestamp with time zone":
        return f"timestamptz({row['datetime_precision']})"
    if row["data_type"] == "timestamp without time zone":
        return f"timestamp({row['datetime_precision']})"
    return row["data_type"]


def normalise_default(raw: str | None) -> str:
    if not raw:
        return "—"
    value = re.sub(r'::(?:"[^"]+"|[a-zA-Z_ ]+)(\(\d+(,\d+)?\))?', "", raw)
    value = value.strip()
    if value.startswith("(") and value.endswith(")"):
        value = value[1:-1]
    # 0.0 and 0 are the same default for a double precision column.
    if re.fullmatch(r"-?\d+\.0", value):
        value = value[:-2]
    return value


def normalise_sql(text: str | None) -> str:
    if not text:
        return ""
    return re.sub(r"\s+", " ", text).strip()


def columns_text(columns) -> str:
    return ", ".join(columns) if columns else "—"


def fk_action(code: str | None) -> str:
    return FK_ACTIONS.get(code or "", "—")


def fetch(url: str) -> dict:
    with psycopg.connect(url, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(COLUMNS_SQL, (TABLES,))
            columns = cur.fetchall()
            cur.execute(INDEXES_SQL, (TABLES,))
            indexes = cur.fetchall()
            cur.execute(CONSTRAINTS_SQL, (TABLES,))
            constraints = cur.fetchall()
    return {"columns": columns, "indexes": indexes, "constraints": constraints}


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    reference = fetch(REFERENCE_URL)
    django = fetch(DJANGO_URL)

    out: list[str] = ["# Schema comparison — Prisma reference vs Django\n"]

    # ---------------------------------------------------------------- columns
    ref_cols = {(r["table_name"], r["column_name"]): r for r in reference["columns"]}
    dj_cols = {(r["table_name"], r["column_name"]): r for r in django["columns"]}

    out.append("## Columns\n")
    out.append("| Table | Column | Reference | Django | Match |")
    out.append("|---|---|---|---|---|")

    column_differences = 0
    for key in sorted(set(ref_cols) | set(dj_cols)):
        table, column = key
        ref, dj = ref_cols.get(key), dj_cols.get(key)
        if ref and dj:
            ref_txt = (
                f"{normalise_type(ref)}, null={ref['is_nullable']}, "
                f"default={normalise_default(ref['column_default'])}"
            )
            dj_txt = (
                f"{normalise_type(dj)}, null={dj['is_nullable']}, "
                f"default={normalise_default(dj['column_default'])}"
            )
            same = (
                normalise_type(ref) == normalise_type(dj)
                and ref["is_nullable"] == dj["is_nullable"]
                and normalise_default(ref["column_default"])
                == normalise_default(dj["column_default"])
            )
        elif ref:
            ref_txt, dj_txt, same = normalise_type(ref), "— missing —", False
        else:
            ref_txt, dj_txt, same = "— missing —", normalise_type(dj), False
        if not same:
            column_differences += 1
        out.append(
            f"| {table} | {column} | {ref_txt} | {dj_txt} | "
            f"{'same' if same else 'DIFF'} |"
        )

    # ---------------------------------------------------------------- indexes
    ref_idx = {(r["table_name"], r["index_name"]): r for r in reference["indexes"]}
    dj_idx = {(r["table_name"], r["index_name"]): r for r in django["indexes"]}

    out.append("\n## Index definitions\n")
    out.append(
        "| Table | Index | Unique | Method | Columns | Reference definition "
        "| Django definition | Match |"
    )
    out.append("|---|---|---|---|---|---|---|---|")

    index_differences = 0
    for key in sorted(set(ref_idx) | set(dj_idx)):
        ref, dj = ref_idx.get(key), dj_idx.get(key)
        table, name = key
        if ref and dj:
            ref_def = normalise_sql(ref["definition"])
            dj_def = normalise_sql(dj["definition"])
            same = (
                ref_def == dj_def
                and ref["is_unique"] == dj["is_unique"]
                and ref["method"] == dj["method"]
                and ref["columns"] == dj["columns"]
            )
            out.append(
                f"| {table} | {name} | {ref['is_unique']} | {ref['method']} | "
                f"{columns_text(ref['columns'])} | `{ref_def}` | `{dj_def}` | "
                f"{'same' if same else 'DIFF'} |"
            )
        elif ref:
            out.append(
                f"| {table} | {name} | {ref['is_unique']} | {ref['method']} | "
                f"{columns_text(ref['columns'])} | `{normalise_sql(ref['definition'])}` "
                f"| — missing — | DIFF |"
            )
            same = False
        else:
            out.append(
                f"| {table} | {name} | {dj['is_unique']} | {dj['method']} | "
                f"{columns_text(dj['columns'])} | — missing — "
                f"| `{normalise_sql(dj['definition'])}` | DIFF |"
            )
            same = False
        if not same:
            index_differences += 1

    out.append(f"\n- Present in both: **{len(set(ref_idx) & set(dj_idx))}**")
    out.append(
        f"- Reference only: **{len(set(ref_idx) - set(dj_idx))}** "
        f"→ {sorted(n for _, n in set(ref_idx) - set(dj_idx))}"
    )
    out.append(
        f"- Django only: **{len(set(dj_idx) - set(ref_idx))}** "
        f"→ {sorted(n for _, n in set(dj_idx) - set(ref_idx))}"
    )

    # ------------------------------------------------------------ constraints
    ref_con = {
        (r["table_name"], r["constraint_name"]): r for r in reference["constraints"]
    }
    dj_con = {
        (r["table_name"], r["constraint_name"]): r for r in django["constraints"]
    }
    all_con_keys = sorted(set(ref_con) | set(dj_con))

    out.append("\n## Primary keys\n")
    out.append("| Table | Constraint | Columns | Match |")
    out.append("|---|---|---|---|")
    pk_differences = 0
    for key in all_con_keys:
        ref, dj = ref_con.get(key), dj_con.get(key)
        if not (
            (ref and ref["contype"] == "p")
            or (dj and dj["contype"] == "p")
        ):
            continue
        table, name = key
        ref_pk = ref and ref["contype"] == "p"
        dj_pk = dj and dj["contype"] == "p"
        cols = columns_text((ref or dj)["local_columns"])
        same = bool(
            ref_pk
            and dj_pk
            and ref["local_columns"] == dj["local_columns"]
            and normalise_sql(ref["definition"]) == normalise_sql(dj["definition"])
        )
        if not same:
            pk_differences += 1
        out.append(
            f"| {table} | {name} | {cols} | {'same' if same else 'DIFF'} |"
        )

    out.append("\n## Foreign keys\n")
    out.append(
        "| Constraint | Local columns | References | ON DELETE | ON UPDATE | Match |"
    )
    out.append("|---|---|---|---|---|---|")
    fk_differences = 0
    for key in all_con_keys:
        ref, dj = ref_con.get(key), dj_con.get(key)
        if not (
            (ref and ref["contype"] == "f")
            or (dj and dj["contype"] == "f")
        ):
            continue
        table, name = key
        ref_fk = ref and ref["contype"] == "f"
        dj_fk = dj and dj["contype"] == "f"
        local = columns_text((ref or dj)["local_columns"])
        ref_target = (
            f"{ref['referenced_table']}({columns_text(ref['referenced_columns'])})"
            if ref_fk else "—"
        )
        dj_target = (
            f"{dj['referenced_table']}({columns_text(dj['referenced_columns'])})"
            if dj_fk else "—"
        )
        on_delete = fk_action((ref or dj)["confdeltype"])
        on_update = fk_action((ref or dj)["confupdtype"])
        same = bool(
            ref_fk
            and dj_fk
            and ref["local_columns"] == dj["local_columns"]
            and ref["referenced_table"] == dj["referenced_table"]
            and ref["referenced_columns"] == dj["referenced_columns"]
            and ref["confdeltype"] == dj["confdeltype"]
            and ref["confupdtype"] == dj["confupdtype"]
            and normalise_sql(ref["definition"]) == normalise_sql(dj["definition"])
        )
        if not same:
            fk_differences += 1
        out.append(
            f"| {name} | {local} | {ref_target} / {dj_target} | {on_delete} | "
            f"{on_update} | {'same' if same else 'DIFF'} |"
        )

    out.append("\n## Unique constraints\n")
    unique_constraints = {}
    for key, row in ref_con.items():
        if row["contype"] == "u":
            unique_constraints.setdefault(key, [row, "Reference only"])
    for key, row in dj_con.items():
        if row["contype"] == "u":
            if key in unique_constraints:
                unique_constraints[key][1] = "both"
            else:
                unique_constraints.setdefault(key, [row, "Django only"])
    if not unique_constraints:
        out.append("None in either database (Prisma's `@unique` produced unique indexes).")
    else:
        out.append("| Table | Constraint | Columns | Source |")
        out.append("|---|---|---|---|")
        for (table, name), (row, source) in sorted(unique_constraints.items()):
            out.append(
                f"| {table} | {name} | {columns_text(row['local_columns'])} | {source} |"
            )

    out.append("\n## Unique indexes\n")
    out.append("| Table | Index | Columns | Match |")
    out.append("|---|---|---|---|")
    unique_index_differences = 0
    for key in sorted(set(ref_idx) | set(dj_idx)):
        ref, dj = ref_idx.get(key), dj_idx.get(key)
        if not ((ref and ref["is_unique"]) or (dj and dj["is_unique"])):
            continue
        table, name = key
        row = ref or dj
        same = bool(
            ref
            and dj
            and ref["is_unique"] == dj["is_unique"]
            and ref["columns"] == dj["columns"]
            and normalise_sql(ref["definition"]) == normalise_sql(dj["definition"])
        )
        if not same:
            unique_index_differences += 1
        out.append(
            f"| {table} | {name} | {columns_text(row['columns'])} | "
            f"{'same' if same else 'DIFF'} |"
        )

    # ---------------------------------------------------------------- summary
    constraint_differences = pk_differences + fk_differences
    out.append("\n## Summary\n")
    out.append(f"- Column differences: **{column_differences}**")
    out.append(f"- Index definition differences: **{index_differences}**")
    out.append(
        "- Constraint definition differences (PK + FK): "
        f"**{constraint_differences}**"
    )
    out.append(
        f"- Unique index differences: **{unique_index_differences}**"
    )
    out.append(
        "\nResult: "
        + (
            "**SCHEMAS MATCH**"
            if not (
                column_differences
                or index_differences
                or constraint_differences
                or unique_index_differences
            )
            else "**DIFFERENCES FOUND**"
        )
    )

    print("\n".join(out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
