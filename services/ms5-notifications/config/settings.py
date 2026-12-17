"""Configuration Django de MS5 — Notifications, Centre in-app & Passerelle Telegram."""
from __future__ import annotations

import os
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse

import dj_database_url
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")
load_dotenv(BASE_DIR.parent.parent / ".env")


def env(name: str, default: str | None = None) -> str | None:
    value = os.environ.get(name)
    return value if value not in (None, "") else default


def env_bool(name: str, default: bool = False) -> bool:
    value = os.environ.get(name)
    if value is None or value.strip() == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def env_int(name: str, default: int) -> int:
    try:
        return int(env(name, str(default)) or default)
    except (TypeError, ValueError):
        return default


def _parse_database_url(raw_url: str) -> dict:
    parsed = urlparse(raw_url)
    query = parse_qs(parsed.query)
    schemas = query.pop("schema", None)
    clean_query = urlencode(query, doseq=True)
    clean_url = urlunparse(parsed._replace(query=clean_query))
    is_pgbouncer_tx = parsed.port == 6543 or (
        parsed.hostname is not None
        and "pooler.supabase.com" in parsed.hostname
        and (parsed.port or 5432) == 6543
    )
    cfg = dj_database_url.parse(
        clean_url,
        conn_max_age=0 if is_pgbouncer_tx else 60,
        conn_health_checks=not is_pgbouncer_tx,
    )
    options = cfg.setdefault("OPTIONS", {})
    if parsed.hostname and "supabase.com" in parsed.hostname and "sslmode" not in options:
        options["sslmode"] = "require"
    if is_pgbouncer_tx:
        # PgBouncer transaction mode (port 6543) ne supporte pas les prepared statements psycopg3.
        options["prepare_threshold"] = None
    if schemas and schemas[0] and schemas[0] != "public":
        options["options"] = f"-c search_path={schemas[0]}"
    return cfg


DJANGO_ENV = env("DJANGO_ENV", env("NODE_ENV", "development"))
IS_TEST = "test" in sys.argv or DJANGO_ENV == "test"
DEBUG = DJANGO_ENV != "production"

SECRET_KEY = env("SECRET_KEY", "forsa-ms5-django-dev-secret-change-me")
ALLOWED_HOSTS = [h.strip() for h in (env("ALLOWED_HOSTS", "*") or "*").split(",") if h.strip()] or ["*"]
APPEND_SLASH = False

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "ops",
    "notifications",
]

MIDDLEWARE = [
    "ops.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES: list = []

_raw_database_url = env("DATABASE_URL")
if IS_TEST and not env("TEST_USE_POSTGRES", ""):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": ":memory:",
        }
    }
elif _raw_database_url:
    DATABASES = {"default": _parse_database_url(_raw_database_url)}
elif DEBUG:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": str(BASE_DIR / "db.sqlite3"),
        }
    }
else:
    raise RuntimeError("FATAL: DATABASE_URL est obligatoire en production pour MS5.")

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LANGUAGE_CODE = "fr-fr"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

# ─── JWT RS256 (clé publique émise par MS1) ─────────────────────────────────────
JWT_PUBLIC_KEY = (env("JWT_PUBLIC_KEY", "") or "").replace("\\n", "\n")
JWT_PUBLIC_KEY_PATH = env("JWT_PUBLIC_KEY_PATH", "") or ""
# Alternative robuste (même mécanisme que MS4/MS2/MS3) : récupérer la clé
# publique directement auprès de MS1 (`GET /api/auth/public-key`). Évite le
# piège du fichier local : une clé copiée depuis une AUTRE copie du dépôt
# (ex. worktree devops vs dossier_ms1 conteneurisé) est une clé différente →
# tous les tokens valides étaient rejetés en 401, ce qui forçait le frontend
# à rafraîchir la session chaque minute et finissait par la faire révoquer.
MS1_PUBLIC_KEY_URL = env("MS1_PUBLIC_KEY_URL", "") or ""
MS1_KEY_FETCH_TIMEOUT_SECONDS = max(1, env_int("MS1_KEY_FETCH_TIMEOUT_SECONDS", 5))

# ─── Bot Telegram ───────────────────────────────────────────────────────────────
TELEGRAM_BOT_TOKEN = env("TELEGRAM_BOT_TOKEN", "") or ""
TELEGRAM_BOT_USERNAME = env("TELEGRAM_BOT_USERNAME", "forsa_auth_bot") or "forsa_auth_bot"
OTP_TTL_SECONDS = env_int("OTP_TTL_SECONDS", 300)
MAX_PENDING_CHALLENGES = env_int("MAX_PENDING_CHALLENGES", 10000)

# ─── E-mail & Worker de réessai ─────────────────────────────────────────────────
_VALID_EMAIL_DRIVERS = {"smtp", "log", "log-masked", "mailpit", "brevo"}
EMAIL_DRIVER = "log" if IS_TEST else (env("EMAIL_DRIVER", "log") or "log").strip().lower()
if EMAIL_DRIVER not in _VALID_EMAIL_DRIVERS:
    raise RuntimeError(
        f'FATAL: EMAIL_DRIVER invalide ("{EMAIL_DRIVER}"). Valeurs acceptées: {", ".join(sorted(_VALID_EMAIL_DRIVERS))}.'
    )

