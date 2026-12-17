"""
Django settings — FORSA MS2 "Catalogue & Search".

This service replaces the Node.js/Express implementation located in
``services/ms2-catalogue`` without changing its public behaviour.

Design rules followed here:
  * Every value that was configurable in the Node service is read from the
    environment (12-factor style) — nothing sensitive is hard-coded.
  * Timezone is ``Africa/Algiers`` and ``USE_TZ = True`` because expiry and
    "end of day" rules are defined in Algerian local time.
  * Responses are JSON only; URLs have no trailing slash, to keep the exact
    paths used by the existing frontend and by MS3.
"""

from __future__ import annotations

import os
import secrets
import sys
from pathlib import Path
from urllib.parse import unquote, urlparse

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

# ---------------------------------------------------------------------------
# Paths & .env
# ---------------------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent.parent

# Local development only. The file is git-ignored and never shipped.
load_dotenv(BASE_DIR / ".env")


# ---------------------------------------------------------------------------
# Small typed environment helpers
# ---------------------------------------------------------------------------
def env_bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


def env_list(name: str, default: str = "") -> list[str]:
    raw = os.environ.get(name, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


# ---------------------------------------------------------------------------
# Core security
# ---------------------------------------------------------------------------
DEBUG = env_bool("DEBUG", False)

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "").strip()
if not SECRET_KEY:
    if DEBUG or "test" in sys.argv:
        # Ephemeral key for local development / test runs only.
        # It is never written to disk and never committed.
        SECRET_KEY = secrets.token_urlsafe(50)
    else:
        raise ImproperlyConfigured(
            "DJANGO_SECRET_KEY must be set when DEBUG is false. "
            "Generate one with: py -c \"import secrets; print(secrets.token_urlsafe(50))\""
        )

ALLOWED_HOSTS = env_list(
    "ALLOWED_HOSTS",
    "*" if DEBUG else "localhost,127.0.0.1,[::1]",
)

# Traefik terminates TLS and forwards the original scheme.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
USE_X_FORWARDED_HOST = env_bool("USE_X_FORWARDED_HOST", True)

# Shared secret for internal service-to-service calls (MS3 -> MS2).
INTERNAL_API_KEY = os.environ.get("INTERNAL_API_KEY", "").strip()
if not INTERNAL_API_KEY:
    if "test" in sys.argv:
        # Ephemeral test-only secret; never enabled outside the test runner.
        INTERNAL_API_KEY = "forsa-internal-secret-token-2026"
    elif not DEBUG:
        raise ImproperlyConfigured(
            "INTERNAL_API_KEY must be set when DEBUG is false (min 32 characters)."
        )
elif not DEBUG and "test" not in sys.argv and len(INTERNAL_API_KEY) < 32:
    raise ImproperlyConfigured(
        "INTERNAL_API_KEY must be at least 32 characters long when DEBUG is false."
    )


# ---------------------------------------------------------------------------
# Applications
# ---------------------------------------------------------------------------
INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",          # Groups & Permissions (WAMS course, p.120)
    "corsheaders",
    "rest_framework",
    "common",
    "catalogue",
    "shops",
    "inventory",
    "messaging",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "common.security.SecurityHeadersMiddleware",
    "common.security.OriginGuardMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "config.urls"

# This is a JSON API: no HTML templates are rendered by the service.
TEMPLATES: list[dict] = []

WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"


