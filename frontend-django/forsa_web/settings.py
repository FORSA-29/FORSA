"""
Django settings for the FORSA frontend presentation server.

Django serves only the presentation layer (templates, forms, server-side sessions).
All business data and persistence remain exclusively in microservices MS1-MS5.
"""

import os
from pathlib import Path
from django.contrib.messages import constants as message_constants
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

# Load environment variables from frontend-django/.env if present
load_dotenv(BASE_DIR / '.env')


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {'1', 'true', 'yes', 'on'}


SECRET_KEY = os.getenv(
    'DJANGO_SECRET_KEY',
    'django-insecure-forsa-local-dev-key-change-before-production',
)

DEBUG = _env_bool('DJANGO_DEBUG', True)

ALLOWED_HOSTS = [
    host.strip()
    for host in os.getenv('DJANGO_ALLOWED_HOSTS', 'localhost,127.0.0.1').split(',')
    if host.strip()
]

# Installed applications
INSTALLED_APPS = [
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    # FORSA frontend apps (MS4-only active scope; catalogue/reservations/notifications kept on disk as inactive backup)
    'core.apps.CoreConfig',
    'accounts.apps.AccountsConfig',
    'trust.apps.TrustConfig',
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'forsa_web.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [BASE_DIR / 'templates'],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.messages.context_processors.messages',
                'core.context_processors.forsa_context',
            ],
        },
    },
]

WSGI_APPLICATION = 'forsa_web.wsgi.application'

# Local SQLite database is used ONLY for Django sessions (JWT tokens stored server-side).
# Business data stays in the Node.js microservices' isolated PostgreSQL databases.
DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        'NAME': BASE_DIR / 'db.sqlite3',
    }
}

# Internationalization & Timezone (Algeria UTC+1)
LANGUAGE_CODE = 'fr-fr'
TIME_ZONE = 'Africa/Algiers'
USE_I18N = True
USE_TZ = True

# Static files (CSS, JavaScript, Images)
STATIC_URL = '/static/'
STATICFILES_DIRS = [BASE_DIR / 'static']
STATIC_ROOT = BASE_DIR / 'staticfiles'

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# Server-side session security for storing MS1 JWT tokens safely
SESSION_ENGINE = 'django.contrib.sessions.backends.db'
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = 'Lax'
SESSION_COOKIE_AGE = 60 * 60 * 24 * 7  # 7 days (matches MS1 RefreshToken TTL)
CSRF_COOKIE_SAMESITE = 'Lax'

LOGIN_URL = 'accounts:login'

# Map Django message tags to Bootstrap 5 alert classes
MESSAGE_TAGS = {
    message_constants.DEBUG: 'secondary',
    message_constants.INFO: 'info',
    message_constants.SUCCESS: 'success',
    message_constants.WARNING: 'warning',
    message_constants.ERROR: 'danger',
}

# ── FORSA Microservices Configuration ─────────────────────────────────────────
# Defaults to Traefik API Gateway (http://localhost); override individual URLs
# in .env for direct local port debugging (3001..3005).
API_GATEWAY_URL = os.getenv('API_GATEWAY_URL', 'http://localhost').rstrip('/')
FORSA_SERVICES = {
    'ms1': os.getenv('MS1_BASE_URL', API_GATEWAY_URL).rstrip('/'),
    'ms2': os.getenv('MS2_BASE_URL', API_GATEWAY_URL).rstrip('/'),
    'ms3': os.getenv('MS3_BASE_URL', API_GATEWAY_URL).rstrip('/'),
    'ms4': os.getenv('MS4_BASE_URL', API_GATEWAY_URL).rstrip('/'),
    'ms5': os.getenv('MS5_BASE_URL', API_GATEWAY_URL).rstrip('/'),
}
FORSA_MEDIA_BASE_URL = os.getenv('MEDIA_BASE_URL', f'{API_GATEWAY_URL}/media').rstrip('/')
FORSA_API_TIMEOUT = float(os.getenv('API_TIMEOUT_SECONDS', '10'))
