# ==============================================================================
# FORSA (WAMS) — MS5 Notifications & passerelle Telegram (Django, singleton)
# ==============================================================================
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DJANGO_ENV=production \
    PORT=3005

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

COPY services/ms5-notifications/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY services/ms5-notifications/ ./

RUN addgroup --system forsa && adduser --system --ingroup forsa forsa \
    && chown -R forsa:forsa /app
USER forsa

EXPOSE 3005

HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT}/health" || exit 1

# Un seul worker Gunicorn : le poller Telegram et l'état des défis sont en mémoire.
CMD ["sh", "-c", "python manage.py migrate --noinput && exec gunicorn config.wsgi:application --bind 0.0.0.0:${PORT:-3005} --workers 1 --threads 4 --timeout 120 --access-logfile - --error-logfile -"]