# ---------------------------------------------------------------------------
# Database (course p.74: DATABASES / ENGINE / NAME / USER / ...)
# ---------------------------------------------------------------------------
def build_databases() -> dict:
    """Build DATABASES from DATABASE_URL.

    - ``postgresql://user:pass@host:port/db`` -> PostgreSQL (target setup).
    - ``sqlite:///relative/path`` or no DATABASE_URL -> SQLite file.

    SQLite is kept as a *local fallback* because PostgreSQL is not installed
    on every developer machine; the course lists sqlite3 as a valid engine.
    Production always uses PostgreSQL via DATABASE_URL.
    """
    raw_url = os.environ.get("DATABASE_URL", "").strip()

    if not raw_url:
        if not DEBUG and "test" not in sys.argv:
            raise ImproperlyConfigured(
                "DATABASE_URL must be set when DEBUG is false (PostgreSQL required in production)."
            )
        return {
            "default": {
                "ENGINE": "django.db.backends.sqlite3",
                "NAME": BASE_DIR / "db.sqlite3",
            }
        }

    parsed = urlparse(raw_url)

    if parsed.scheme in {"postgres", "postgresql"}:
        from urllib.parse import parse_qs

        query = parse_qs(parsed.query or "")
        hostname = parsed.hostname or "localhost"
        port = parsed.port or 5432
        is_supabase_pooler = "pooler.supabase.com" in hostname.lower()
        # Supabase Session mode (5432) caps free-tier pool_size at 15 clients
        # (EMAXCONNSESSION). Use Transaction mode (6543) with prepare_threshold=None
        # and server-side cursors disabled so Django/Gunicorn never exhausts the pool.
        if is_supabase_pooler and port == 5432:
            port = 6543
        is_tx_pooler = is_supabase_pooler and port == 6543

        options: dict[str, object] = {"connect_timeout": 5}
        sslmode = (query.get("sslmode") or [None])[0]
        if sslmode:
            options["sslmode"] = sslmode
        elif "supabase.com" in hostname.lower():
            options["sslmode"] = "require"
        if is_tx_pooler:
            options["prepare_threshold"] = None

        cfg: dict[str, object] = {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": (parsed.path or "/ms2_catalogue").lstrip("/"),
            "USER": unquote(parsed.username or ""),
            "PASSWORD": unquote(parsed.password or ""),
            "HOST": hostname,
            "PORT": str(port),
            "OPTIONS": options,
            "CONN_MAX_AGE": 0 if is_tx_pooler else env_int("DB_CONN_MAX_AGE", 60),
        }
        if is_tx_pooler:
            cfg["DISABLE_SERVER_SIDE_CURSORS"] = True
        return {"default": cfg}

    if parsed.scheme == "sqlite":
        path = raw_url.replace("sqlite:///", "", 1) or str(BASE_DIR / "db.sqlite3")
        return {
            "default": {
                "ENGINE": "django.db.backends.sqlite3",
                "NAME": path,
            }
        }

    raise ImproperlyConfigured(
        f"Unsupported DATABASE_URL scheme '{parsed.scheme}'. "
        "Use postgresql://... or sqlite:///..."
    )


DATABASES = build_databases()

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"


# ---------------------------------------------------------------------------
# Password validation (kept for the Django auth app; JWT auth is MS1's job)
# ---------------------------------------------------------------------------
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]


# ---------------------------------------------------------------------------
# Internationalisation & time
# ---------------------------------------------------------------------------
LANGUAGE_CODE = "en-us"
TIME_ZONE = "Africa/Algiers"   # all offer deadlines are interpreted in Algiers time
USE_I18N = True
USE_TZ = True                  # store UTC in DB, expose aware datetimes


# ---------------------------------------------------------------------------
# Static & media (media parity with the Node service)
# ---------------------------------------------------------------------------
STATIC_URL = "static/"
MEDIA_URL = "/media/"
MEDIA_ROOT = Path(os.environ.get("UPLOAD_DIR", BASE_DIR / "uploads"))
MAX_FILE_SIZE_MB = env_int("MAX_FILE_SIZE_MB", 5)
MEDIA_BASE_URL = os.environ.get("MEDIA_BASE_URL", "/media")

# Express accepted JSON bodies up to 10 MB (`express.json({limit: "10mb"})`).
DATA_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024


# ---------------------------------------------------------------------------
# URLs behaviour — parity with Express
# ---------------------------------------------------------------------------
# Express matches "/health" and does not redirect "/health/" -> "/health".
# Keeping APPEND_SLASH off avoids 301 responses the frontend does not expect.
APPEND_SLASH = False


