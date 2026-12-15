# FORSA — Django MS4 Trust & Moderation Frontend (`trust`)

Documentation for the Django presentation layer of **FORSA MS4 (Trust & Moderation)**.
For general Django bootstrap commands and workspace overview, see [`../README.md`](../README.md).
For cross-service blockers discovered in the backend repositories, see [`../docs/backend-blockers.md`](../docs/backend-blockers.md).

---

## 1. Architecture & Django Frontend Structure

Django acts strictly as a **server-rendered presentation tier** (Bootstrap 5 templates, server-side forms, and server-side HTTP session storage). All business data and persistence stay in the Node.js microservices' PostgreSQL databases.

### Active Django Apps (`forsa_web/settings.py`)

| App / Folder | Role |
|---|---|
| `forsa_web/` | Django settings, root URL routing (`core`, `accounts`, `trust`), WSGI entry point |
| `core/` | Centralized HTTP client (`core/api_client.py`), role/merchant decorators (`core/decorators.py`), safe redirect helper, context processor, `/health/` |
| `accounts/` | MS1 authentication entrypoint (`/login/`, `/admin/login/`, `/logout/`) |
| `trust/` | All MS4 Trust & Moderation customer, merchant, and admin features |
| `templates/`, `static/` | Base layout, shared navbar/footer/messages, FORSA Bootstrap layer (`static/css/forsa.css`) |

*(Legacy `catalogue/`, `reservations/`, and `notifications/` folders remain on disk as inactive backups and are not registered in `INSTALLED_APPS` or `forsa_web/urls.py`.)*

### Internal Structure of `trust/`

- `services.py` — Typed MS4 HTTP client wrappers, URL/ID/filename validation, report upload pre-checks, safe MS2 media URL resolution (`resolve_date_check_media_url`), MIME normalization, and `BinaryFileResponse` handling.
- `forms.py` — Server-side Django forms mirroring MS4 Zod schemas (`ShopLookupForm`, `ReviewCreateForm`, `ReportCreateForm`, `MerchantRejectForm`, `OfferModerateForm`, `DateCheckDecideForm`, `ReportResolveForm`, `ReviewDeleteForm`, `SuspendAccountForm`, `AuditLogFilterForm`).
- `formatters.py` — French label mappers for MS4 enums, `Africa/Algiers` date/time formatters (`YYYY-MM-DD` and ISO datetimes), rating (`4,5 / 5`), and OCR confidence (`%`) formatting.
- `views.py` — Customer, merchant, and admin views, binary document/evidence proxies, ID/filename guards, and error mapping.
- `urls.py` — URL routes under namespace `trust`.
- `templates/trust/` — Scoped templates (`_trust_styles.html`, `_admin_nav.html`, `_pagination.html`, `_api_error_card.html`, customer/merchant templates, and 9 admin console templates).
- `tests.py` — Unit and view tests mocking MS1–MS4 HTTP calls.

---

## 2. Implemented Functionality (Customer, Merchant, Admin)

### Public & Customer Features
- **Trust Hub & Shop Lookup (`/trust/`, `/trust/shops/`):** Entry hub and validated `shopId` lookup (`MS4` exposes reviews by `shopId`; no global shop-search endpoint exists).
- **Verified Shop Reviews (`/trust/shops/<shop_id>/reviews/`):** Public rating summary, total review count, paginated verified reviews, empty states, and API failure recovery.
- **Review & Report Eligibility + Submission (`/trust/shops/<shop_id>/eligibility/`):** Displays the real MS4 `GET /api/reviews/eligibility` response (`hasPickedUp`, `canReview`, `canReport`, `alreadyReported`, `eligibleReservationIds`). Submits verified reviews (`1–5` stars, optional comment) only when `canReview` is true, and anomaly reports (`7` MS4 reason codes, `10–2000` char description, optional `<= 5 MB` JPG/JPEG/PNG/WEBP photo) only when `canReport` is true.
- **Personal Trust Activity (`/trust/activity/`):** Displays the customer's own reviews (`GET /api/reviews/mine`) and anomaly reports (`GET /api/reports/mine`) with partial-failure resilience.

### Merchant Features
- **Received Reviews (`/merchant/reviews/`):** Restricted to `MERCHANT` users with `APPROVED` shop status. Ignores query-supplied `shopId` and relies on MS4 JWT ownership resolution (`GET /api/reviews/merchant/mine`) to show rating average, star breakdown bars (`0–100%` clamped), and customer reviews.