_is_mailpit = EMAIL_DRIVER == "mailpit"
SMTP_HOST = env("SMTP_HOST", "127.0.0.1" if _is_mailpit else "") or ""
SMTP_PORT = env_int("SMTP_PORT", 1025 if _is_mailpit else 587)
SMTP_USER = env("SMTP_USER", "") or ""
SMTP_PASS = env("SMTP_PASS", "") or ""
MAIL_FROM = env("MAIL_FROM", "FORSA <no-reply@forsa.dz>") or "FORSA <no-reply@forsa.dz>"

# Envoi HTTPS (Railway bloque SMTP 587/465) - Brevo API
BREVO_API_KEY = env("BREVO_API_KEY", "") or ""
BREVO_API_URL = env("BREVO_API_URL", "https://api.brevo.com/v3/smtp/email") or "https://api.brevo.com/v3/smtp/email"
ADMIN_ALERT_EMAIL = "" if IS_TEST else (env("ADMIN_ALERT_EMAIL", "") or "").strip()
EMAIL_TIMEOUT = max(1, env_int("EMAIL_TIMEOUT", 10))
EMAIL_VERIFY_TTL_SECONDS = env_int("EMAIL_VERIFY_TTL_SECONDS", 600)
EMAIL_RECOVERY_TTL_SECONDS = env_int("EMAIL_RECOVERY_TTL_SECONDS", 900)
EMAIL_DEFAULT_LOCALE = env("EMAIL_DEFAULT_LOCALE", "fr") or "fr"
EMAIL_MAX_ATTEMPTS = max(1, env_int("EMAIL_MAX_ATTEMPTS", 5))
EMAIL_RETRY_BASE_MS = max(1000, env_int("EMAIL_RETRY_BASE_MS", 60000))
EMAIL_RETRY_POLL_MS = max(1000, env_int("EMAIL_RETRY_POLL_MS", 15000))
EMAIL_SEND_LEASE_MS = max(1000, env_int("EMAIL_SEND_LEASE_MS", 60000))
EMAIL_BATCH_SIZE = max(1, env_int("EMAIL_BATCH_SIZE", 20))

# ─── Bus d'événements ───────────────────────────────────────────────────────────
_raw_driver = env("EVENT_BUS_DRIVER")
if IS_TEST:
    EVENT_BUS_DRIVER = "memory"
elif _raw_driver:
    EVENT_BUS_DRIVER = _raw_driver.lower()
elif env("RABBITMQ_ENABLED") is not None:
    EVENT_BUS_DRIVER = "rabbitmq" if env_bool("RABBITMQ_ENABLED", True) else "memory"
else:
    EVENT_BUS_DRIVER = "rabbitmq"

if not IS_TEST and not DEBUG and EVENT_BUS_DRIVER == "memory":
    EVENT_BUS_DRIVER = "rabbitmq"

RABBITMQ_URL = env("RABBITMQ_URL", "") or ""  # Aucun identifiant par défaut : obligatoire en production.
RABBITMQ_EXCHANGE = env("RABBITMQ_EXCHANGE", "forsa.events")
RABBITMQ_MAX_RETRIES = env_int("RABBITMQ_MAX_RETRIES", 3)

# ─── Découverte de service ──────────────────────────────────────────────────────
CONSUL_ENABLED = env_bool("CONSUL_ENABLED", (not IS_TEST) and bool(env("CONSUL_HOST")))
CONSUL_HOST = env("CONSUL_HOST", "127.0.0.1")
CONSUL_PORT = env_int("CONSUL_PORT", 8500)
SERVICE_HOST = env("SERVICE_HOST", "127.0.0.1")
SERVICE_PORT = env_int("SERVICE_PORT", env_int("PORT", 3005))
INSTANCE_ID = env("INSTANCE_ID", "ms5-notifications-1")

if not DEBUG and not IS_TEST:
    if not env("SECRET_KEY"):
        raise RuntimeError("FATAL: SECRET_KEY est obligatoire en production pour MS5.")
    if EVENT_BUS_DRIVER == "rabbitmq" and not env("RABBITMQ_URL"):
        raise RuntimeError("FATAL: RABBITMQ_URL est obligatoire en production pour MS5.")
    if not JWT_PUBLIC_KEY and not JWT_PUBLIC_KEY_PATH and not MS1_PUBLIC_KEY_URL:
        raise RuntimeError(
            "FATAL: JWT_PUBLIC_KEY, JWT_PUBLIC_KEY_PATH ou MS1_PUBLIC_KEY_URL "
            "est obligatoire en production pour MS5."
        )
    # TELEGRAM_BOT_TOKEN peut être vide sur les nœuds secondaires (poller Telegram désactivé)
    # afin d'éviter HTTP 409 Conflict (un seul PC/conteneur doit poller le bot).
    # EMAIL_DRIVER=log|mailpit|smtp sont tous autorisés (smtp échoue de façon non fatale si port 587 bloqué).

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "standard": {"format": "[%(asctime)s] %(levelname)s %(name)s: %(message)s"},
    },
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "standard"},
    },
    "root": {"handlers": ["console"], "level": env("LOG_LEVEL", "INFO").upper()},
}
