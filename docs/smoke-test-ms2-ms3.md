# MS2 (Django) <-> MS3 — Smoke test bout-en-bout (RabbitMQ réel)

**Date :** 08/12/2026 · **Broker :** RabbitMQ 3.13 (Docker, `forsa` / `forsa_password`)
**MS2 :** Django `b717b75` (`services/ms2-catalogue-django`, SQLite local, port 3002)
**MS3 :** validé sur **Node** (`feat/ms3-event-contract`, port 3003) **et** sur **Django** (`services/ms3-reservations-django/`, même scénario, **failures=0**)
**Script :** `%TEMP%\opencode\smoke-ms2-ms3.cjs` (Node, `amqplib` + `fetch`, JWT RS256 local avec `iss=forsa-ms1-accounts`)

## Scénario exécuté

1. **Réserve via MS3** (offre A, stock 5) : création qty=2, puis qty=1, accept de la 1ʳᵉ.
2. **Suspension** : publication `merchant.suspended {shopId, merchantId, userId, reason, suspendedAt}` → MS2 cache l’offre → `offer.hidden` → MS3 annule + libère.
3. **Redélivrance** : 2ᵉ `merchant.suspended` → aucun double release.
4. **Expiration** (offre B, boutique séparée) : 1 PENDING + 1 ACCEPTED, publication `offer.expired {offerId, merchantId, shopId}` → MS3 n’annule que la PENDING.

## Résultats

- **Node MS3 :** 23 PASS / 1 différence de sémantique (raison PENDING) — contrat first-writer-wins figé ci-dessous.
- **Django MS3 :** **24 PASS / 0 FAIL** (`failures=0`) sur le même scénario, broker réel. Détails Django spécifiques :
  - `POST /api/reservations` passe par la vue racine : le GET descriptor est public, le POST exige l’auth DRF (claims MS1) — corrigé (`initialize_request`).
  - Topologie DLQ alignée sur les queues existantes Node (`forsa.dlq.exchange` fanout + `forsa.dlq.queue`, sans `x-message-ttl`) pour réutiliser `ms3.*.events` sans `PRECONDITION_FAILED` ; sur broker neuf, le TTL MS2 reste possible.
  - Réponses enveloppées `{data:{...}}` (parité MS2) et `totalPrice` Decimal `"1000.00"`.
  - JWT de test signé avec `iss=forsa-ms1-accounts` (exigé par la vérification Django/MS1).

| # | Contrôle | Résultat |
|---|---|---|
| 1 | MS3 `/health` UP | ✅ |
| 2 | MS2 `/health` 200, DB + RabbitMQ connected | ✅ |
| 3 | `GET /internal/offers/:id` lisible, `ACTIVE`, prix 500 | ✅ |
| 4 | Création MS3 201 (qty=2) | ✅ |
| 5 | Prix serveur prioritaire : client envoie 999 → total = 1000 | ✅ |
| 6 | `pickupEnd == expiresAt` MS2 (pas de fallback 120 min) | ✅ |
| 7 | Stock 5 → 3 après reserve qty=2 | ✅ |
| 8 | `reservedQuantity = 2` | ✅ |
| 9 | Accept commerçant → 204, statut ACCEPTED | ✅ |
| 10 | 2ᵉ réservation PENDING, stock 3 → 2, reserved = 3 | ✅ |
| 11 | MS2 cache l’offre A après `merchant.suspended` | ✅ `HIDDEN` |
| 12 | Réservation ACCEPTED annulée | ✅ |
| 13 | Réservation PENDING annulée | ✅ (raison ci-dessous) |
| 14 | Stock restauré : qty=5, reserved=0 (release appelé) | ✅ |
| 15 | Redélivrance `merchant.suspended` : pas de double release | ✅ qty toujours 5 |
| 16 | Offre B créée/réservée (PENDING + ACCEPTED), stock 5 → 3 | ✅ |
| 17 | `offer.expired` → PENDING annulée `OFFER_EXPIRED` | ✅ |
| 18 | `offer.expired` → ACCEPTED **non** annulée | ✅ reste `ACCEPTED` |
| 19 | Stock B final : qty=4, reserved=1 (seule la PENDING libérée) | ✅ |

