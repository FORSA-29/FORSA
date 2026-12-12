# Rapport technique — FORSA (Projet WAMS 2026)

**Établissement :** UMBB — Faculté des Sciences, Département d'Informatique
**Module :** WAMS — ING4 GL, Semestre 7
**Projet :** Pipeline microservices complet — plateforme solidaire anti-gaspillage alimentaire
**Branche de référence :** `devops`
**Date :** 12 décembre 2026

---

## 1. Contexte et problématique

Chaque jour, les commerces alimentaires (boulangeries, épiceries, restaurants) jettent
des invendus encore consommables. FORSA met en relation ces commerces avec des clients
proches pour vendre ces invendus à prix réduit, avec un retrait en fin de journée.

**Problématique :** comment coordonner, en temps réel et de façon fiable, un catalogue
d'offres à stock limité, des réservations concurrentes et une confirmation de retrait,
sans survente ni double retrait ?

**Réponse architecturale :** découpage en microservices autonomes (comptes, catalogue,
réservations), un émetteur d'identité unique, une communication asynchrone par événements
pour la cohérence du stock, et une découverte de services dynamique.

---

## 2. Architecture

### 2.1 Vue d'ensemble

```
                    ┌──────────────────────────────┐
                    │  Navigateur (SPA React/Vite) │
                    └───────────────┬──────────────┘
                                    │ /api/*  /media/*
                    ┌───────────────▼──────────────┐
                    │  Traefik v3 (frontal, :80)   │
                    │  provider = consulcatalog    │
                    └───┬───────────┬───────────┬──┘
                        │           │           │
              ┌─────────▼──┐  ┌─────▼──────┐  ┌─▼────────────┐
              │ MS1 Comptes│  │ MS2 Catalogue│ │ MS3 Réservations│
              │  Django    │  │  Django      │ │  Django         │
              │  :3001     │  │  :3002       │ │  :3003          │
              └─────┬──────┘  └──────┬───────┘ └──────┬──────────┘
                    │                │                │
              ┌─────▼──────┐  ┌──────▼───────┐  ┌─────▼──────────┐
              │ PostgreSQL │  │ PostgreSQL   │  │ PostgreSQL     │
              │ forsa_     │  │ forsa_       │  │ forsa_         │
              │ accounts   │  │ catalogue    │  │ reservations   │
              └────────────┘  └──────────────┘  └────────────────┘
                    │                │                │
                    └────────┬───────┴────────┬───────┘
                    ┌────────▼───────┐  ┌─────▼─────────┐
                    │ RabbitMQ (:5672)│  │ Consul (:8500)│
                    │ exchange + DLX  │  │ registry      │
                    └─────────────────┘  └───────────────┘
```

### 2.2 Nœuds de déploiement

| Nœud | Fichier Compose | Contenu | Ports publiés |
|---|---|---|---|
| **S0 — Infra** | `infra/nodes/node-infra.yml` | Consul, RabbitMQ, Traefik | 80, 8080, 8500, 8600/udp, 5672, 15672 |
| **S1 — MS1** | `infra/nodes/node-ms1.yml` | `ms1-accounts-1/2` + PostgreSQL | 3001, 3012 (2ᵉ instance) |
| **S2 — MS2** | `infra/nodes/node-ms2.yml` | API, consumers, expiration + PostgreSQL | 3002 |
| **S3 — MS3** | `infra/nodes/node-ms3.yml` | API, consumers, expiration + PostgreSQL | 3003 |
| **S4 — UI** | `infra/nodes/node-frontend.yml` | Build Vite + nginx | 8081 |

Le réseau Docker externe `forsa-network` est créé par le nœud infra et rejoint par tous
les autres. Les workers RabbitMQ ne s'enregistrent pas dans Consul (`CONSUL_ENABLED=false`) :
seules les APIs sont routées par Traefik.

### 2.3 Choix technologiques

| Brique | Choix | Justification |
|---|---|---|
| APIs | Django 5.2 + DRF | ORM productif, permissions déclaratives, MVT respecté pour la couche métier |
| Auth | MS1 + JWT RS256 (PyJWT) | émetteur unique, clé privée non partagée, vérification stateless |
| Base | PostgreSQL 16, une base par service | isolation des données, indépendance de déploiement |
| Async | RabbitMQ + pika | contrat d'événements explicite, retry/DLQ |
| Découverte | Consul | enregistrement automatique + health checks |
| Frontal | Traefik v3 (`consulcatalog`) | routage dynamique sans redémarrage |
| UI | React 19 + Vite + Tailwind | SPA consommant exclusivement les APIs |
| Conteneurs | Docker / Docker Compose | un fichier par nœud, déploiement multi-serveurs |

---

## 3. Contrats d'API