# ---------------------------------------------------------------------------
# Django REST Framework
# ---------------------------------------------------------------------------
REST_FRAMEWORK = {
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": [
        "rest_framework.parsers.JSONParser",
        "rest_framework.parsers.FormParser",
        "rest_framework.parsers.MultiPartParser",  # photo uploads (Phase 3.3)
    ],
    # RS256 JWT verification via MS1 public key (public endpoints disable it per view).
    "DEFAULT_AUTHENTICATION_CLASSES": ["common.auth.MS1JWTAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"],
    # Every DRF error is re-shaped into {error: {code, message, details?}}
    "EXCEPTION_HANDLER": "common.errors.api_exception_handler",
    # Pagination is opt-in per view: /api/categories is NOT paginated while
    # /api/offers IS, exactly like the Node implementation.
    # The page size (20, max 100) lives in common.pagination.
    "DEFAULT_PAGINATION_CLASS": None,
    "TEST_REQUEST_DEFAULT_FORMAT": "json",
}


# ---------------------------------------------------------------------------
# CORS — parity with the Node `cors` configuration
# ---------------------------------------------------------------------------
CORS_ORIGIN = os.environ.get("CORS_ORIGIN", "").strip()
if CORS_ORIGIN == "*":
    CORS_ALLOW_ALL_ORIGINS = True
elif CORS_ORIGIN:
    CORS_ALLOWED_ORIGINS = env_list("CORS_ORIGIN")
elif DEBUG:
    CORS_ALLOWED_ORIGINS = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]
else:
    CORS_ALLOWED_ORIGINS = []

CORS_ALLOW_CREDENTIALS = env_bool("CORS_ALLOW_CREDENTIALS", False)

CORS_ALLOW_METHODS = ["GET", "POST", "PATCH", "DELETE", "OPTIONS"]
CORS_ALLOW_HEADERS = [
    "accept",
    "authorization",
    "content-type",
    "origin",
    "user-agent",
    "x-csrftoken",
    "x-requested-with",
    "x-internal-api-key",
]


# ---------------------------------------------------------------------------
# RabbitMQ / Asynchronous Messaging (Phase 3.5)
# ---------------------------------------------------------------------------
# During unit/integration tests (`manage.py test`), leave RABBITMQ_URL blank
# unless a test explicitly overrides it via `@override_settings`.
RABBITMQ_URL = "" if "test" in sys.argv else os.environ.get("RABBITMQ_URL", "").strip()
if not RABBITMQ_URL and not DEBUG and "test" not in sys.argv:
    raise ImproperlyConfigured("RABBITMQ_URL must be set when DEBUG is false.")

RABBITMQ_EXCHANGE = os.environ.get("RABBITMQ_EXCHANGE", "forsa.events")
RABBITMQ_DLX = os.environ.get("RABBITMQ_DLX", "forsa.events.dlx")
RABBITMQ_PREFETCH = env_int("RABBITMQ_PREFETCH", 10)
RABBITMQ_MESSAGE_TTL_MS = env_int("RABBITMQ_MESSAGE_TTL_MS", 86400000)
RABBITMQ_PUBLISH_RETRIES = env_int("RABBITMQ_PUBLISH_RETRIES", 2)
RABBITMQ_RETRY_DELAY_SECONDS = float(os.environ.get("RABBITMQ_RETRY_DELAY_SECONDS", "0.2"))
RABBITMQ_RECONNECT_DELAY_SECONDS = float(os.environ.get("RABBITMQ_RECONNECT_DELAY_SECONDS", "5"))
RABBITMQ_CONNECT_TIMEOUT = env_int("RABBITMQ_CONNECT_TIMEOUT", 5)


