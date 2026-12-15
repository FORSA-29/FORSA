# MS3 — Service Réservations

**Responsable :** Mokrani May Lydia (`@Lydia-Mokrani`)
**Serveur de déploiement :** S3 — port `3003`
**Base de données :** `forsa_ms3_reservations` (PostgreSQL 16, propre au service)
**Routage Traefik :** `/api/reservations` (les routes `/internal/**` ne sont **jamais** exposées par Traefik)

---

## 1. Rôle du service

MS3 gère le cycle de vie complet d'une réservation :

- création (statut `PENDING`) avec génération d'un code de retrait unique + QR code (data URL) ;
- décisions commerçant : `accept`, `refuse` ;
- validation du retrait : `pickup` par id ou par code scanné/saisi ;
- annulation client ;
- expiration automatique (job toutes les 60 s) ;
- compteur de no-shows, avec restriction ;
- suspension persistée des boutiques ;
- publication des événements `reservation.*` et consommation de `merchant.*` / `offer.*`.

### Machine à états

```
PENDING ──accept──▶ ACCEPTED ──pickup──▶ PICKED_UP
   │                   │
   ├──refuse──▶ REFUSED│
   ├──cancel──▶ CANCELLED ◀──cancel──────┤
   └──expire──▶ EXPIRED ◀──expire────────┘
```

Chaque transition est vérifiée (statut source autorisé, acteur autorisé) puis historisée dans `reservation_status_history`.

---

## 2. Démarrage local

```bash
# depuis services/ms3-reservations
cp .env.example .env          # puis adapter DATABASE_URL, INTERNAL_API_KEY, etc.

npm install                   # (depuis la racine du monorepo : npm install)
npm run prisma:generate
npm run prisma:migrate        # applique les migrations
npm run seed                  # données de démo (idempotent)
npm run dev                   # http://localhost:3003
```

Vérification :

```bash
curl http://localhost:3003/health
# {"status":"UP","service":"ms3-reservations","timestamp":"..."}
```

> `GET /` renvoie aussi un descripteur du service (plus de `Cannot GET /`).

### Variables d'environnement

Voir `.env.example`. Les plus importantes :

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | PostgreSQL **propre à MS3** |
| `JWT_PUBLIC_KEY_PATH` | clé publique MS1 (vérification locale des JWT) |
| `INTERNAL_API_KEY` | secret partagé pour les routes `/internal/**` |
| `MS1_URL`, `MS2_URL` | URLs internes des services |
| `RABBITMQ_URL`, `CONSUL_HOST/PORT` | messagerie + découverte |
| `CORS_ORIGINS` | origines navigateur autorisées (liste séparée par des virgules) |
| `DEFAULT_PICKUP_WINDOW_MINUTES` | fenêtre de retrait de secours (voir §5) |

---

## 3. API publique

Documentation complète : [`openapi.yaml`](./openapi.yaml).
Collection Postman : [`postman/FORSA_MS3_Postman_Collection.json`](./postman/FORSA_MS3_Postman_Collection.json).

### Client (role `CUSTOMER`)

| Méthode | Route | Description |
|---|---|---|
| `POST` | `/api/reservations` | Créer une réservation |
| `GET` | `/api/reservations/mine` | Lister ses réservations (paginé) |
| `GET` | `/api/reservations/:id` | Détail + historique |
| `POST` | `/api/reservations/:id/cancel` | Annuler |

### Commerçant (role `MERCHANT`)

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/reservations/shop` | Réservations de la boutique (paginé) |
| `GET` | `/api/reservations/shop/history` | Historique complet (paginé) |
| `POST` | `/api/reservations/:id/accept` | Accepter |
| `POST` | `/api/reservations/:id/refuse` | Refuser |
| `POST` | `/api/reservations/:id/pickup` | Valider le retrait par id |
| `POST` | `/api/reservations/pickup` | Valider le retrait par code (`{ code }`) |

### Conventions

- Erreurs : `{ "error": { "code", "message", "details" } }`.
- Pagination : `?page=1&limit=20` → `{ items, page, limit, total }`.
- Dates : ISO 8601 UTC.
- `X-Request-Id` propagé par `loggerMiddleware`.

---

## 4. Routes internes (jamais publiques)

Protégées par le header `x-internal-api-key`. Absentes de Traefik.

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/internal/reservations/picked-up` | Feed de backfill des retraits |
| `POST` | `/internal/reservations/:id/republish` | Republier `reservation.picked_up` |