### 3.1 MS1 — Comptes & boutiques (`:3001`)

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/api/auth/register` | inscription client/commerçant |
| POST | `/api/auth/login` | login e-mail + mot de passe |
| POST | `/api/auth/refresh` | rotation du refresh token |
| POST | `/api/auth/logout` | révocation |
| GET | `/api/auth/public-key`, `/api/auth/jwks` | clé publique RS256 |
| POST | `/api/auth/google` | connexion Google (comptes existants uniquement) |
| POST | `/api/auth/telegram/start`, `/api/auth/telegram/confirm` | login Telegram |
| POST | `/api/auth/recovery/start`, `/confirm` | récupération de compte |
| POST | `/api/auth/switch-mode` | bascule client ↔ commerçant |
| GET/PATCH | `/api/users/me` | profil |
| POST | `/api/users/me/phone/add`, `/phone/change/*` | ajout / changement de téléphone |
| POST | `/api/users/me/email/*` | ajout et vérification d'e-mail |
| GET/POST | `/api/shops`, `/api/shops/me` | boutiques du commerçant |
| POST | `/api/shops/{id}/submit`, `/documents` | soumission et pièces justificatives |
| GET | `/health` | sonde |

### 3.2 MS2 — Catalogue (`:3002`)

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/api/categories` | catégories (clé d'icône, pas d'emoji brut) |
| GET/POST | `/api/offers` | recherche filtrée / création |
| GET/PATCH/DELETE | `/api/offers/{id}` | détail, édition, suppression |
| GET | `/api/offers/mine` | offres du commerçant |
| POST | `/api/offers/{id}/photos`, `/date-photo` | images |
| POST | `/api/offers/{id}/submit`, `/withdraw` | cycle de modération |
| POST | `/api/offers/{id}/stock-adjustment` | ajustement de stock |
| GET | `/api/merchant/dashboard` | agrégats marchand |
| POST | `/internal/offers/{id}/reserve`, `/release`, `/pickup` | stock inter-services (clé interne) |
| GET | `/internal/offers/{id}` | lecture inter-services |
| GET | `/health`, `/health/live`, `/health/ready` | sondes |

### 3.3 MS3 — Réservations (`:3003`)

| Méthode | Route | Rôle |
|---|---|---|
| GET/POST | `/api/reservations` | descripteur / création |
| GET | `/api/reservations/mine` | réservations du client |
| GET | `/api/reservations/shop` | réservations de la boutique |
| GET | `/api/reservations/shop/history` | historique des retraits |
| POST | `/api/reservations/pickup` | retrait par code |
| POST | `/api/reservations/{id}/accept`, `/refuse`, `/cancel` | cycle de vie |
| POST | `/api/reservations/{id}/pickup` | retrait par identifiant |
| GET | `/internal/reservations/picked-up` | reprise après panne |
| POST | `/internal/reservations/{id}/republish` | ré-émission d'événement |

Codes de retrait au format `FRS-XXXX`, générés côté serveur, uniques par réservation.

---

## 4. Modèle de données (résumé)

- **MS1** : `User` (AbstractBaseUser + PermissionsMixin, `USERNAME_FIELD=email`),
  `UserPreference`, `PhoneVerification`, `SocialAccount`, `AuditLog`, `Shop`,
  `ShopDocument`. Rôles synchronisés en **Groupes Django** (`CUSTOMER`, `MERCHANT`, `ADMIN`).
- **MS2** : `Category`, `Offer` (prix, prix d'origine, stock, fenêtre de retrait, statut),
  `OfferPhoto`, `ShopProjection` (projection locale alimentée par les événements MS1).
- **MS3** : `Reservation` (client, boutique, offre, quantité, montant, statut, code,
  échéance), `ReservationItem`, `Outbox`/événements de reprise.

Aucune clé étrangère inter-base : les services partagent des **identifiants** et des
**projections** mises à jour par événements.

---

## 5. Sécurité

1. **Émetteur unique** : MS1 signe les JWT en RS256 (`kid` dans l'en-tête, `iss`,
   `exp`, `nbf`). Les autres services récupèrent la clé publique
   (`MS1_PUBLIC_KEY_URL`) et la mettent en cache avec rafraîchissement en cas de rotation.
2. **Algorithmes épinglés** : `HS256`, `none` et les jetons sans `kid` sont rejetés.
3. **Permissions par service** : `IsAuthenticated` par défaut (DRF), `IsAdmin` sur les
   routes d'administration, `AllowAny` explicite sur les routes publiques.
4. **Appels inter-services** : en-tête `X-Internal-Api-Key` **et** JWT utilisateur ;
   les routes `/internal/*` ne sont jamais exposées par Traefik.
5. **Vérification d'e-mail non bloquante** : un compte existant peut se connecter
   (e-mail, téléphone, Telegram) même sans e-mail vérifié ; l'invite de vérification
   est présentée dans le profil.
6. **Google** : la connexion ne crée jamais de compte. E-mail inconnu → `404
   ACCOUNT_NOT_FOUND` ; e-mail non vérifié → `403 EMAIL_NOT_VERIFIED` ; compte lié →
   connexion ; compte existant non lié → `409 ACCOUNT_EXISTS`.
7. **Téléphone** : numéro unique. Ajout sans numéro courant → aucune demande de code
   sur Telegram ; changement → code sur l'ancien numéro, puis confirmation Telegram
   du nouveau.
8. **Rate limiting** Traefik sur `/api/auth/telegram/start` (10/min) et
   `/api/auth/recovery/start` (5/min).
9. **CORS** restreint aux origines de développement et de production déclarées.

---

## 6. Communication asynchrone

| Événement | Producteur | Consommateur | Effet |
|---|---|---|---|
| `shop.created` / `shop.updated` / `shop.status_changed` | MS1 | MS2 | projection boutique, coordonnées (`locationCleared`) |
| `shop.rating_updated` | MS4 (prévu) | MS2 | note moyenne, sans toucher `salesCount` |
| `offer.created` / `updated` / `date_verified` / `stock_updated` / `sold_out` | MS2 | MS3 | disponibilité et fenêtre de retrait |
| `reservation.created` / `accepted` / `refused` / `cancelled` / `picked_up` / `expired` | MS3 | MS2 | réservation ou consommation de stock, `sales_count` |
| `account.status.changed`, `merchant.*` | MS1 / MS4 | MS2, MS3, MS5 | suspension / réactivation |

**Fiabilité :**

- queues **durables**, exchange direct + **DLX** (`*.dlq`) ;
- accusé de réception manuel (`basic_ack` / `basic_nack`) ;
- **retry compté** via `x-retry-count`, **3 tentatives** puis publication en DLQ
  (`RABBITMQ_CONSUMER_MAX_ATTEMPTS=3`) ;
- `X-Request-Id` propagé de la requête HTTP jusqu'aux appels inter-services ;
- consommateurs lancés comme **commandes Django** dans des conteneurs dédiés
  (`run_consumers`, `expire_offers`, `expire_reservations`).

Le stock est ainsi protégé contre la survente : MS3 réserve avant de confirmer, et MS2
ne décrémente qu'à la consommation effective (retrait) ou à l'expiration.

---

## 7. Frontend

- **Stack** : React 19, React Router 7, Vite, Tailwind 4.
- **Organisation** : `src/features/<domaine>` (auth, catalogue, réservations, profil,
  réglages, notifications, merchant), `src/components/ui` (design system), `src/contexts`
  (auth, panier, localisation, notifications), `src/lib` (client HTTP, `authFetch`).
- **Design system FORSA** : jeu d'icônes unique `DsIcons.tsx` (~70 icônes 24×24,
  `currentColor`, trait 1.8) + 32 SVG dans `assets/icons/ds` ; aucun autre jeu d'icônes
  n'est importé. Tokens communs : conteneur `max-w-[1120px]`, gouttière
  `px-4 sm:px-8 pt-[30px] pb-[40px]`, titre `26px/30px` bold.
- **Données réelles uniquement** : aucune valeur codée en dur ; les mocks éventuels sont
  limités au développement (`VITE_CATALOGUE_MOCKS`, `import.meta.env.DEV`).
- **Parcours client** : accueil → recherche/filtres → fiche offre → panier →
  confirmation (une réservation MS3 par article) → mes réservations → justificatif de
  retrait (code + QR).
- **Parcours marchand** : tableau de bord → mes offres → création/édition → réservations
  (accepter / refuser) → retrait par QR ou code → historique.
- **Géolocalisation** : `getCurrentPositionRobust()` tente une position basse précision
  (15 s) puis haute précision (20 s) ; un refus explicite affiche une aide en français
  au lieu d'une ville inventée.

---

## 8. Déploiement

### 8.1 Prérequis

- Docker Engine ≥ 24 et Docker Compose v2 ;
- réseau externe `forsa-network` ;
- un fichier `infra/.env` renseigné à partir de `infra/.env.example` ;
- pour le multi-serveurs : une adresse IP routable par machine (`SERVICE_ADDRESS`),
  et `CONSUL_HOST` / `RABBITMQ_URL` pointant vers S0.

### 8.2 Ordre de démarrage

```bash
# S0 — infrastructure (crée forsa-network)
docker compose -f infra/nodes/node-infra.yml up -d

# S1, S2, S3 — sur leurs machines respectives
docker compose -f infra/nodes/node-ms1.yml up -d --build
docker compose -f infra/nodes/node-ms2.yml up -d --build
docker compose -f infra/nodes/node-ms3.yml up -d --build

# S4 — interface
docker compose -f infra/nodes/node-frontend.yml up -d --build
# → http://<S4>:8081
```

### 8.3 Vérifications

```bash
# Santé des APIs
curl -i http://<S1>:3001/health
curl -i http://<S2>:3002/health/ready
curl -i http://<S3>:3003/health/ready

# Enregistrement Consul
curl http://<S0>:8500/v1/catalog/services

# Routage Traefik
curl -i http://<S0>/api/categories

# Files RabbitMQ
# UI : http://<S0>:15672
```

**Image frontend validée le 12/12 :** `docker build -f frontend/Dockerfile .` construit
l'image `forsa-frontend` (Vite + nginx) ; lancée sur `forsa-network`, elle sert la SPA
(`/` → 200), sa sonde (`/healthz` → 200) et relaie `/api/categories` vers Traefik → MS2
(200). Sur un nœud séparé, `TRAEFIK_UPSTREAM=10.0.0.10:80` configure le relais.

**Preuve multi-serveurs :** protocole détaillé dans `docs/preuves/multi-serveurs.md`,
collecte automatisée via `infra/scripts/collect-node-proof.sh` (par nœud) et
`infra/scripts/verify-multi-node.sh` (depuis S0).

### 8.4 Variables sensibles

`DJANGO_SECRET_KEY`, `MS1_JWT_PRIVATE_KEY`, `MS2_POSTGRES_PASSWORD`,
`MS3_POSTGRES_PASSWORD`, `RABBITMQ_USER/PASSWORD`, `TELEGRAM_BOT_TOKEN`,
`GOOGLE_CLIENT_ID/SECRET`. Aucune de ces valeurs n'est versionnée : `infra/.env` est
ignoré par Git et `infra/.env.example` ne contient que des placeholders `CHANGE_ME`.

---

## 9. Tests et validation

| Suite | Commande | Résultat |
|---|---|---|
| MS1 | `python manage.py test` (conteneur) | **24 tests OK** |
| MS2 | `python manage.py test` | **262 tests OK** (1 ignoré) |
| MS3 | `python manage.py test` | **18 tests OK** |
| Frontend | `npm run build` | compilation TypeScript + Vite OK |

Couverture fonctionnelle des tests : contrats d'API, authentification RS256 (clé
tournante, algorithmes interdits), permissions par rôle, consommateurs RabbitMQ
(idempotence, retry, DLQ), réservation/stock, expiration, seed et configuration Consul.

**Vérifications manuelles effectuées :** parcours client complet, parcours marchand
complet (acceptation, retrait par QR/code, historique), affichage avec données réelles
MS1/MS2/MS3, cohérence des marges et titres sur 18 pages, absence d'erreur console.

---

## 10. Limites et évolutions

| Limite | État | Évolution |
|---|---|---|
| Preuve de déploiement multi-serveurs | architecture prête, démo locale mono-machine | déployer sur 3–4 VM et versionner les captures |
| MS4 (avis/notes) | absent | les événements `shop.rating_updated` sont déjà consommés par MS2 |
| MS5 (notifications) | version Django en cours, non intégrée | intégration après stabilisation ; profil Compose `ms5` déjà prévu |
| Load balancing MS1 | 2 instances déclarées, 2ᵉ arrêtée en local | activer `MS1_2_PUBLISHED_PORT=3012` sur S1 |
| Frontend en développement | Vite pour la démo | image nginx de production fournie et testée (`frontend/Dockerfile`) |

---

## 11. Annexes

### 11.1 Comptes de démonstration (`seed_demo`)

| Compte | Mot de passe | Rôle |
|---|---|---|
| `client1@forsa.dz` | `Forsa2026!` | client |
| `larose@forsa.dz` | `Forsa2026!` | client + commerçant (boutique validée) |
| `admin@forsa.dz` | `Admin1234!` | administrateur |

### 11.2 Documents liés

- `docs/events.md` — contrat d'événements
- `docs/auth-contract.md` — contrat d'authentification
- `docs/integration-matrix.md` — matrice d'intégration
- `docs/rapports/audit-conformite-wams.md` — audit de conformité au sujet et au cours
- `docs/rapports/modifications-ms2-devops.md` — détail des modifications MS2
- `docs/rapports/modifications-ms3-devops.md` — détail des modifications MS3

### 11.3 Arborescence

```
forsa2/
├── frontend/                 # SPA React + Dockerfile/nginx (production)
├── services/
│   ├── ms1-accounts/         # Django — comptes, auth RS256, boutiques
│   ├── ms2-catalogue-django/ # Django — catalogue, stock, projections
│   └── ms3-reservations-django/ # Django — réservations, retraits
├── infra/
│   ├── nodes/                # un fichier Compose par nœud
│   └── .env.example
└── docs/                     # contrats, architecture, rapports
```