### Admin Moderation Console (`/admin/...`, `ADMIN` role required)
- **Dashboard (`/admin/dashboard/`):** KPI cards (pending/approved/suspended merchants, open reports, manual OCR checks, total reviews, auto-suspension threshold), shops with active open report counts, and recent audit logs.
- **Merchant Verification & Documents (`/admin/merchants/`, `/admin/merchants/<shop_id>/`):** Filter by status (`all`, `PENDING`, `APPROVED`, `SUSPENDED`, `REJECTED`), inspect legal dossiers, preview/download legal documents via secure Django binary proxy, approve pending non-suspended dossiers, reject with mandatory `>= 5` char reason, and suspend/reactivate `SHOP` targets.
- **Offer Moderation (`/admin/offers/`):** Displays MS4 `GET /api/admin/offers` records (which MS4 backs with `DateCheck` rows) and submits `APPROVE` or `REJECT` with optional reason via `POST /api/admin/offers/:id/moderate`. `HIDE`/`UNHIDE` actions are not exposed because neither MS4 nor MS2 supports general admin hide/unhide endpoints. `PENDING` OCR checks, expired dates, and already-decided rows (`APPROVED`, `REJECTED`, `AUTO_DECIDED`) cannot be approved in the UI.
- **OCR Date Verification (`/admin/date-checks/`):** Filter by OCR status (`manual`, `pending`, `approved`, `rejected`, `auto`, `all`), inspect typed vs. extracted dates, OCR confidence, raw OCR text, and MS2 evidence images (validated via `resolve_date_check_media_url`), and submit `APPROVE` or `REJECT` with optional note.
- **Anomaly Reports & Evidence (`/admin/reports/`):** Filter by `status` and validated `shopId`, view auto-suspension threshold progress bars, view/download protected evidence via Django proxy, and resolve (`RESOLVED` or `DISMISSED`) `OPEN` reports.
- **Review Moderation (`/admin/reviews/`):** Filter by `shopId` and delete abusive reviews with optional audit reason.
- **Account & Shop Sanctions (`/admin/users/`):** List synced merchants/customers and explicitly suspend or reactivate `ACCOUNT` vs. `SHOP` targets so lifting an `ACCOUNT` suspension stays isolated from shop status.
- **Audit Logs (`/admin/logs/`):** Paginated moderation log viewer with client/server validation for `page` (`1..1_000_000`), `limit` (`1..100`), `action`, `actorId`, `targetType`, `targetId`, `q`, `from`, and `to` (`from <= to`), formatted in `Africa/Algiers` time.

---

## 3. Routes, HTTP Methods & Permissions

