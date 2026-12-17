"""
Django settings — FORSA MS4 "Trust & Moderation".

Django translation of ``services/ms4-trust`` (Node/Express/Prisma), following
the same course method as MS2/MS3 Django (``ms2-catalogue-django``,
``ms3-reservations-django``):

  * Apps = one Django application per feature (``trust``, ``messaging``,
    ``common``) — MVT separation (cours p.23-27).
  * Every secret/config value comes from the environment (12-factor).
  * ``DATABASE_URL`` -> PostgreSQL in production, SQLite locally (smoke tests).
  * ``GET /health`` keeps the Node MS4 shape:
    ``{"status": "UP", "service": "ms4-trust", "rabbitmqConnected": bool, ...}``.
  * JWT is **verified** locally (MS1 RS256 public key); MS4 never issues tokens.
  * Table/column names match the Prisma schema exactly (``verification_requests``,
    ``reports``, ``reviews``, ``date_checks``, ``eligible_reservations``,
    ``shop_ratings``, ``sanctions``, ``moderation_logs``, ``processed_events``),
    so this Django service can sit on the same database shape as the Node one.
"""

from __future__ import annotations

import os
import secrets
import sys
from pathlib import Path
from urllib.parse import unquote, urlparse

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

load_dotenv(BASE_DIR / ".env")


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


def env_float(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, default))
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

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
USE_X_FORWARDED_HOST = env_bool("USE_X_FORWARDED_HOST", True)

# Shared secret for internal/proxy calls (same shared secret everywhere).
INTERNAL_API_KEY = os.environ.get("INTERNAL_API_KEY", "").strip()
if not INTERNAL_API_KEY:
    if "test" in sys.argv:
        INTERNAL_API_KEY = "forsa-internal-secret-token-2026"
    elif not DEBUG:
        raise ImproperlyConfigured(
            "INTERNAL_API_KEY must be set when DEBUG is false (min 32 characters)"
            " — same shared secret on every service."
        )
elif not DEBUG and "test" not in sys.argv and len(INTERNAL_API_KEY) < 32:
    raise ImproperlyConfigured(
        "INTERNAL_API_KEY must be at least 32 characters long when DEBUG is false."
    )


# ---------------------------------------------------------------------------
# Applications (cours: "Utiliser les applications pour structurer le code")
# ---------------------------------------------------------------------------
INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "corsheaders",
    "rest_framework",
    "common",
    "trust",
    "messaging",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "common.security.SecurityHeadersMiddleware",
    "common.security.OriginGuardMiddleware",
    "common.middleware.RequestIdMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "config.urls"
TEMPLATES: list[dict] = []
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"


# ---------------------------------------------------------------------------
# Database (cours p.74 : DATABASES / ENGINE / NAME / USER / ...)
# ---------------------------------------------------------------------------
def build_databases() -> dict:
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
            "NAME": (parsed.path or "/forsa_trust").lstrip("/"),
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

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]


LANGUAGE_CODE = "en-us"
TIME_ZONE = "Africa/Algiers"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
MEDIA_URL = "/media/"
MEDIA_ROOT = Path(os.environ.get("UPLOAD_DIR", BASE_DIR / "uploads" / "reports"))
DATA_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024
APPEND_SLASH = False


# ---------------------------------------------------------------------------
# Django REST Framework
# ---------------------------------------------------------------------------
REST_FRAMEWORK = {
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": [
        "rest_framework.parsers.JSONParser",
        "rest_framework.parsers.FormParser",
        "rest_framework.parsers.MultiPartParser",
    ],
    "DEFAULT_AUTHENTICATION_CLASSES": ["common.auth.MS1JWTAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"],
    "EXCEPTION_HANDLER": "common.errors.api_exception_handler",
    "DEFAULT_PAGINATION_CLASS": None,
    "TEST_REQUEST_DEFAULT_FORMAT": "json",
}


# ---------------------------------------------------------------------------
# CORS
# ---------------------------------------------------------------------------
CORS_ORIGIN = (
    os.environ.get("CORS_ORIGINS") or os.environ.get("CORS_ORIGIN", "")
).strip()
if CORS_ORIGIN == "*":
    CORS_ALLOW_ALL_ORIGINS = True
elif CORS_ORIGIN:
    CORS_ALLOWED_ORIGINS = env_list("CORS_ORIGINS", CORS_ORIGIN)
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
    "x-request-id",
]


# ---------------------------------------------------------------------------
# RabbitMQ
# ---------------------------------------------------------------------------
RABBITMQ_URL = "" if "test" in sys.argv else os.environ.get("RABBITMQ_URL", "").strip()
if not RABBITMQ_URL and not DEBUG and "test" not in sys.argv:
    raise ImproperlyConfigured("RABBITMQ_URL must be set when DEBUG is false.")

RABBITMQ_EXCHANGE = os.environ.get("RABBITMQ_EXCHANGE", "forsa.events")
RABBITMQ_DLX = os.environ.get("RABBITMQ_DLX", "forsa.events.dlx")
RABBITMQ_PREFETCH = env_int("RABBITMQ_PREFETCH", 10)
RABBITMQ_MESSAGE_TTL_MS = env_int("RABBITMQ_MESSAGE_TTL_MS", 86400000)
RABBITMQ_PUBLISH_RETRIES = env_int("RABBITMQ_PUBLISH_RETRIES", 2)
RABBITMQ_CONSUMER_MAX_ATTEMPTS = env_int("RABBITMQ_CONSUMER_MAX_ATTEMPTS", 3)
RABBITMQ_RETRY_DELAY_SECONDS = float(os.environ.get("RABBITMQ_RETRY_DELAY_SECONDS", "0.2"))
RABBITMQ_RECONNECT_DELAY_SECONDS = float(os.environ.get("RABBITMQ_RECONNECT_DELAY_SECONDS", "5"))
RABBITMQ_CONNECT_TIMEOUT = env_int("RABBITMQ_CONNECT_TIMEOUT", 5)


