# Phase 3.5 — RabbitMQ & Asynchronous Processing (`ms2-catalogue-django`)

## 1. Overview

Phase 3.5 replaces the Phase 3.3 placeholder event publisher and stubbed RabbitMQ health probe with a complete `pika` (`BlockingConnection`) asynchronous messaging layer, all four MS2 RabbitMQ event consumers, and the `Africa/Algiers`-aware offer expiration processor.

---

## 2. Node.js (`services/ms2-catalogue`) vs Django (`services/ms2-catalogue-django`) Plan & Parity

| Component | Original Node.js | Django Implementation | Behavior Preserved |
| --- | --- | --- | --- |
| Broker Library | `amqplib` (`amqp.connect`, confirm channel) | `pika` (`BlockingConnection` + `confirm_delivery()`) | Persistent topic exchange, confirms, explicit ack/nack |
| Connection Management | `src/messaging/connection.ts` | `messaging/rabbitmq.py` | Exchanges, queues, DLQs, TTL `86400000` ms, cleanup |
| Event Publisher | `src/messaging/publisher.ts` | `messaging/rabbitmq.py` (`publish_to_exchange`) + `common/events.py` (`publish_event`) | `{...event, payload, data}` wire envelope, `delivery_mode=2`, confirms, 2 retries (`0.2s * attempt`), non-throwing failure |
| Health Readiness | `src/index.ts` (`/health`, `/health/ready`) | `common/health.py` (`rabbitmq_status()`) | `/health` stays `200` if DB is up; `/health/ready` returns `503` if broker is disconnected |
| Shop Status Mapper | `src/utils/statusMapper.ts` | `messaging/status_mapper.py` (`map_shop_status`) | `APPROVED/ACTIVE->ACTIVE`, `SUSPENDED->SUSPENDED`, `PENDING/REJECTED/CLOSED->CLOSED` |
| Event Consumers | `src/messaging/consumers.ts` | `messaging/consumers.py` + `manage.py run_consumers` | All 4 queues, `prefetch_count=10`, stale/idempotency guards, DLQ `basic_nack(..., requeue=False)` |
| Expiration Job | `src/jobs/expirationJob.ts` + `node-cron` | `catalogue/expiration.py` + `manage.py expire_offers` | `ACTIVE`/`PENDING_VERIFICATION -> EXPIRED`, `Africa/Algiers` end-of-day cutoff, post-commit `offer.expired` |

### Intentional Architecture Difference (Process Model)
Node.js runs Express HTTP, `amqplib` consumer callbacks, and `node-cron` inside a single Node event loop. In Django (WSGI/ASGI), running infinite loops or background threads inside `AppConfig.ready()` breaks multi-worker WSGI servers (`gunicorn`) and management commands. Therefore:
- **HTTP server** (`runserver` / Gunicorn / Waitress) publishes events synchronously via thread-safe `messaging.rabbitmq.publish_to_exchange()`.
- **Consumers** run in a dedicated Django management command: `python manage.py run_consumers`.
- **Expiration processor** runs via `python manage.py expire_offers` (one-shot cron) or `python manage.py expire_offers --loop --interval 60` (long-running worker).

---

## 3. Topology & Dead-Letter Configuration

- **Main Exchange**: `forsa.events` (`type="topic"`, `durable=True`)
- **Dead-Letter Exchange**: `forsa.events.dlx` (`type="topic"`, `durable=True`)
- **Queue Options**: `durable=True`, `x-dead-letter-exchange="forsa.events.dlx"`, `x-message-ttl=86400000` (24 hours)

| Queue | Dead-Letter Queue | Routing Keys | Consumer Handler |
| --- | --- | --- | --- |
| `ms2.merchant.events` | `ms2.merchant.events.dlq` | `merchant.approved`, `merchant.rejected`, `merchant.suspended`, `merchant.reactivated` | `handle_merchant_event` |
| `ms2.shop.events` | `ms2.shop.events.dlq` | `shop.created`, `shop.updated`, `shop.rating_updated`, `shop.status_changed` | `handle_shop_event` |
| `ms2.offer.verified` | `ms2.offer.verified.dlq` | `offer.date_verified`, `offer.date_verified.rejected`, `offer.manual_review` | `handle_offer_verified_event` |
| `ms2.reservation.events` | `ms2.reservation.events.dlq` | `reservation.picked_up` | `handle_reservation_event` |

---

## 4. Published Domain Events & Resilience

Outbound events built with `common.events.build_event()` and sent via `common.events.publish_event()`:
- `offer.needs_verification` (`verificationEventId`, `offerId`, `merchantId`, `productType`, `productExpiryDate`, `datePhotoUrl`, `freshnessInspectionNeeded`) — emitted on `submit_offer` (and when updating an `ACTIVE` offer's expiry/date photo); publisher failure on `submit_offer` rolls back `PENDING_VERIFICATION` and returns HTTP `500`.
- `offer.published` (`offerId`, `merchantId`, `shopId`, `categoryId`)
- `offer.updated` (`offerId`, `merchantId`, `changedFields`)
- `offer.withdrawn` (`offerId`, `merchantId`)
- `offer.sold_out` (`offerId`, `merchantId`) — triggered post-commit after `reserve_stock` or `adjust_stock` reaches `quantity_available == 0`; broker outages log errors and return `False` without rolling back or turning stock reservation into HTTP `500`.
- `offer.expired` (`offerId`, `merchantId`, `shopId`) — emitted by the expiration job and by the verification consumer when an offer expires while `PENDING_VERIFICATION`. MS3 cancels `PENDING` reservations only.
- `offer.hidden` (`offerId`, `merchantId`, `shopId`) — emitted once per offer actually transitioned to `HIDDEN` by `merchant.suspended`, after commit. MS3 cancels `PENDING` and `ACCEPTED` reservations, then calls `/internal/offers/{id}/release`.
- `offer.rejected` (`offerId`, `merchantId`, `shopId`) — emitted once per real `PENDING_VERIFICATION -> REJECTED` transition (explicit rejection, `verified: false`, packaged date mismatch). MS3 cancels `PENDING` and `ACCEPTED` reservations, then calls `/internal/offers/{id}/release`.

> MS3 integration contract (events + `GET /internal/offers/{id}`): [`MS3-INTEGRATION.md`](MS3-INTEGRATION.md).

---

## 5. How to Run Locally / Docker Compose

Configure `.env`:
```env
RABBITMQ_URL=amqp://forsa:forsa@localhost:5672
```
Run the HTTP service, consumer worker, and expiration worker in separate terminals/containers (from `services/ms2-catalogue-django`):
```powershell
# Terminal 1 — HTTP API
.\.venv\Scripts\python.exe manage.py runserver 0.0.0.0:3002

# Terminal 2 — RabbitMQ Event Consumers
.\.venv\Scripts\python.exe manage.py run_consumers

# Terminal 3 — Offer Expiration Loop (every 60s)
.\.venv\Scripts\python.exe manage.py expire_offers --loop --interval 60
```

---

## 6. Verification Scope (Unit / Integration Tests with Mocked Broker)

All 254 tests run against live local PostgreSQL (`test_ms2_catalogue_django`), with `pika.BlockingConnection` and broker sockets mocked because no local RabbitMQ broker daemon was running in the verification environment. End-to-end tests against a live RabbitMQ broker container are a deployment smoke-check step. The new MS3 events (`offer.hidden`, `offer.rejected`) and the `shopId` addition to `offer.expired` are covered by `tests/test_ms3_integration_events.py` and the updated consumer/expiration tests.
