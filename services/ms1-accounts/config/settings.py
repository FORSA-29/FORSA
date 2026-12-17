"""Configuration Django du microservice MS1 — Accounts & Shops (WAMS)."""
from __future__ import annotations

import os
import sys
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

# Charge le .env local du service, puis celui de la racine du monorepo.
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


def env_duration_seconds(name: str, default: int) -> int:
    """Accepte ``900``, ``15m``, ``7d``, ``36500d`` ou ``1h``."""
    raw = (env(name) or "").strip().lower()
    if not raw:
        return default
    multipliers = {"s": 1, "m": 60, "h": 3600, "d": 86400}
    try:
        if raw[-1] in multipliers:
            return int(float(raw[:-1]) * multipliers[raw[-1]])
        return int(float(raw))
    except (TypeError, ValueError):
        return default


DJANGO_ENV = env("DJANGO_ENV", env("NODE_ENV", "development"))
IS_TEST = "test" in sys.argv or DJANGO_ENV == "test"
PRODUCTION = DJANGO_ENV == "production"
DEBUG = not PRODUCTION

_DEV_SECRET_KEY = "forsa-ms1-django-dev-secret-change-me"
SECRET_KEY = env("SECRET_KEY")
if not SECRET_KEY:
    if PRODUCTION and not IS_TEST:
        raise RuntimeError("[MS1-Env] SECRET_KEY est obligatoire en production.")
    SECRET_KEY = _DEV_SECRET_KEY

# En production, renseigner ALLOWED_HOSTS (liste séparée par des virgules) avec
# le(s) domaine(s) exposé(s) par Traefik. En local, seuls localhost est accepté.
# `host.docker.internal` est inclus par défaut : les conteneurs voisins sur
# l'hôte (ex. MS3 qui récupère la clé publique MS1) joignent MS1 via ce nom.
ALLOWED_HOSTS = [
    host.strip().strip('"').strip("'")
    for host in (
        env(
            "ALLOWED_HOSTS",
            "localhost,127.0.0.1,[::1],testserver,host.docker.internal",
        )
        or ""
    ).split(",")
    if host.strip().strip('"').strip("'")
]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "accounts",
    "authentication",
    "shops",
    "ops",
]

AUTH_USER_MODEL = "accounts.User"

AUTHENTICATION_BACKENDS = [
    "django.contrib.auth.backends.ModelBackend",
]

PASSWORD_HASHERS = [
    "ops.hashers.CompatibleBCryptPasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "ops.security.SecurityHeadersMiddleware",
    "ops.security.OriginGuardMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "ops.middleware.InstanceHeaderMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    }
]

# ─── Base de données ────────────────────────────────────────────────────────────
USE_SQLITE = env_bool("USE_SQLITE", False)
DATABASE_URL = env("DATABASE_URL")

if DATABASE_URL and not USE_SQLITE and not IS_TEST:
    parsed = urlparse(DATABASE_URL)
    if parsed.scheme not in {"postgres", "postgresql"}:
        raise RuntimeError("MS1: DATABASE_URL doit pointer vers PostgreSQL.")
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

    default_db: dict[str, object] = {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": unquote(parsed.path.lstrip("/")) or "forsa_ms1_accounts",
        "USER": unquote(parsed.username or ""),
        "PASSWORD": unquote(parsed.password or ""),
        "HOST": hostname,
        "PORT": str(port),
        "OPTIONS": options,
        "CONN_MAX_AGE": 0 if is_tx_pooler else 300,
        "CONN_HEALTH_CHECKS": not is_tx_pooler,
    }
    if is_tx_pooler:
        default_db["DISABLE_SERVER_SIDE_CURSORS"] = True
    DATABASES = {"default": default_db}
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": ":memory:" if IS_TEST else str(BASE_DIR / "db.sqlite3"),
        }
    }

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# ─── Internationalisation / temps ───────────────────────────────────────────────
LANGUAGE_CODE = "fr-fr"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
MEDIA_ROOT = BASE_DIR / "uploads"
AVATAR_DIR = Path(env("AVATAR_DIR", str(MEDIA_ROOT / "avatars")))
UPLOAD_DIR = Path(env("UPLOAD_DIR", str(MEDIA_ROOT / "documents")))
AVATAR_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

