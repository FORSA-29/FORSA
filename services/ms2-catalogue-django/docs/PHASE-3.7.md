# Phase 3.7 — Docker, Gunicorn, Consul & Traefik Deployment (`ms2-catalogue-django`)

## 1. Architecture Overview

`services/ms2-catalogue-django/` packages MS2 into a multi-process production container topology using non-root `python:3.13-slim`, Gunicorn (`gthread`), PostgreSQL, and remote shared infrastructure (`S0`: Consul, Traefik, RabbitMQ, MS1):

- **`ms2-api` (Gunicorn WSGI on port `3002`)**:
  - Runs `manage.py check` and `manage.py migrate --noinput` **once** at container startup (`docker/entrypoint.sh`), then `exec gunicorn -c gunicorn.conf.py config.wsgi:application`.
  - Gunicorn arbiter hooks (`when_ready` / `on_exit`) register `ms2-catalogue` with Consul once across all worker threads/processes and deregister gracefully on `SIGTERM`.
- **`ms2-consumers` (`manage.py run_consumers`)**:
  - Runs strictly with `CONSUL_ENABLED=false`, never registers an HTTP instance in Consul, and never executes migrations (waits on `ms2-api` healthy readiness).
- **`ms2-expiration` (`manage.py expire_offers --loop`)**:
  - Runs the periodic `Africa/Algiers` offer expiration loop with `CONSUL_ENABLED=false` and no migrations.
- **`ms2-db` (`postgres:16-alpine`, local Compose)**:
  - Used by `docker-compose.yml` for isolated local deployment; external PostgreSQL hosts are supported via `docker-compose.external-db.yml` + `DATABASE_URL`.

---

## 2. Consul Registration & Traefik Catalog Routing

`common/consul.py` registers only the API instance via `PUT http://${CONSUL_HOST}:${CONSUL_PORT}/v1/agent/service/register`:
- **Service ID**: `${SERVICE_NAME}-${SERVICE_ADDRESS}-${PORT}` (default `ms2-catalogue-${SERVICE_ADDRESS}-3002`)
- **Service Name**: `ms2-catalogue`
- **Health Check**: `HTTP GET http://${SERVICE_ADDRESS}:${PORT}/health/ready` (`Interval: 10s`, `Timeout: 5s`, `DeregisterCriticalServiceAfter: 1m`)
- **Traefik Catalog Tags**:
  - `traefik.enable=true`
  - ``traefik.http.routers.ms2.rule=PathPrefix(`/api/offers`) || PathPrefix(`/api/categories`) || PathPrefix(`/api/merchant`) || PathPrefix(`/media`)``
  - `traefik.http.routers.ms2.entrypoints=web`
  - ``traefik.http.services.ms2.loadbalancer.server.port=${PORT}``

`/internal/*` and `/health*` are intentionally excluded from Traefik tags so internal MS3 stock routes stay restricted to internal network access.

---

## 3. Running with Docker Compose

1. Create `services/ms2-catalogue-django/.env` from `.env.example` with non-default secrets (`DJANGO_SECRET_KEY`, `POSTGRES_PASSWORD`, `INTERNAL_API_KEY` >= 32 chars, `SERVICE_ADDRESS`, `CONSUL_HOST`, `RABBITMQ_URL`, `MEDIA_BASE_URL`, and `MS1_PUBLIC_KEY_URL` / `MS1_JWT_PUBLIC_KEY`).
2. Start the isolated local stack (with `ms2-db`):
   ```bash
   cd services/ms2-catalogue-django
   docker compose up --build -d
   ```
3. Or start against an **external PostgreSQL server** (e.g., separate DB server / multi-server deployment):
   ```bash
   cd services/ms2-catalogue-django
   docker compose -f docker-compose.external-db.yml up --build -d
   ```

> **Note on Multi-Server Requirement**: The Compose files here run MS2 containers and optionally a local `ms2-db` on one Docker host while pointing `CONSUL_HOST`, `RABBITMQ_URL`, and `MS1_PUBLIC_KEY_URL` to S0. True multi-server deployment requires deploying MS2 on its designated host (`S2`) with its routable `SERVICE_ADDRESS` reaching `S0` (Consul/Traefik/RabbitMQ).