**Pagination stable** : `?limit=N&cursor=<opaque>`. Le curseur encode `base64url("<completedAt ISO>|<reservationId>")`, ce qui évite les doublons/sauts quand plusieurs retraits partagent le même timestamp. La réponse contient `pagination.nextCursor` et `pagination.hasMore`. Un curseur malformé renvoie `400 INVALID_CURSOR`.

```bash
curl -H "x-internal-api-key: $INTERNAL_API_KEY" \
     "http://localhost:3003/internal/reservations/picked-up?limit=50"
```

Sans clé (ou clé invalide) : `403`.

---

## 5. Décisions d'intégration documentées

### Fenêtre de retrait

MS2 n'expose pas encore `GET /internal/offers/:id` (ni `pickupStart`/`pickupEnd`). Pour ne pas bloquer la création :

1. MS3 tente une lecture best-effort de l'offre ;
2. si MS2 répond, sa fenêtre et son prix remportent ;
3. sinon, MS3 utilise une fenêtre de secours **configurable** : `DEFAULT_PICKUP_WINDOW_MINUTES` (défaut 120 min), et journalise l'avertissement.

Aucune création n'est bloquée par l'absence de MS2. À remplacer par la vraie donnée dès que MS2 expose l'endpoint.

### Prix

Si MS2 fournit `discountedPrice`, il est utilisé et remplace la valeur du client. Sinon, MS3 journalise que le prix n'est pas vérifiable et utilise la valeur envoyée (comportement transitoire, à supprimer avec le point ci-dessus).

### Suspension

- `merchant.suspended` : annule les réservations `PENDING`, conserve les `ACCEPTED`.
- `merchant.reactivated` : efface l'état de suspension.
- Le retrait d'une réservation `ACCEPTED` reste possible **uniquement si** `acceptedAt < suspendedAt` (vérification de timestamp, pas seulement du statut).

### No-show

Le compteur n'incrémente **que** pour `ACCEPTED → EXPIRED` avec `CUSTOMER_NO_SHOW`. Une expiration due à une suspension (`MERCHANT_SUSPENDED`) ou à la deadline sans faute client n'incrémente pas. Le seuil de blocage est **3 no-shows** (décision §12.3), configurable via `NO_SHOW_LIMIT` ; le client est ensuite bloqué 7 jours.

### Offres (MS2)

- `offer.hidden` / `offer.rejected` → annule `PENDING` + `ACCEPTED` (`OFFER_WITHDRAWN`).
- `offer.expired` → annule `PENDING` (`OFFER_EXPIRED`).

---

## 6. Événements RabbitMQ

Exchange `forsa.events` (topic), routing key `entity.action`. Enveloppe :

```json
{ "eventId": "uuid", "type": "reservation.created", "occurredAt": "ISO", "payload": { } }
```

`eventId` est **déterministe** : UUIDv5, namespace `0f9c8b1e-2f4a-5b6c-8d7e-1a2b3c4d5e6f`, nom `"<type>:<reservationId>"`. Un republish produit donc le même identifiant → les consommateurs restent idempotents.

**Émis :** `reservation.created`, `reservation.accepted`, `reservation.refused`, `reservation.cancelled`, `reservation.picked_up`, `reservation.expired`.
**Consommés :** `merchant.suspended`, `merchant.reactivated`, `offer.hidden`, `offer.rejected`, `offer.expired`.

Contrat complet : [`docs/events.md`](../../docs/events.md).

---

## 7. Tests

```bash
npm test
```

Couvrent notamment : format des codes, flux de création, fallback MS2, no-show conditionnel, exception de retrait liée à la suspension.

---

## 8. Docker / déploiement S3

```bash
# build depuis la racine (dépend de @forsa/common)
docker build -f services/ms3-reservations/Dockerfile -t forsa/ms3 .

# ou service + sa base :
cd services/ms3-reservations
docker compose up -d --build
```

Le conteneur applique `prisma migrate deploy` puis démarre `dist/index.js`. Le service s'enregistre dans Consul et n'expose via Traefik que `/api/reservations`.

---

## 9. Livrables MS3

- [x] Code du service + schéma Prisma + migrations
- [x] `openapi.yaml`
- [x] `Dockerfile` + `docker-compose.yml`
- [x] `.env.example`
- [x] Script de seed (`npm run seed`)
- [x] Collection Postman
- [x] README
- [x] Tests Jest des règles critiques
- [ ] Preuve de déploiement multi-serveur (S0/S3)
