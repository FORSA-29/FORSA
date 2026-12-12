# MS3 — Service Réservations (Django)

**Responsable :** Mokrani May Lydia (`@Lydia-Mokrani`)
**Framework :** Django + DRF (même méthode que MS2 Django, cours Web avancé / Dr Touazi)
**Port :** `3003` · **Base :** `forsa_ms3_reservations` (PostgreSQL en prod, SQLite en local)
**Traefik :** `/api/reservations` uniquement — `/internal/**` n’est jamais exposé.

> Ce dossier est la version **Django** de MS3. L’ancien service Node reste dans
> `services/ms3-reservations/` pour référence ; le smoke test bout-en-bout
> MS2↔MS3 (RabbitMQ réel) a été validé sur la logique portée ici.

---

## 1. Arborescence (cours : applications Django, MVT, ORM)

```
ms3-reservations-django/
├── manage.py                  # point d’entrée CLI (runserver, migrate, tests…)
├── requirements.txt           # dépendances (venv + pip install -r requirements.txt)
├── gunicorn.conf.py           # WSGI prod + enregistrement Consul
├── seed_demo.py / seed_demo   # données de démo idempotentes
├── config/                    # projet Django
│   ├── settings.py            # DATABASES, apps, env (12-factor)
│   ├── urls.py                # routes principales -> applications
│   ├── wsgi.py / asgi.py
├── common/                    # fondation partagée (comme MS2 common/)
│   ├── auth.py                # vérification JWT MS1 RS256 + gardes rôles/clé interne
│   ├── errors.py / api.py     # enveloppe {error:{code,message,details}} / {data}
│   ├── pagination.py          # {items,page,limit,total} (helper DRF)
│   ├── consul.py / health.py  # discovery + probes
│   ├── fields.py / values.py  # types Prisma (timestamp(3), enums PG) + format JS
│   └── migrations/0001_create_enums.py
├── reservations/              # application métier MS3 (MVT)
│   ├── models.py              # ORM : Reservation, History, ShopSuspension, CustomerNoShow
│   ├── serializers.py         # validation des entrées (équivalent Zod)
│   ├── presenters.py          # JSON camelCase, dates ...Z, Decimal -> string
│   ├── services.py            # logique métier (transitions, no-show, pickup…)
│   ├── ms2_client.py          # appels internes MS2 (reserve/release/fetch)
│   ├── events.py              # publication reservation.* (UUIDv5 déterministe)
│   ├── suspensions.py         # état de suspension persisté
│   ├── views.py / urls.py     # /api/reservations[...]
│   └── management/commands/   # expire_reservations, seed_demo
├── internal/                  # /internal/** (recovery, clé interne, jamais Traefik)
└── messaging/                 # RabbitMQ (pika) : publisher confirms + consumers
    ├── rabbitmq.py            # topology forsa.events + DLX
    └── consumers.py           # merchant.suspended/reactivated, offer.expired/hidden/rejected
```

**Pattern MVT du cours :** `Model` = ORM (`models.py`), `View` = `views.py`
(orchestration HTTP), pas de `Template` HTML (API JSON pure, comme MS2).
Décorateurs/gardes : `require_customer`, `require_merchant_role`,
`require_internal_key` (équivalent `@login_required` / middleware DRF).

## 2. Démarrage local (venv, cours p.32-35)

```powershell
cd services/ms3-reservations-django
copy .env.example .env          # adapter DATABASE_URL, INTERNAL_API_KEY, MS1/MS2 URLs…
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python manage.py migrate
python manage.py seed_demo
python manage.py runserver 127.0.0.1:3003 --noreload
```

En parallèle (workers, comme MS2) :

```powershell
python manage.py run_consumers          # merchant.* / offer.*
python manage.py expire_reservations --loop --interval 60
```

Vérification : `GET /health` → `{"status":"healthy", ...}` (format MS2).

## 3. API

Documentation : [`openapi.yaml`](./openapi.yaml) ·
Collection : [`postman/FORSA_MS3_Postman_Collection.json`](./postman/FORSA_MS3_Postman_Collection.json)

| Méthode | Route | Rôle |
|---|---|---|
| `POST` | `/api/reservations` / `/api/reservations/` | Client — créer (PENDING, code + QR) |
| `GET` | `/api/reservations/mine` | Client — ses réservations (+ historique, paginé) |
| `GET` | `/api/reservations/{id}` | Client — détail + historique |
| `POST` | `/api/reservations/{id}/cancel` | Client — annuler |
| `GET` | `/api/reservations/shop` · `/shop/history` | Commerçant — boutique |
| `POST` | `/api/reservations/{id}/accept` · `/refuse` | Commerçant |
| `POST` | `/api/reservations/{id}/pickup` · `/pickup` (code) | Commerçant — retrait |
| `GET` | `/internal/reservations/picked-up` | Interne — feed curseur `(completedAt, reservationId)` |
| `POST` | `/internal/reservations/{id}/republish` | Interne — republier `picked_up` |

Erreurs : `{ "error": { "code", "message", "details" } }` ·
Pagination listes : `{ items, page, limit, total }` ·
Dates : ISO 8601 UTC (`...Z`).

## 4. Règles métier portées depuis Node

- Cycle `PENDING → ACCEPTED/REFUSED → PICKED_UP`, `CANCELLED`, `EXPIRED` —
  transitions concurrentes sûres (`update` conditionnel + transaction).
- Annulation **idempotente first-writer-wins** : raison du 1ᵉʳ déclencheur
  (`MERCHANT_SUSPENDED` ou `OFFER_WITHDRAWN`), pas de 2ᵉ `/release` MS2.
- No-show : incrémente **uniquement** `ACCEPTED → EXPIRED` + `CUSTOMER_NO_SHOW` ;
  seuil **3** (`NO_SHOW_LIMIT`), blocage 7 jours.
- Suspension persistée (`shop_suspensions`) ; retrait suspendu autorisé
  uniquement si `acceptedAt < suspendedAt`.
- Prix serveur MS2 prioritaire ; fenêtre depuis `expiresAt` MS2, fallback
  configurable `DEFAULT_PICKUP_WINDOW_MINUTES=120` (jamais bloquant).
- Events `reservation.*` en **UUIDv5 déterministe**
  (namespace `0f9c8b1e-…`, nom `<type>:<reservationId>`) — voir `docs/events.md`.

## 5. Tests & Docker

```powershell
python manage.py test tests -v 1     # 13 tests (règles + HTTP + interne)
docker compose up -d --build         # api + consumers + expiration + Postgres MS3
```

Le conteneur `api` migre puis lance Gunicorn (`config.wsgi`) et s’enregistre
dans Consul (tags Traefik : `/api/reservations` seulement).