# ---------------------------------------------------------------------------
# MS1 RS256 JWT Verification (Phase 3.6)
# ---------------------------------------------------------------------------
# MS2 strictly verifies asymmetric RS256 tokens signed by MS1; never issues tokens.
# Under `manage.py test`, leave URL/PEM blank unless overridden by a test case.
_raw_public_key = (
    ""
    if "test" in sys.argv
    else (
        os.environ.get("MS1_JWT_PUBLIC_KEY", "")
        or os.environ.get("JWT_PUBLIC_KEY", "")
    )
)
MS1_JWT_PUBLIC_KEY = _raw_public_key.replace("\\n", "\n").strip()
JWT_PUBLIC_KEY = MS1_JWT_PUBLIC_KEY  # legacy alias preserved from Node env.ts
_ON_RAILWAY = "test" not in sys.argv and bool(
    os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("RAILWAY_PROJECT_ID")
)
_DEFAULT_PROD_MS1_KEY_URLS = (
    "https://ms1-accounts-production-38008782.up.railway.app/api/auth/public-key,"
    "http://ms1-accounts.railway.internal:3001/api/auth/public-key"
    if _ON_RAILWAY
    else "http://ms1-accounts-1:3001/api/auth/public-key,"
    "http://ms1-accounts-2:3001/api/auth/public-key"
)
MS1_PUBLIC_KEY_URL = (
    ""
    if "test" in sys.argv
    else (
        os.environ.get("MS1_PUBLIC_KEY_URL")
        or (
            _DEFAULT_PROD_MS1_KEY_URLS
            if not DEBUG
            else "http://localhost:3001/api/auth/public-key"
        )
    ).strip()
)
if not MS1_JWT_PUBLIC_KEY and not MS1_PUBLIC_KEY_URL and not DEBUG and "test" not in sys.argv:
    raise ImproperlyConfigured(
        "Either MS1_JWT_PUBLIC_KEY or MS1_PUBLIC_KEY_URL must be configured when DEBUG is false."
    )

JWT_ALGORITHM = "RS256"
JWT_ISSUER = os.environ.get("JWT_ISSUER", "forsa-ms1-accounts").strip() or "forsa-ms1-accounts"
KEY_REFRESH_COOLDOWN_MS = env_int("KEY_REFRESH_COOLDOWN_MS", 60000)
KEY_REFRESH_COOLDOWN_SECONDS = KEY_REFRESH_COOLDOWN_MS / 1000.0
MS1_KEY_FETCH_TIMEOUT_SECONDS = float(
    os.environ.get("MS1_KEY_FETCH_TIMEOUT_SECONDS", "5")
)


# ---------------------------------------------------------------------------
# Consul Service Discovery & Network Identity (Phase 3.7)
# ---------------------------------------------------------------------------
PORT = env_int("PORT", 3002)
HOST = os.environ.get("HOST", "0.0.0.0").strip() or "0.0.0.0"
SERVICE_ADDRESS = os.environ.get("SERVICE_ADDRESS", "").strip()
CONSUL_HOST = (
    ""
    if "test" in sys.argv
    else os.environ.get("CONSUL_HOST", "localhost" if DEBUG else "").strip()
)
CONSUL_PORT = env_int("CONSUL_PORT", 8500)
CONSUL_ENABLED = env_bool("CONSUL_ENABLED", True)
CONSUL_STATE_FILE = os.environ.get("CONSUL_STATE_FILE", "").strip()

# ---------------------------------------------------------------------------
# MS4 Trust & Moderation (OCR <= 5s) + In-process RabbitMQ consumers
# ---------------------------------------------------------------------------
MS4_BASE_URL = (
    ""
    if "test" in sys.argv
    else (
        os.environ.get("MS4_BASE_URL")
        or os.environ.get("MS4_URL")
        or ("https://ms4-trust-production-8e0e8ade.up.railway.app" if _ON_RAILWAY else "")
    )
    .strip()
    .rstrip("/")
)
try:
    OCR_TIMEOUT_SECONDS = float(os.environ.get("OCR_TIMEOUT_SECONDS", "5.0"))
except (TypeError, ValueError):
    OCR_TIMEOUT_SECONDS = 5.0
WORKER_CONSUMERS_ENABLED = env_bool("WORKER_CONSUMERS_ENABLED", True)


# ---------------------------------------------------------------------------
# Service metadata reported by /health
# ---------------------------------------------------------------------------
SERVICE_NAME = os.environ.get("SERVICE_NAME", "ms2-catalogue")
SERVICE_VERSION = "1.0.0"
LOG_LEVEL = os.environ.get("LOG_LEVEL", "INFO").upper()


# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "standard": {
            "format": "[{asctime}] {levelname} {name}: {message}",
            "style": "{",
        }
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "standard",
        }
    },
    "root": {"handlers": ["console"], "level": LOG_LEVEL},
    "loggers": {
        "django.request": {"handlers": ["console"], "level": LOG_LEVEL, "propagate": False},
    },
}
