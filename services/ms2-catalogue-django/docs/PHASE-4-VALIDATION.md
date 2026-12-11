# Phase 4 Validation, Interoperability & Cutover Runbook (`ms2-catalogue-django`)

## 1. MS1 Real-Format JWT Interoperability (`common/auth.py`)

Inspection of `origin/feature/ms1-accounts` (`session.service.ts` and `auth.controller.ts`) showed that MS1 issues asymmetric `RS256` tokens (`iss: forsa-ms1-accounts`) with:
- `roles`: array such as `["CUSTOMER", "MERCHANT"]`
- `mode`: `"merchant"` | `"customer"`
- `shopStatus`: `"APPROVED"` | `"PENDING"` | `"SUSPENDED"` | `"REJECTED"` | `null`
- `role`: `roles[0]` (often `"CUSTOMER"` even when `mode === "merchant"`)
- `shopId`, `sub`, `emailVerified`

`_resolve_effective_role()` and `validate_ms1_claims()` enforce:
- Grants effective `"MERCHANT"` permissions **only** when `mode == "merchant"` **and** `"MERCHANT"` is in `roles` (and non-empty `shopId`).
- Tokens with `mode == "customer"` resolve strictly to `"CUSTOMER"` even when `"MERCHANT"` appears in `roles` (`403 FORBIDDEN` on merchant endpoints).
- Multi-role tokens containing `"MERCHANT"` / `"ADMIN"` without explicit `mode`, or tokens with malformed/unrecognized `mode` values, are rejected with `401 "Invalid token"`. Legitimate single-role `"CUSTOMER"` tokens without `mode` remain accepted as `"CUSTOMER"`.
- Maps `shopStatus` to `merchant_status` internally so `"PENDING"` and `"SUSPENDED"` merchants receive `403 FORBIDDEN` on merchant write routes.
- Preserves strict `RS256`, issuer, signature, expiration (`exp`), and not-before (`nbf`) verification.

---

## 2. MS3 Internal Endpoint Mismatch & Unresolved Pickup-Window Status

### Observed Mismatch (Unresolved — Awaiting Team Agreement)
Inspecting `origin/feature/ms3-reservations`:
- `services/ms3-reservations/src/services/ms2.service.ts` calls `MS2Service.fetchOffer(offerId)` via `GET ${MS2_URL}/internal/offers/${offerId}` with header `X-Internal-Api-Key`.
- `services/ms3-reservations/src/services/reservation.service.ts` reads `offer.pickupStart` (**mandatory**, throwing `"MS2 does not provide pickupStart – integration blocker"` if absent) and `offer.pickupEnd ?? offer.expiresAt`.
- MS3 owns `reservations.pickupStart` / `reservations.pickupEnd` (`NOT NULL`), yet has no alternate source for `pickupStart`, and neither `docs/events.md`, `openapi.yaml`, Node MS2, nor Django MS2 defines `GET /internal/offers/{id}` or `pickup_start`.
- **Current boundary**: No `GET /internal/offers/{id}` endpoint or synthetic `pickupStart` has been added. Resolving this remains **blocked pending explicit team/user agreement** on whether MS2 should add a real `pickup_start` field + internal GET endpoint or MS3 should treat `pickupStart` as optional.

---

## 3. Category Seeding (`python manage.py seed_categories`)

`catalogue/management/commands/seed_categories.py` idempotently seeds the exact 8 canonical food categories from `services/ms2-catalogue/prisma/seed.ts` (`bakeries`, `fruits-vegetables`, `meals-catering`, `groceries`, `dairy`, `butchery`, `seafood`, `beverages`) via `get_or_create(slug=...)`, never duplicating rows or overwriting customized/merchant data.

---

## 4. Safe Prisma-to-Django Database Cutover & Restore Procedure

### Safety Guarantees (`common/cutover.py` & `prepare_prisma_cutover.py`)
- **Never executed automatically** at Django or Docker startup.
- **Defaults to read-only `--dry-run`** when neither `--dry-run` nor `--apply` is given; passing `--dry-run` and `--apply` together is refused cleanly (`CommandError`).
- **Displays target database metadata** (`alias`, `host`, `port`, `database`, `user`) before running; passwords/credentials are **never** printed.
- **Verifies full PostgreSQL schema first** (`inspect_postgres_schema()` validates all 4 enum types and ordered labels, 5 tables, 56 columns with nullability and defaults, 20 indexes, 5 primary keys, and 4 foreign keys with `ON DELETE`/`ON UPDATE`) before checking or modifying `django_migrations`. Any mismatch aborts immediately.
- **Triple confirmation required for `--apply`**:
  1. `--backup-verified`
  2. `--confirm-fake-migrations`
  3. `--confirm-database <exact_database_name>` (exact string match against `connections[alias].settings_dict["NAME"]`)
- **Important limitation of `--backup-verified`**: `--backup-verified` is an explicit operator confirmation flag only — it does **not** automatically verify filesystem backup existence, integrity, or `pg_restore` testability. Operators remain responsible for running and validating `pg_dump` / `pg_restore` beforehand.

### Command Examples
```bash
# 1. Create and validate an offline backup BEFORE touching anything
pg_dump "$DATABASE_URL" -Fc -f backup_pre_django_cutover.dump
pg_restore --list backup_pre_django_cutover.dump > /dev/null

# 2. Read-only dry-run verification (displays host/port/db/user and pending migrations)
python manage.py prepare_prisma_cutover --dry-run

# 3. Safe cutover apply (only after verifying target DB name and backup)
python manage.py prepare_prisma_cutover \
  --apply \
  --backup-verified \
  --confirm-fake-migrations \
  --confirm-database ms2_catalogue

# 4. Confirm zero pending migrations remain
python manage.py makemigrations --check --dry-run
```

### Restore Procedure
```bash
# Stop Django ms2-api first, restore verified dump, and resume Node ms2-catalogue if rolling back:
pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" backup_pre_django_cutover.dump
```

---

## 5. Outstanding Live Infrastructure Tests

Because `docker`, `consul`, `traefik`, and live `rabbitmq` / `MS1` / `MS3` / `MS4` / `MS5` processes are absent in this local Windows environment, the following still require validation on the team's `S0` + `S2` environment:
1. Docker image build & Compose stack startup (`ms2-api`, `ms2-consumers`, `ms2-expiration`, `ms2-db`).
2. Live RabbitMQ broker publishing, confirms, queue consumption, and `<queue>.dlq` routing.
3. Live Consul `/v1/agent/service/register`, `/health/ready` health polling, and `SIGTERM` deregistration.
4. Live Traefik gateway routing (`/api/offers`, `/api/categories`, `/api/merchant`, `/media`) and `/internal/*` external blocking.
5. Cross-server live end-to-end integration across MS1–MS5 and frontend (including resolving MS3's `GET /internal/offers/{id}` contract).