# ---------------------------------------------------------------------------
# MS1 RS256 JWT verification + MS1/MS2 internal calls
# ---------------------------------------------------------------------------
_raw_public_key = (
    ""
    if "test" in sys.argv
    else (
        os.environ.get("MS1_JWT_PUBLIC_KEY", "")
        or os.environ.get("JWT_PUBLIC_KEY", "")
    )
)
MS1_JWT_PUBLIC_KEY = _raw_public_key.replace("\\n", "\n").strip()
JWT_PUBLIC_KEY = MS1_JWT_PUBLIC_KEY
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
MS1_KEY_FETCH_TIMEOUT_SECONDS = float(os.environ.get("MS1_KEY_FETCH_TIMEOUT_SECONDS", "5"))


def _resolve_service_base(primary_var: str, alias_var: str, fallback: str, *, origin_hint_var: str = "") -> str:
    direct = (os.environ.get(primary_var) or os.environ.get(alias_var) or "").strip()
    if direct:
        return direct.rstrip("/")
    hint = os.environ.get(origin_hint_var, "").strip() if origin_hint_var else ""
    if hint and "://" in hint:
        parsed_hint = urlparse(hint)
        if parsed_hint.scheme and parsed_hint.netloc:
            return f"{parsed_hint.scheme}://{parsed_hint.netloc}"
    return fallback


MS1_BASE_URL = _resolve_service_base(
    "MS1_BASE_URL",
    "MS1_URL",
    "https://ms1-accounts-production-38008782.up.railway.app" if _ON_RAILWAY else "http://localhost:3001",
    origin_hint_var="MS1_PUBLIC_KEY_URL",
)
MS1_TIMEOUT_SECONDS = float(os.environ.get("MS1_TIMEOUT_SECONDS", "4"))
# Repli de la file admin : si le consumer RabbitMQ était arrêté au moment où un
# commerçant a soumis son dossier, MS4 relit les boutiques PENDING de MS1 à
# l'ouverture de la file pour ne jamais perdre une demande (idempotent).
MS4_SYNC_PENDING_MERCHANTS = (
    "test" not in sys.argv
    and os.environ.get("MS4_SYNC_PENDING_MERCHANTS", "1").strip().lower()
    not in {"0", "false", "no", "off"}
)
# MS2 (catalogue) — offer date photo fetch (SSRF-allowlisted origin, like Node).
MS2_BASE_URL = _resolve_service_base(
    "MS2_BASE_URL",
    "MS2_URL",
    "https://ms2-catalogue-production-092700b7.up.railway.app" if _ON_RAILWAY else "http://localhost:3002",
    origin_hint_var="MEDIA_BASE_URL",
)
MS2_TIMEOUT_SECONDS = float(os.environ.get("MS2_TIMEOUT_SECONDS", "8"))
MS4_SYNC_PENDING_OFFERS = (
    "test" not in sys.argv
    and os.environ.get("MS4_SYNC_PENDING_OFFERS", "1").strip().lower()
    not in {"0", "false", "no", "off"}
)
WORKER_CONSUMERS_ENABLED = env_bool("WORKER_CONSUMERS_ENABLED", True)


# ---------------------------------------------------------------------------
# Consul / service identity
# ---------------------------------------------------------------------------
PORT = env_int("PORT", 3004)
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

SERVICE_NAME = os.environ.get("SERVICE_NAME", "ms4-trust")
SERVICE_VERSION = "1.0.0"
LOG_LEVEL = os.environ.get("LOG_LEVEL", "INFO").upper()


# ---------------------------------------------------------------------------
# Trust business tunables (Node parity: config/env.ts)
# ---------------------------------------------------------------------------
# Distinct OPEN reporters (since last reactivation) that auto-suspend a shop.
REPORT_SUSPENSION_THRESHOLD = env_int("REPORT_SUSPENSION_THRESHOLD", 5)
# OCR date-word/global confidence below which a date check goes to MANUAL_REVIEW.
OCR_CONFIDENCE_THRESHOLD = env_float("OCR_CONFIDENCE_THRESHOLD", 0.7)
# Maximum OCR processing budget (seconds) before falling back to admin MANUAL_REVIEW.
OCR_TIMEOUT_SECONDS = env_float("OCR_TIMEOUT_SECONDS", 5.0)
# Evidence upload dir (report photos) — Node default ./uploads/reports.
UPLOAD_DIR = MEDIA_ROOT
# Anti-spam (Node express-rate-limit parity, per client IP / 15 minutes).
REVIEW_RATE_LIMIT = env_int("REVIEW_RATE_LIMIT", 20)
REPORT_RATE_LIMIT = env_int("REPORT_RATE_LIMIT", 10)
RATE_LIMIT_WINDOW_SECONDS = env_int("RATE_LIMIT_WINDOW_SECONDS", 15 * 60)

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