| Route | Name | Methods | Access Rule |
|---|---|---|---|
| `/` | `trust:home` | `GET` | Public |
| `/health/` | `core:health` | `GET` | Public |
| `/login/` | `accounts:login` | `GET`, `POST` | Public (`CUSTOMER`, `MERCHANT`, `ADMIN`) |
| `/admin/login/` | `accounts:admin_login` | `GET`, `POST` | Public (`ADMIN` only; revokes non-admin refresh tokens) |
| `/logout/` | `accounts:logout` | `POST` | Revokes MS1 refresh token + flushes session |
| `/trust/` | `trust:index` | `GET` | Public hub (role-aware links) |
| `/trust/shops/` | `trust:shop_lookup` | `GET` | Public |
| `/trust/shops/<shop_id>/reviews/` | `trust:shop_reviews` | `GET` | Public |
| `/trust/shops/<shop_id>/eligibility/` | `trust:shop_eligibility` | `GET`, `POST` | `@role_required('CUSTOMER')` |
| `/trust/activity/` | `trust:my_activity` | `GET` | `@role_required('CUSTOMER')` |
| `/merchant/reviews/` | `trust:merchant_reviews` | `GET` | `@approved_merchant_required` (`MERCHANT` + `APPROVED`) |
| `/admin/dashboard/` | `trust:admin_dashboard` | `GET` | `@role_required('ADMIN')` |
| `/admin/merchants/` | `trust:admin_merchants` | `GET` | `@role_required('ADMIN')` |
| `/admin/merchants/<shop_id>/` | `trust:admin_merchant_detail` | `GET` | `@role_required('ADMIN')` |
| `/admin/merchants/<shop_id>/documents/<filename>/` | `trust:admin_merchant_document` | `GET` | `@role_required('ADMIN')` |
| `/admin/merchants/<shop_id>/approve/` | `trust:admin_merchant_approve` | `POST` | `@role_required('ADMIN')` + CSRF |
| `/admin/merchants/<shop_id>/reject/` | `trust:admin_merchant_reject` | `POST` | `@role_required('ADMIN')` + CSRF |
| `/admin/offers/` | `trust:admin_offers` | `GET` | `@role_required('ADMIN')` |
| `/admin/offers/<offer_id>/moderate/` | `trust:admin_offer_moderate` | `POST` | `@role_required('ADMIN')` + CSRF |
| `/admin/date-checks/` | `trust:admin_date_checks` | `GET` | `@role_required('ADMIN')` |
| `/admin/date-checks/<check_id>/decide/` | `trust:admin_date_check_decide` | `POST` | `@role_required('ADMIN')` + CSRF |
| `/admin/reports/` | `trust:admin_reports` | `GET` | `@role_required('ADMIN')` |
| `/admin/reports/evidence/<filename>/` | `trust:admin_report_evidence` | `GET` | `@role_required('ADMIN')` |
| `/admin/reports/<report_id>/resolve/` | `trust:admin_report_resolve` | `POST` | `@role_required('ADMIN')` + CSRF |
| `/admin/reviews/` | `trust:admin_reviews` | `GET` | `@role_required('ADMIN')` |
| `/admin/reviews/<review_id>/delete/` | `trust:admin_review_delete` | `POST` | `@role_required('ADMIN')` + CSRF |
| `/admin/users/` | `trust:admin_users` | `GET` | `@role_required('ADMIN')` |
| `/admin/accounts/<target_id>/suspend/` | `trust:admin_account_suspend` | `POST` | `@role_required('ADMIN')` + CSRF |
| `/admin/accounts/<target_id>/reactivate/` | `trust:admin_account_reactivate` | `POST` | `@role_required('ADMIN')` + CSRF |
| `/admin/logs/` | `trust:admin_logs` | `GET` | `@role_required('ADMIN')` |

---

## 4. MS1 Authentication Integration

- **Login (`POST /api/auth/login`):** Implemented in `accounts/services.py` (`login_with_ms1`). Validates non-empty tokens, allowed roles (`CUSTOMER`, `MERCHANT`, `ADMIN`), and account status (`ACTIVE` only; rejects `SUSPENDED` and `DELETED` with `403`). Rotates the Django session key (`request.session.cycle_key()`) and stores `accessToken`, `refreshToken`, and normalized user profile server-side in `django_session`.
- **Automatic Refresh (`POST /api/auth/refresh`):** On `401`, `core/api_client.py` calls `refresh_access_token` once and retries the outbound request. If refresh fails, Django clears session auth (`clear_session_auth`).
- **Merchant Approval Refresh (`GET /api/users/me`):** `approved_merchant_required` refreshes `/api/users/me` from MS1 when session `shopStatus` is not `APPROVED`.
- **Logout (`POST /api/auth/logout`):** `accounts/views.py` sends `{ "refreshToken": ... }` with `request=None` (no token refresh before logout) and always flushes the local Django session.
- **Expired-Session Redirects:** When MS4 returns `401`, `_redirect_if_session_expired` clears session auth and redirects to `/login/?next=...`. `POST`-only views pass a safe `GET` landing URL (`next_url`) rather than the `POST` endpoint path.

---

## 5. MS4 Backend API Integration & Service Layer

Every function in `trust/services.py` calls `MS4_BASE_URL` via `core.api_client`:

