# FORSA — Django frontend (presentation layer)

This folder contains the Django version of the FORSA frontend. It renders HTML
templates with Bootstrap 5 and talks to the existing Node.js microservices
through their HTTP APIs. **No FORSA business data is stored locally**: the
SQLite file only holds Django's own framework tables (listed in section 2).
JWT access and refresh tokens are kept server-side in the session store, never
in the browser.

- Backend services: `../services/ms1-accounts` … `ms5-notifications` (unchanged)
- React frontend: `../frontend` (unchanged, kept as reference)
- Backend blockers report: [`docs/backend-blockers.md`](docs/backend-blockers.md)

---

## 1. Prerequisites

- Python 3.12 (already used for `venv/`)
- The virtual environment in `frontend-django/venv/` (already created)

No Node.js, npm or build step is required for this frontend.

---

## 2. First-time setup (PowerShell)

```powershell
cd frontend-django
.\venv\Scripts\Activate.ps1
python manage.py check
python manage.py migrate
```

`migrate` creates the local `db.sqlite3` file. It contains **only Django's own
framework tables** — `django_session` (session data, including the server-side
JWT tokens) plus the tables required by `django.contrib.auth`,
`django.contrib.contenttypes` and `django.contrib.sessions`: `auth_user`,
`auth_group`, `auth_permission`, `django_content_type`, `django_migrations`,
`auth_user_groups`, `auth_user_user_permissions` and
`auth_group_permissions`. No FORSA business data (offers, shops, reviews,
reservations) is stored there; that data lives in the microservice databases.

If PowerShell blocks the activation script:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\venv\Scripts\Activate.ps1
```

You can also skip activation and call the interpreter directly:
`.\venv\Scripts\python.exe manage.py <command>`.

---

## 3. Run the development server

```powershell
cd frontend-django
.\venv\Scripts\Activate.ps1
python manage.py runserver
```

Then open <http://127.0.0.1:8000/>.

Useful URLs (MS4 Step 1 foundation):

| URL | Purpose |
|---|---|
| `/` | MS4 Trust & Moderation entry page (`trust:home`) |
| `/trust/` | Trust & moderation overview placeholder (`trust:index`) |
| `/login/` | Login placeholder (MS1 auth for MS4 roles in Step 2) |
| `/health/` | JSON health check of the Django server itself (`core:health`) |

---

## 4. MS4-only active scope

This Django frontend is dedicated exclusively to **MS4 (Trust & Moderation —
`services/ms4-trust`)**:

- **Authentication provider**: **MS1 (`services/ms1-accounts`)** issues RS256
  JWT access/refresh tokens via `/api/auth/login`, `/api/auth/refresh`,
  `/api/auth/logout`, and `/api/users/me`. Tokens remain strictly server-side
  in Django sessions.
- **Trust & Moderation backend**: **MS4 (`services/ms4-trust`)** provides
  verified shop reviews, review eligibility (`B9` blocked for live pickups while
  MS3 is absent), anomaly reports with evidence, merchant & offer moderation,
  OCR date checks, user sanctions, and audit logs.
- **Preserved inactive apps**: Existing `catalogue/`, `reservations/`, and
  `notifications/` code (and `templates/catalogue/`) is temporarily preserved
  on disk as a backup, but is removed from `INSTALLED_APPS` and URL routing.
  No functionality outside MS4 is implemented in this Django frontend.

### Running foundation tests

```powershell
cd frontend-django
.\venv\Scripts\python.exe manage.py check --fail-level WARNING
.\venv\Scripts\python.exe manage.py test core trust accounts -v 2
```

---

## 5. Configuration (`.env`)

Copy `.env.example` to `.env` (already done locally). `.env` is gitignored.
In `forsa_web/settings.py`, `*_BASE_URL` and `MEDIA_BASE_URL` default to
`API_GATEWAY_URL` (`http://localhost` / `http://localhost/media`) when unset,
while `.env.example` sets direct local development ports:

| Variable | Development value | Meaning |
|---|---|---|
| `DJANGO_SECRET_KEY` | random local string | Django signing key (dev only) |
| `DJANGO_DEBUG` | `True` | verbose errors locally |
| `DJANGO_ALLOWED_HOSTS` | `localhost,127.0.0.1` | accepted host headers |
| `MS1_BASE_URL` | `http://localhost:3001` | accounts / auth / shops |
| `MS2_BASE_URL` | `http://localhost:3002` | catalogue / offers |
| `MS3_BASE_URL` | `http://localhost:3003` | reservations (absent) |
| `MS4_BASE_URL` | `http://localhost:3004` | reviews / reports / admin |
| `MS5_BASE_URL` | `http://localhost:3005` | notifications (absent) |
| `MEDIA_BASE_URL` | `http://localhost:3002/media` | offer photos |
| `API_TIMEOUT_SECONDS` | `10` | outbound HTTP timeout |

The Traefik gateway (`API_GATEWAY_URL`) remains available but direct service
URLs are the planned development configuration until MS1/MS4 routing is
verified.

---

## 6. Structure

```
frontend-django/
├─ forsa_web/          settings, root URLconf, WSGI
├─ core/               API client, decorators, context processor, health view, tests
├─ accounts/           minimal MS1 auth entrypoint for MS4 roles → Step 2
├─ trust/              MS4 Trust & Moderation app                → Steps 3–6
├─ catalogue/          preserved on disk as inactive backup (not in INSTALLED_APPS)
├─ reservations/       preserved on disk as inactive backup (not in INSTALLED_APPS)
├─ notifications/      preserved on disk as inactive backup (not in INSTALLED_APPS)
├─ templates/          base layout, partials, MS4 entry, 404/500
├─ static/css/         small design layer over Bootstrap 5
└─ docs/               backend blockers report
```

Every app is deliberately thin: templates render, `core/api_client.py` performs
the HTTP calls, and `core/decorators.py` enforces session/role rules.

---

## 7. MS4 implementation roadmap

| Step | Content | State |
|---|---|---|
| 1 | MS4-only foundation adaptation, cleanup without deletions, core tests | ✅ done |
| 2 | MS1 authentication for MS4 roles (`/login/`, `/admin/login/`, `/logout/`) | ⏳ next |
| 3 | MS4 service client, formatters, and forms (`trust/services.py`, `forms.py`) | ⏳ |
| 4 | Customer & merchant MS4 pages (reviews, eligibility, anomaly reports, activity) | ⏳ |
| 5 | Admin moderation console (dashboard, merchants, offers, OCR, reports, users, logs) | ⏳ |
| 6 | MS4 styling, security audit, documentation, and final verification | ⏳ |

Backend blockers affecting MS4 (`B9` review eligibility while MS3 is absent,
MS1 keypair persistence, Traefik/Consul routing): [`docs/backend-blockers.md`](docs/backend-blockers.md).

---

## 8. Rules respected so far

- Nothing outside `frontend-django/` was modified.
- The React frontend and every microservice are untouched.
- No fake/mock API data is presented as real: placeholders clearly state what
  is not implemented, and the home offer card is explicitly labelled demo
  content.
- No commit, push, merge, reset or deletion was performed.

---

## 9. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `ModuleNotFoundError: No module named 'trust'` | an app folder is missing; check `forsa_web/settings.py` matches the folders |
| `django.db.utils.OperationalError: no such table: django_session` | run `python manage.py migrate` |
| `No module named django` | activate the venv, or use `.\venv\Scripts\python.exe` |
| Port 8000 already in use | `python manage.py runserver 8001` |
| 404 page shown for a valid URL | app `urls.py` not included in `forsa_web/urls.py` |
