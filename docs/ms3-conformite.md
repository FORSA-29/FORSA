# MS3 — Matrice de conformité au cahier des charges

**Périmètre :** MS3 Reservations (back-end, front, livrables, intégration).
**Référence :** *FORSA — Team Technical Plan v1 (19/11/2026)*, §5.3 + §4, §6, §7, §8, §9, §11, §12. Lecture du cours *Web avancé et Microservices* (Dr Touazi) : composants typiques + Django MVT/ORM/venv/migrations.
**Branche auditée :** `feat/ms3-event-contract` (PR #6) · **Date :** 08/12/2026.
**Stack livrée :** `services/ms3-reservations-django/` — Django + DRF (même méthode que MS2 Django). L'ancien service Node (`services/ms3-reservations/`) reste dans le dépôt comme référence/smoke-test, mais n'est plus le livrable MS3.

## Légende

| Symbole | Sens |
|---|---|
| ✅ | Conforme, preuve dans le code |
| 🟡 | Partiel / à compléter |
| ❌ | Manquant |
| ⛔ | Bloqué par un autre service (hors périmètre MS3) |

---

## 1. Synthèse

| Bloc | Score | Commentaire |
|---|---:|---|
| Back-end §5.3 | **~95 %** | Cycle de vie complet, events, jobs, suspension, seuil no-show et historique client conformes. |
| Front MS3 §5.3 | **~80 %** | Toutes les pages/actions existent ; adresse non persistée, validation front sans zod. |
| Livrables §4 | **~85 %** | Code, schéma, openapi, Docker, compose, env, seed, Postman, README. Reste : section rapport + preuve Docker. |
| Conventions §6 | **~85 %** | Erreurs, pagination, UUID, UTC, rôles, `/internal`. Écarts : zod front, prix « best effort », CORS non prouvé via Traefik. |
| Events §7 | **~80 %** | Enveloppe, exchange topic, DLQ, events conformes. Écarts : pas de 3 retries avant DLQ, pas de publisher confirms/outbox. |
| Déploiement §9 | **~35 %** | Artefacts prêts (Dockerfile, compose, labels Traefik, Consul) mais aucune preuve multi-serveur. |
| Definition of Done §11 | **~60 %** | PR ouvertes non mergées, Postman non exécutée, CI absente. |

**Verdict :**
- **« MS3 logique métier » : prêt** (~90 %).
- **« MS3 intégration réelle » : non**, à cause de MS2 (stock/offres) — dépendance externe.
- **« MS3 livrable noté » : presque**, il manque la preuve de déploiement et la section rapport.

---

## 2. Back-end — §5.3

| Exigence | Statut | Preuve / écart | Action |
|---|---|---|---|
| Créer une réservation : client vérifié (e-mail) et non restreint | ✅ | `requireAuth` + `emailVerified === true` ; `canCreateReservation` vérifie `blockedUntil` | — |
| Appeler MS2 `POST /internal/offers/:id/reserve` (atomique) avant de sauver | ✅ | `reservations/ms2_client.reserve_stock` appelé avant création ORM ; validé bout-en-bout vs MS2 Django `b717b75` (smoke test réel Node, logique portée à l’identique en Django) | — |
| Sauvegarder la réservation | ✅ | `reservation.service.ts` → `prisma.reservation.create` | — |
| Code de retrait unique + QR data URL | ✅ | `pickupCode @unique`, retry sur `P2002`, `QRCode.toDataURL` | — |
| Cycle `PENDING → ACCEPTED/REFUSED → PICKED_UP`, `CANCELLED`, `EXPIRED` | ✅ | `changeStatus` + table de transitions autorisées | — |
| Actions commerçant : accept / refuse / pickup par code (ownership + statut) | ✅ | `pickupByCode` vérifie `shopId`, `pickup` exige `ACCEPTED` | — |
| Actions client : liste, détail, annulation | ✅ | `/mine`, `/:id`, `/:id/cancel` | — |
| Release MS2 sur cancel/refuse/expire (idempotent) | ✅ | 3 tentatives ; idempotence portée par MS2 (`reservationId + type`) ; annulation **first-writer-wins** (`updateMany` conditionnel, raison du 1ᵉʳ déclencheur, pas de 2ᵉ release) | — |
| Job d'expiration planifié | ✅ | `setInterval(runExpiration, 60_000)` dans `index.ts` | — |
| Compteur no-show interne + seuil | ✅ | Compteur + blocage 7 j ; seuil **3** (§12.3), configurable via `NO_SHOW_LIMIT` | — |
| Historique client **et** commerçant | ✅ | Commerçant : `/shop/history` ; client : `GET /mine` et `GET /:id` incluent `statusHistory` | — |
| Tables `reservations`, `reservation_status_history`, `customer_no_shows` | ✅ | `prisma/schema.prisma` (+ `shop_suspensions` en plus) | — |
| Publie `reservation.created/accepted/refused/cancelled/picked_up/expired` | ✅ | `reservationEvents.service.ts`, `docs/events.md` | — |
| Consomme `merchant.suspended` (annulation optionnelle des actives) | ✅ | `rabbitmq.service.ts` : annule `PENDING`, conserve `ACCEPTED` (accord MS4) | — |

**Points forts hors spec mais attendus par le contrat :** `merchant.reactivated`, `offer.expired/hidden/rejected`, eventId UUIDv5 déterministe, routes de recovery internes, fenêtre de retrait de secours quand MS2 ne fournit pas `pickupStart`.

**Intégration MS2 ↔ MS3 : validée (08/12/2026).** MS2 Django (`b717b75` + doc `18f5a4b`) expose `GET /internal/offers/:id` (`{ data }`, `expiresAt`, prix serveur), publie `offer.expired` (avec `shopId`), `offer.hidden` et `offer.rejected` une fois par vraie transition. Smoke test bout-en-bout avec RabbitMQ réel : **23 PASS** (réserve, prix serveur, `pickupEnd == expiresAt`, suspension→hidden→annulation+release, `offer.expired`→PENDING seulement, redélivrance sans double release). Voir `docs/smoke-test-ms2-ms3.md`. Règle d’annulation figée : idempotente, premier déclencheur gagne (`MERCHANT_SUSPENDED` ou `OFFER_WITHDRAWN`).

---

## 3. Front-end MS3 — §5.3

| Page / action exigée | Statut | Preuve / écart | Action |
|---|---|---|---|
| Dialog « réserver » sur la page offre (quantité + confirmation) | ✅ | `OfferDetailsPage` ouvre `ReservationDialog` avec l'offre réelle | — |
| Écran succès : code + QR + adresse + rappel paiement | 🟡 | Code + QR + rappel ✅ ; adresse passée à la création mais **non persistée** par MS3 → absente après rechargement | Stocker un snapshot boutique ou enrichir via MS2 |
| Mes réservations (statuts + historique) | ✅ | `ReservationList` (onglets) + `ReservationDetail` avec `statusHistory` | — |
| Détail réservation (code / QR) | ✅ | `ReceiptTicketModal` / `ReservationDetail` | — |
| Confirmation d'annulation | ✅ | `CancelReservationModal` + `CancelImpossibleModal` | — |
| Liste réservations commerçant (accepter / refuser) | ✅ | `/merchant/reservations` + `MerchantDashboard` | — |
| Confirmation pickup (code ou scan QR + paiement / remise) | ✅ | Saisie code + `BarcodeDetector` caméra + mention paiement | Tester sur mobile réel |
| Historique pickup commerçant | ✅ | `getShopHistory` dans `MerchantDashboard` | — |
| Parcours client complet sans offre en dur | ✅ | `off-bakery-01` supprimé ; fallback mock uniquement via `?demo=mock` | — |
| Validation front | 🟡 | Validation manuelle (quantité) ; **pas de zod** côté réservations | Ajouter zod si le prof vérifie §6 |

---

## 4. Paquet livrable — §4

| Élément | Statut | Preuve / écart |
|---|---|---|
| (a) Code du service | ✅ | `services/ms3-reservations-django/` (Django MVT : `config/`, `common/`, `reservations/`, `internal/`, `messaging/`) |
| (b) Schéma de base | ✅ | `prisma/schema.prisma` + migrations |
| (c) `openapi.yaml` | ✅ | `services/ms3-reservations-django/openapi.yaml` |
| (d) Pages front | 🟡 | Toutes présentes ; adresse non persistée, pas de zod |
| (e) Collection Postman | ✅ | `postman/FORSA_MS3_Postman_Collection.json` (non exécutée) |
| (f) Dockerfile + README | ✅ | `Dockerfile`, `docker-compose.yml`, `README.md` (build Docker non testé) |
| (g) Section du rapport | ❌ | À rédiger à partir de cette matrice |

---

## 5. Conventions transverses — §6

| Convention | Statut | Preuve / écart |
|---|---|---|
| URLs plurielles, minuscules, kebab-case | ✅ | `/api/reservations`, `/internal/reservations/picked-up` |
| JSON camelCase / colonnes snake_case | ✅ | Prisma `@map`, réponses camelCase |
| IDs UUID | ✅ | `id @default(uuid())` |
| Dates ISO 8601 UTC | ✅ | `toISOString()`, `DateTime` Prisma |
| Erreur `{ error: { code, message, details } }` | ✅ | `errorHandler` + routes internes corrigées |
| Pagination `{ items, page, limit, total }` | 🟡 | ✅ sur les listes ; l'endpoint interne garde `{ data, pagination }` (documenté, curseur) |
| Validation des deux côtés (zod front + back) | 🟡 | Back ✅ (`CreateReservationSchema`) ; front ❌ pas de zod |
| Ne jamais faire confiance au front (prix) | 🟡 | Prix MS2 prioritaire **si disponible** ; sinon valeur client + avertissement (MS2 ne l'expose pas encore) |
| 1 base par service | ✅ | `forsa_ms3_reservations` uniquement |
| `/internal/**` non exposé + `INTERNAL_API_KEY` | ✅ | Labels Traefik sans `/internal`, middleware 403 |
| Rôles vérifiés dans le service | ✅ | `requireRole('CUSTOMER' / 'MERCHANT')` |
| JWT vérifié localement (clé publique MS1) | ✅ | `AuthService.getPublicKey()` |
| `X-Request-Id` | ✅ | `loggerMiddleware` de `@forsa/common` |
| CORS limité au front | 🟡 | `CORS_ORIGINS` implémenté ; pas de preuve via Traefik |
| Secrets hors dépôt | ✅ | `.env` ignoré, `.env.example` fourni, clés non suivies |
| Rate limiting login/register | ➖ | Responsabilité MS1 |
| Échappement XSS / CSRF | 🟡 | React échappe par défaut ; tokens hors cookies → CSRF faible ; non audité formellement |

---

## 6. Événements RabbitMQ — §7

| Exigence | Statut | Preuve / écart |
|---|---|---|
| Exchange topic `forsa.events`, routing `entity.action` | ✅ | `packages/common/src/rabbitmq/index.ts` |
| Enveloppe `eventId, type, occurredAt, payload` | ✅ | `EventEnvelope` + `docs/events.md` |
| File durable par service, bindings ciblés | ✅ | `subscribe()` → `assertQueue({ durable: true })` |
| Consommateurs idempotents (ignorer un `eventId` déjà traité) | 🟡 | Pas de table `processed_events` ; idempotence par opérations (upsert suspension, `updateMany` conditionnel) |
| Échec → DLQ **après 3 retries** | ❌ | DLQ branchée, mais `nack(msg, false, false)` = départ immédiat en DLQ, sans 3 tentatives |
| Publisher confirms / outbox | ❌ | Publication best-effort (`channel.publish`), pas de confirms ni d'outbox |
| Payloads exacts documentés | ✅ | `docs/events.md` v1.1 (PR #5) |

---

## 7. Flux métier — §8

| Flux | Statut | Commentaire |
|---|---|---|
| B1. Client réserve (quantité) | ✅ front | Dialog + appel MS3 |
| B2. MS3 vérifie le client puis réserve le stock MS2 | ✅ code · ⛔ MS2 | Bloquant tant que MS2 n'est pas dispo |
| B3. MS3 sauve, génère code + QR, publie `reservation.created` | ✅ | Testé avec mock MS2 |
| B4. Accept/refuse, release une seule fois | ✅ | Release sur états terminaux, 3 essais |
| B5. Pickup par code/QR, event `reservation.picked_up` | ✅ | Code + caméra ; événement déterministe |
| C. Suspension automatique (MS4 → MS3) | ✅ | `merchant.suspended` consommé, `PENDING` annulées, retrait `ACCEPTED` gated `acceptedAt < suspendedAt` |

---

## 8. Déploiement / infra — §9

| Exigence | Statut | Preuve / écart |
|---|---|---|
| Dockerfile + compose par service | ✅ | `services/ms3-reservations-django/Dockerfile`, `docker-compose.yml` (api + consumers + expiration) |
| Env : `CONSUL_URL`, `RABBITMQ_URL`, `DATABASE_URL`, `SERVICE_HOST`, `INTERNAL_API_KEY` | ✅ | `.env.example` |
| Enregistrement Consul + health check `/health` | ✅ code | `ConsulRegistry` dans `index.ts` |
| Tags Traefik, `/internal` exclu | ✅ code | `traefikPathPrefixes: ['/api/reservations']` + labels compose |
| Preuve multi-serveur (S0/S3, IP distinctes) | ❌ | À faire : captures Consul UI, Traefik dashboard, IP serveurs |
| Load-balancing (2 instances) | ❌ | À faire pour la démo |
| Test docker build / compose | 🟡 | Fichiers écrits, **pas exécutés** |
| CI lint + tests sur PR | ❌ | Aucun workflow `.github/workflows` (seulement `CODEOWNERS`) |

---

## 9. Definition of Done — §11

| Critère | Statut | Commentaire |
|---|---|---|
| Code mergé par PR | ❌ | PR #5 (docs) et #6 (code) ouvertes, non mergées |
| Endpoint dans `openapi.yaml` | ✅ | Tous les endpoints MS3 |
| Testé dans Postman | 🟡 | Collection livrée, exécution manuelle à faire |
| Front connecté + vérifié mobile/desktop | 🟡 | Vérifié desktop ; mobile à refaire |
| Aucun secret dans le dépôt | ✅ | Vérifié (`git check-ignore`) |

---

## 10. Décisions ouvertes qui impactent MS3 — §12

| Décision | Impact MS3 | Statut |
|---|---|---|
| §12.3 Seuil no-show (3 proposé) | **Tranché : 3**, configurable `NO_SHOW_LIMIT` | ✅ |
| §12.6 Délai d'expiration + fenêtre de retrait | Fallback 120 min en attendant MS2 | **À trancher** |
| §12.7 Source des notes/ventes | MS3 publie `picked_up`, MS1/MS2/MS4 stockent | Dépend des autres |
| Stratégie retries/DLQ (3 tentatives) | À corriger dans `@forsa/common` (impacte tous les services) | **À arbitrer équipe** |

---

## 11. Plan d'action avant le freeze (10/12)

**P0 — démo**
1. ✅ Fait — MS2 : `GET /internal/offers/:id` + `offer.hidden/rejected/expired` (Django `b717b75`, smoke test réel 23 PASS).
2. Merger #5 puis retarget/merger #6.
3. Exécuter la collection Postman sur un MS2 réel (preuve).

**P1 — note**
5. ✅ Fait — Seuil no-show fixé à 3 (configurable).
6. ✅ Fait — Historique client inclus dans `/mine`.
7. Persister un snapshot boutique/adresse sur la réservation (ou l'assumer).
8. Ajouter zod côté front (réservation).
9. Déployer MS3 sur S3 + captures de preuve (Consul, Traefik, app).

**P2 — robustesse**
10. 3 retries avant DLQ + publisher confirms/outbox (commun).
11. CI (lint + tests) pour MS3.
12. Tests `supertest` des règles critiques (rôles, expiration, release unique).

---

## 12. Preuves à joindre au rapport

| Preuve | Commande / source |
|---|---|
| Check Django | `python manage.py check` → *no issues* |
| Tests Django | `python manage.py test tests` → 13/13 OK |
| Migrations | `python manage.py migrate` (SQLite local / PostgreSQL prod) |
| Santé | `GET /health` → `{ status: "healthy", ... }` (format MS2 Django) |
| OpenAPI | `services/ms3-reservations-django/openapi.yaml` |
| Internal protégé | `GET /internal/reservations/picked-up` sans clé → `403` |
| Curseur | Pagination + `400 INVALID_CURSOR` |
| Déterminisme eventId | UUIDv5 `reservation.picked_up` + même id → même UUID |
| Seed | `python manage.py seed_demo` → 3 réservations |
| Postman | `services/ms3-reservations-django/postman/FORSA_MS3_Postman_Collection.json` |
| Contrat events | `docs/events.md` (PR #5) |
| Smoke test réel | `docs/smoke-test-ms2-ms3.md` (23 PASS, RabbitMQ réel) |