| Service Function | MS4 Endpoint | Notes |
|---|---|---|
| `fetch_shop_reviews` | `GET /api/reviews` | Public (`request=None`), `page`, `limit <= 50` |
| `check_review_eligibility` | `GET /api/reviews/eligibility` | Authenticated, `?shopId=` |
| `submit_review` | `POST /api/reviews` | `shopId`, `rating`, optional `comment`, `offerId`, `reservationId` |
| `fetch_my_reviews` | `GET /api/reviews/mine` | Authenticated customer |
| `submit_report` | `POST /api/reports` | JSON when no photo; `multipart/form-data` (`photo`) when photo present |
| `fetch_my_reports` | `GET /api/reports/mine` | Authenticated customer |
| `fetch_merchant_received_reviews` | `GET /api/reviews/merchant/mine` | Merchant view passes `shop_id=None` |
| `fetch_admin_dashboard` | `GET /api/admin/dashboard` | KPIs, open report counts, recent logs |
| `fetch_admin_logs` | `GET /api/admin/logs` | Paginated + filtered audit events |
| `fetch_admin_merchants` | `GET /api/admin/merchants` | `status` (`all`/`PENDING`/`APPROVED`/`SUSPENDED`/`REJECTED`) |
| `fetch_merchant_details` | `GET /api/admin/merchants/:id` | Dossier, rating, reports, sanctions, logs |
| `fetch_merchant_documents` | `GET /api/admin/merchants/:id/documents` | Proxied from MS1 with MS4 snapshot fallback |
| `fetch_merchant_document_binary` | `GET /api/admin/merchants/:id/documents/:filename` | Raw binary stream |
| `approve_merchant` | `POST /api/admin/merchants/:id/approve` | Pending non-suspended merchant |
| `reject_merchant` | `POST /api/admin/merchants/:id/reject` | Mandatory `reason` (`>= 5` chars) |
| `fetch_admin_offers` | `GET /api/admin/offers` | Returns `DateCheck` records |
| `moderate_offer` | `POST /api/admin/offers/:id/moderate` | `action` (`APPROVE`\|`REJECT`), optional `reason` |
| `fetch_date_checks` | `GET /api/admin/date-checks` | `status` (`manual`/`pending`/`approved`/`rejected`/`auto`/`all`) |
| `decide_date_check` | `POST /api/admin/date-checks/:id/decide` | `decision` (`APPROVE`\|`REJECT`), optional `note` |
| `fetch_admin_reports` | `GET /api/admin/reports` | `status`, optional `shopId`, pagination |
| `fetch_report_evidence_binary` | `GET /api/reports/evidence/:filename` | Protected admin binary stream |
| `resolve_report` | `POST /api/admin/reports/:id/resolve` | `status` (`RESOLVED`\|`DISMISSED`), optional `resolutionNote` |
| `fetch_admin_reviews` | `GET /api/admin/reviews` | Optional `shopId`, pagination |
| `delete_admin_review` | `DELETE /api/admin/reviews/:id` | Optional JSON `{ "reason": ... }` |
| `fetch_admin_users` | `GET /api/admin/users` | Synced merchants & customers |
| `suspend_account` | `POST /api/admin/accounts/:id/suspend` | `reason` (`>= 5`), optional `targetType` (`ACCOUNT`\|`SHOP`) |
| `reactivate_account` | `POST /api/admin/accounts/:id/reactivate` | Optional explicit `targetType` (`ACCOUNT`\|`SHOP`) |

---

## 6. MS2, MS3, MS5 Dependencies & Blockers

Detailed root-cause analysis is preserved in [`../docs/backend-blockers.md`](../docs/backend-blockers.md):

- **MS3 Reservations (absent -> Blocker `B9`):** `services/ms3-reservations/` is not implemented. Live pickup events (`reservation.picked_up`) are not emitted, so `GET /api/reviews/eligibility` only finds `PICKED_UP` eligibility for documented seed data (`s-1`) or manually seeded rows.
- **MS2 Catalogue (`B2`, `B3`, `B8`) & OCR Media:** `resolve_date_check_media_url` points to `FORSA_MEDIA_BASE_URL` / `MS2_BASE_URL` for OCR evidence images. Live MS2 image serving and offer sync (`offer.date_verified`) are not verified offline.
- **MS5 Notifications:** Not implemented; Django makes no MS5 API calls.
- **MS1 Keypair & Gateway Routing:** Without a persistent private key in `services/ms1-accounts/keys/`, MS1 generates a new RSA keypair on restart, invalidating tokens across restarts. Root Traefik config only declares MS2 routes, so `.env.example` configures direct local ports (`3001`–`3004`).

---

## 7. Environment Variables & Local Development Setup

Defined in `forsa_web/settings.py` and `.env.example`:

- `DJANGO_SECRET_KEY`, `DJANGO_DEBUG`, `DJANGO_ALLOWED_HOSTS`
- `API_GATEWAY_URL` (default `http://localhost`), `MS1_BASE_URL`, `MS2_BASE_URL`, `MS3_BASE_URL`, `MS4_BASE_URL`, `MS5_BASE_URL`
- `MEDIA_BASE_URL` (default `${API_GATEWAY_URL}/media`; `.env.example` sets `http://localhost:3002/media`)
- `API_TIMEOUT_SECONDS` (default `10`)