### Différence de sémantique : raison de la PENDING annulée (contrat figé)

Le script attendait `cancelReason=OFFER_WITHDRAWN` pour la réservation PENDING de l’offre A. En réel, elle vaut **`MERCHANT_SUSPENDED`** :

- MS3 consomme `merchant.suspended` sur **deux** queues : `ms3.shop.events` (annule les `PENDING` avec `MERCHANT_SUSPENDED`) et `ms3.offer.events` (via `offer.hidden` de MS2, annule `PENDING+ACCEPTED` avec `OFFER_WITHDRAWN`).
- Les deux messages arrivent presque en même temps ; la transition gagnante pour la PENDING est celle du consumer suspension (`updateMany` conditionnel sur le statut courant), donc `MERCHANT_SUSPENDED`.
- **Aucun impact fonctionnel** : réservation bien annulée, stock bien libéré (qty=5, reserved=0), pas de double release. C’est uniquement la raison historisée qui dépend de l’ordre d’arrivée des deux events.

**Décision (MS2 + MS3, 08/12/2026) — contrat :**
> L’annulation d’une réservation est idempotente. La raison enregistrée est celle du **premier** événement déclencheur (`MERCHANT_SUSPENDED` ou `OFFER_WITHDRAWN`) ; les événements suivants ne la modifient pas. Les deux valeurs sont valides.

**Garantie côté MS3 (déjà en place, vérifiée dans le code) :**
- `changeStatus` fait un `updateMany({ where: { id, status: current } })` dans une transaction Prisma ; si un autre consumer a déjà annulé la réservation, `count !== 1` → abort, **aucune réécriture** du statut ni de la raison, **aucun 2ᵉ release** MS2.
- Le release MS2 n’est appelé qu’après une transition réussie (une seule fois par réservation).
- Donc « première annulation gagne » est structurel, pas seulement observé.

**Assertion recommandée pour les tests :** `reason ∈ {MERCHANT_SUSPENDED, OFFER_WITHDRAWN}` + exactement un appel à `/release`, plutôt qu’une raison fixe. Si un reporting a besoin d’une raison canonique, la dériver à la lecture (priorité `MERCHANT_SUSPENDED`) sans toucher au flux d’annulation.

Aucun changement nécessaire côté MS2. À reporter dans `docs/events.md` (règle d’idempotence d’annulation).

## Preuves

- Logs MS3 : `reservation.created/accepted/cancelled` publiés sur `forsa.events` (eventIds déterministes), consumers `ms3.shop.events` + `ms3.offer.events` actifs.
- Logs MS2 consumers : queues `ms2.merchant.events, ms2.shop.events, ms2.offer.verified, ms2.reservation.events` actives ; publisher connecté.
- RabbitMQ management UI : http://localhost:15672 (queues à 0 message après traitement).

## Rejouer le test

```powershell
# 1) RabbitMQ réel
docker run -d --name forsa-smoke-rabbit -p 5672:5672 -p 15672:15672 `
  -e RABBITMQ_DEFAULT_USER=forsa -e RABBITMQ_DEFAULT_PASS=forsa_password `
  rabbitmq:3.13-management-alpine

# 2) MS2 Django (SQLite) — worktree origin/feature/ms2-catalogue
cd services/ms2-catalogue-django   # .env : DATABASE_URL=sqlite:///db.sqlite3, RABBITMQ_URL=amqp://forsa:forsa_password@localhost:5672, CONSUL_ENABLED=false
python -m venv .venv; .venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python manage.py migrate --run-syncdb
.venv\Scripts\python smoke_seed.py
.venv\Scripts\python manage.py runserver 127.0.0.1:3002 --noreload   # terminal 1
.venv\Scripts\python manage.py run_consumers                         # terminal 2

# 3) MS3 sur le même broker
cd services/ms3-reservations
$env:RABBITMQ_URL='amqp://forsa:forsa_password@localhost:5672'; $env:MS2_URL='http://localhost:3002'; npm run dev

# 4) Scénario
node $env:TEMP\opencode\smoke-ms2-ms3.cjs
```