DATA_UPLOAD_MAX_MEMORY_SIZE = 6 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 6 * 1024 * 1024

# ─── CORS ───────────────────────────────────────────────────────────────────────
# Par défaut : ouvert uniquement en développement. En production, renseigner
# CORS_ALLOWED_ORIGINS (ex. https://forsa.dz,https://www.forsa.dz).
CORS_ALLOW_ALL_ORIGINS = env_bool("CORS_ALLOW_ALL_ORIGINS", DEBUG)
CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in (env("CORS_ALLOWED_ORIGINS", "") or "").split(",")
    if origin.strip()
]
CORS_ALLOW_HEADERS = [
    "accept",
    "authorization",
    "content-type",
    "origin",
    "user-agent",
    "x-device-id",
    "x-telegram-chat-id",
    "x-telegram-user-id",
    "x-requested-with",
]

# ─── En-têtes de sécurité / proxies ─────────────────────────────────────────────
# Derrière Traefik, activer TRUST_PROXY_HEADERS=true pour lire X-Forwarded-For.
# Laissé à false par défaut en production : l'en-tête est alors ignoré, ce qui
# empêche un client direct de falsifier son IP (rate limiting / audit).
TRUST_PROXY_HEADERS = env_bool("TRUST_PROXY_HEADERS", DEBUG)
if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", False)
SESSION_COOKIE_SECURE = env_bool("SESSION_COOKIE_SECURE", not DEBUG)
SESSION_COOKIE_HTTPONLY = True
CSRF_COOKIE_SECURE = env_bool("CSRF_COOKIE_SECURE", not DEBUG)
SECURE_HSTS_SECONDS = env_int("SECURE_HSTS_SECONDS", 31536000 if not DEBUG else 0)
# À activer explicitement lorsque tous les sous-domaines sont servis en HTTPS.
SECURE_HSTS_INCLUDE_SUBDOMAINS = env_bool("SECURE_HSTS_INCLUDE_SUBDOMAINS", False)
SECURE_HSTS_PRELOAD = env_bool("SECURE_HSTS_PRELOAD", False)
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
DATA_UPLOAD_MAX_NUMBER_FIELDS = env_int("DATA_UPLOAD_MAX_NUMBER_FIELDS", 200)

# ─── REST Framework ─────────────────────────────────────────────────────────────
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["ops.auth.JwtAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["ops.auth.IsAuthenticated"],
    "EXCEPTION_HANDLER": "ops.errors.drf_exception_handler",
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
}

# ─── JWT RS256 ──────────────────────────────────────────────────────────────────
def _resolve_path(env_name: str, default_rel: str) -> Path:
    raw = Path(env(env_name, default_rel) or default_rel)
    return raw if raw.is_absolute() else (BASE_DIR / raw)


JWT_KEY_ID = env("JWT_KEY_ID", "forsa-ms1-auth-v1")
JWT_ISSUER = "forsa-ms1-accounts"
JWT_ACCESS_TTL_SECONDS = env_duration_seconds(
    "JWT_ACCESS_TTL_SECONDS", env_duration_seconds("JWT_ACCESS_EXPIRES_IN", 15 * 60)
)
JWT_REFRESH_TTL_SECONDS = env_duration_seconds(
    "JWT_REFRESH_TTL_SECONDS", env_duration_seconds("JWT_REFRESH_EXPIRES_IN", 7 * 24 * 60 * 60)
)
JWT_PRIVATE_KEY = env("JWT_PRIVATE_KEY")
JWT_PUBLIC_KEY = env("JWT_PUBLIC_KEY")
JWT_PRIVATE_KEY_PATH = _resolve_path("JWT_PRIVATE_KEY_PATH", "keys/private.pem")
JWT_PUBLIC_KEY_PATH = _resolve_path("JWT_PUBLIC_KEY_PATH", "keys/public.pem")

# ─── Messagerie / découverte ────────────────────────────────────────────────────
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

RABBITMQ_URL = env("RABBITMQ_URL", "amqp://forsa_user:forsa_password@localhost:5672")
RABBITMQ_EXCHANGE = env("RABBITMQ_EXCHANGE", "forsa.events")
RABBITMQ_MAX_RETRIES = env_int("RABBITMQ_MAX_RETRIES", 3)