Local setup (PowerShell from `frontend-django/`):

```powershell
.\venv\Scripts\python.exe manage.py check --fail-level WARNING
.\venv\Scripts\python.exe manage.py migrate
.\venv\Scripts\python.exe manage.py runserver
```

*(SQLite `db.sqlite3` stores only Django framework and session tables; zero FORSA domain data is persisted in Django.)*

---

## 8. Security Measures & Out-of-Scope Deployment Requirements

### Implemented in `trust/`
- **Role & Ownership Enforcement:** `@role_required(...)`, `@approved_merchant_required`, and ignoring query-supplied `shopId` on `/merchant/reviews/`.
- **CSRF & Method Guards:** `{% csrf_token %}` on every `POST` form; `@require_GET` / `@require_POST` / `@require_http_methods(['GET', 'POST'])`; POST `401` redirects never point back to `POST`-only URLs.
- **Input & Upstream Validation:** Strict ID (`^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$`) and filename (`^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$`) checks before HTTP calls; upstream malformed IDs guarded in views/templates to prevent `NoReverseMatch`; breakdown percentages clamped to `0..100`; upstream errors stripped of control characters and bounded to 300 chars.
- **Binary Proxy & Media Protection:** Merchant documents allow `inline` only for `application/pdf`, `image/jpeg`, `image/png`, `image/webp`; report evidence allows `inline` only for `image/jpeg`, `image/png`, `image/webp`. All other MIME types force `Content-Type: application/octet-stream` and `Content-Disposition: attachment`. `X-Content-Type-Options: nosniff` is applied to binary responses and binary error responses. `resolve_date_check_media_url` restricts both relative and absolute URLs to trusted origins and `/media/<single-segment-filename>`.
- **Templates & Tokens:** JWTs stay server-side; autoescaping is enabled everywhere (no `|safe` or `mark_safe`); external `target="_blank"` links use `rel="noopener noreferrer"`.

### Out-of-Scope Deployment Requirements (outside `trust/`)
- **`forsa_web/settings.py`:** Production deployment must set `DJANGO_DEBUG=False`, a strong `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS`, `SESSION_COOKIE_SECURE=True`, `CSRF_COOKIE_SECURE=True`, and `SECURE_SSL_REDIRECT=True` behind HTTPS.
- **`core/decorators.py`:** `approved_merchant_required` refreshes MS1 `/api/users/me` only when session `shopStatus != 'APPROVED'` (MS4 still rejects suspended shops with `403` on the backend).
- **`services/ms1-accounts`:** MS1 merchant document uploads validate declared `file.mimetype` rather than magic bytes; Django protects admin browsers via the MIME allowlist and `attachment` fallback.

---

## 9. Testing Instructions & Verified Results

All tests mock outbound HTTP requests (`core.api_client`, `trust.views` services, or `requests`) so no live MS1–MS4 containers or Docker services are required.

```powershell
Set-Location frontend-django
.\venv\Scripts\python.exe manage.py check --fail-level WARNING
.\venv\Scripts\python.exe manage.py test core trust accounts -v 2
```

Latest verified test run:
- `manage.py check --fail-level WARNING`: **0 issues**
- `manage.py test core trust accounts -v 2`: **69 tests passed (`OK`)** — covering `core` (API client, refresh, decorators, routing, context processor), `accounts` (login, admin login, logout, validation), and `trust` (services, formatters, forms, customer/merchant/admin views, offer/OCR contract separation, UI/security hardening).

---

## 10. Known Limitations & Live Integration Requirements

- **Mocked Tests Only:** Passing the 69 Django unit tests confirms Django presentation, validation, and security behavior against mocked responses; **live integration with running MS1–MS4 containers has not been verified in this workspace**.
- **Requirements for Live Verification:**
  1. Running PostgreSQL + RabbitMQ + MS1 (`3001`), MS2 (`3002`), MS4 (`3004`) (and MS3 when implemented).
  2. Persistent RS256 public/private keypair configured across MS1 and MS4.
  3. Verified Traefik routing if switching from direct local ports to `API_GATEWAY_URL`.
  4. Documented MS4 seed or live MS3 `reservation.picked_up` events to test review/report eligibility end-to-end.
