# -----------------------------------------------------------------------------
# Stage 1 — Build Python dependencies into an isolated virtual environment
# (cours: venv + requirements.txt — même méthode que MS2/MS3 Django)
# -----------------------------------------------------------------------------
FROM python:3.13-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /build

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY requirements.txt ./
RUN pip install --upgrade pip && pip install -r requirements.txt

# -----------------------------------------------------------------------------
# Stage 2 — Minimal production runtime (non-root, Gunicorn WSGI)
# Tesseract (fra/eng/ara) is required by the OCR date verification pipeline.
# -----------------------------------------------------------------------------
FROM python:3.13-slim AS production

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    DJANGO_SETTINGS_MODULE=config.settings \
    DEBUG=false \
    HOST=0.0.0.0 \
    PORT=3004 \
    UPLOAD_DIR=/app/uploads/reports

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        tesseract-ocr \
        tesseract-ocr-fra \
        tesseract-ocr-ara \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 forsa \
    && useradd --uid 10001 --gid 10001 --shell /bin/false --create-home forsa

COPY --from=builder /opt/venv /opt/venv
COPY manage.py gunicorn.conf.py ./
COPY config ./config
COPY common ./common
COPY trust ./trust
COPY messaging ./messaging
COPY docker ./docker

RUN sed -i 's/\r$//' /app/docker/entrypoint.sh \
    && chmod +x /app/docker/entrypoint.sh \
    && mkdir -p /app/uploads/reports \
    && chown -R forsa:forsa /app

USER forsa

EXPOSE 3004

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\", \"3004\")}/health/live', timeout=3)"

ENTRYPOINT ["/app/docker/entrypoint.sh"]
CMD ["api"]