CONSUL_ENABLED = env_bool("CONSUL_ENABLED", (not IS_TEST) and bool(env("CONSUL_HOST")))
CONSUL_HOST = env("CONSUL_HOST", "localhost")
CONSUL_PORT = env_int("CONSUL_PORT", 8500)
SERVICE_HOST = env("SERVICE_HOST", "127.0.0.1")
SERVICE_PORT = env_int("SERVICE_PORT", env_int("PORT", 3001))
INSTANCE_ID = env("INSTANCE_ID", f"ms1-accounts-{SERVICE_HOST}-{SERVICE_PORT}")
OTP_TTL_SECONDS = env_int("OTP_TTL_SECONDS", 300)
# Expose le code OTP dans GET /auth/telegram/challenges/<id> (dev uniquement).
# `DEBUG` vaut False pendant les tests Django : on autorise donc aussi l'exposition
# en mode test. Jamais en production, même si la variable est mal configurée.
EXPOSE_DEV_OTP = env_bool("EXPOSE_DEV_OTP", DEBUG or IS_TEST) and not PRODUCTION

# ─── Métier ─────────────────────────────────────────────────────────────────────
INTERNAL_API_KEY = env("INTERNAL_API_KEY", "dev-internal-key")
TELEGRAM_BOT_USERNAME = env("TELEGRAM_BOT_USERNAME", "forsa_auth_bot")
GOOGLE_CLIENT_ID = env("GOOGLE_CLIENT_ID", "")
RECOVERY_MERCHANT_DELAY_HOURS = env_int("RECOVERY_MERCHANT_DELAY_HOURS", 24)
RATE_LIMIT_START_MAX = env_int("RATE_LIMIT_START_MAX", 3)
TRAEFIK_START_RATE_LIMIT_AVERAGE = env_int("TRAEFIK_START_RATE_LIMIT_AVERAGE", 10)
TRAEFIK_START_RATE_LIMIT_BURST = env_int("TRAEFIK_START_RATE_LIMIT_BURST", 20)
TRAEFIK_RECOVERY_RATE_LIMIT_AVERAGE = env_int("TRAEFIK_RECOVERY_RATE_LIMIT_AVERAGE", 5)
TRAEFIK_RECOVERY_RATE_LIMIT_BURST = env_int("TRAEFIK_RECOVERY_RATE_LIMIT_BURST", 10)

# URL publique du frontend (liens envoyés par e-mail, ex. réinitialisation
# de mot de passe). Défaut : le dev local sur le port Vite.
FRONTEND_URL = env("FRONTEND_URL", "http://localhost:5173")

# Géocodage Nominatim
NOMINATIM_URL = env("NOMINATIM_URL", "https://nominatim.openstreetmap.org/search")
GEOCODER_USER_AGENT = env("GEOCODER_USER_AGENT", "FORSA-MS1-Geocoder/1.0 (contact@forsa-dz.com)")
GEOCODER_MIN_INTERVAL_MS = env_int("GEOCODER_MIN_INTERVAL_MS", 1000)
GEOCODER_QUEUE_MAX = env_int("GEOCODER_QUEUE_MAX", 20)
GEOCODER_USER_LIMIT_PER_MIN = env_int("GEOCODER_USER_LIMIT_PER_MIN", 10)

# Fail-fast en production
if not DEBUG and not IS_TEST:
    if SECRET_KEY == _DEV_SECRET_KEY:
        raise RuntimeError("[MS1-Env] SECRET_KEY doit être défini avec une valeur propre en production.")
    if not env("DATABASE_URL") and not USE_SQLITE:
        raise RuntimeError("[MS1-Env] DATABASE_URL est obligatoire en production.")
    if not env("TELEGRAM_BOT_USERNAME"):
        raise RuntimeError("[MS1-Env] TELEGRAM_BOT_USERNAME est obligatoire en production.")
    if env("INTERNAL_API_KEY") in (None, "", "dev-internal-key"):
        raise RuntimeError("[MS1-Env] INTERNAL_API_KEY est obligatoire en production.")
    if not env("JWT_PRIVATE_KEY") and not JWT_PRIVATE_KEY_PATH.exists():
        raise RuntimeError("[MS1-Env] Les clés RSA JWT sont obligatoires en production.")

# ─── Logging ────────────────────────────────────────────────────────────────────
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
