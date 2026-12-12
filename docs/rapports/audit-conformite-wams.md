# Audit de conformité — Projet WAMS 2026 (`devops`)

**Projet :** FORSA — plateforme solidaire anti-gaspillage alimentaire
**Module :** WAMS — ING4 GL, Semestre 7, UMBB
**Branche auditée :** `devops` (commit `8aae154` + corrections infra du 12/12/2026)
**Documents de référence :**
- `Projet_WAMS_2026.pdf` (cahier des charges, 4 pages)
- `cours wams1-5.pdf` (174 pages : Django/MVT, microservices REST, JWT & permissions, RabbitMQ/pika)

---

## 1. Synthèse

| Axe évalué | Poids | État | Note estimée |
|---|---|---|---|
| Conception (architecture, découpage, contrats) | 25 % | Conforme | 22/25 |
| Implémentation (REST, auth, UI, async, Django) | 30 % | Conforme | 27/30 |
| Déploiement multi-serveurs | 20 % | **Partiel** (prêt, non prouvé) | 12/20 |
| Asynchrone + sécurité | 15 % | Conforme, au-delà du minimum | 15/15 |
| Présentation + documentation | 10 % | Conforme (rapport PDF + présentation produits) | 9/10 |
| **Total indicatif** | 100 % | | **≈ 85/100** |

**Conclusion :** le code respecte le cahier des charges et le cours Django sur l'essentiel.
Le risque de points perdu se situe sur la **preuve du déploiement multi-serveurs (20 %)** et
les **livrables de présentation**. Aucun manque fonctionnel bloquant.

---

## 2. Conformité aux 7 contraintes minimales

### 2.1 Application REST métier (CRUD + endpoints métier) — ✅ CONFORME

| Service | Techno | APIs métier |
|---|---|---|
| **MS1** `ms1-accounts` (`:3001`) | Django 5.2 + DRF | `/api/auth/*` (login, refresh, JWKS, public-key, téléphone, Telegram, Google, récupération), `/api/users/me/*`, `/api/shops/*`, admin ops |
| **MS2** `ms2-catalogue-django` (`:3002`) | Django 5.2 + DRF | `/api/offers` (CRUD, recherche, filtres, tri distance), `/api/categories`, `/api/merchant/*`, `/internal/*` (stock, détail offre) |
| **MS3** `ms3-reservations-django` (`:3003`) | Django 5.2 + DRF | `/api/reservations` (création, liste client, liste marchand, accept/refuse/cancel, pickup par code/QR, expiration, no-show) |

Preuves : `services/*/urls.py`, collections de tests (MS1 24 OK, MS2 262 OK, MS3 18 OK),
`openapi.yaml` côté MS3.

### 2.2 Service d'authentification dédié (tokens, rôles, permissions) — ✅ CONFORME

- **MS1 est l'unique émetteur de jetons** (`docs/auth-contract.md`).
- JWT **RS256 asymétrique** (PyJWT) : access + refresh, `iss = forsa-ms1-accounts`,
  `kid`, clé publique exposée (`/api/auth/public-key`, `/api/auth/jwks`), rotation gérée.
- MS2/MS3 **vérifient** le jeton à chaque requête (algorithme épinglé RS256, rejet de
  `HS256`/`none`, contrôle `iss`/`exp`/`nbf`, cache de clé + refresh sur rotation).
- Rôles : `CUSTOMER`, `MERCHANT`, `ADMIN` synchronisés en **Groupes Django** côté MS1.
- Permissions DRF : `DEFAULT_PERMISSION_CLASSES = [ops.auth.IsAuthenticated]`, gardes
  `IsAdmin`, `AllowAny` explicite sur les endpoints publics, appels inter-services
  protégés par `X-Internal-Api-Key` (routes `/internal/*` non exposées par Traefik).

### 2.3 Application UI/UX consommant l'API + auth — ✅ CONFORME

- SPA React 19 + Vite + React Router, Tailwind, design system FORSA maison.
- Authentification réelle (login e-mail/mot de passe, Google, téléphone, Telegram),
  `switch-mode` client ↔ commerçant, jetons stockés et rafraîchis (`authFetch`).
- Toutes les valeurs affichées proviennent des APIs (aucune donnée codée en dur) ;
  icônes 100 % design system maison.
- Pages client (accueil, offre, panier, réservations, justificatif, profil, localisation,
  réglages, notifications) et pages marchand (tableau de bord, mes offres, création/édition,
  réservations, QR pickup, boutique, compte).

### 2.4 Communication asynchrone RabbitMQ — ✅ CONFORME (plusieurs flux)

| Événement | Producteur → Consommateur | Effet |
|---|---|---|
| `shop.created`, `shop.updated`, `shop.status_changed` | MS1 → MS2 | projection boutique, coordonnées (`locationCleared`) |
| `shop.rating_updated` | MS4 → MS2 | note moyenne (ne touche jamais `salesCount`) |
| `offer.created/updated/date_verified/stock_updated/sold_out` | MS2 → MS3 | disponibilité et fenêtres de retrait |
| `reservation.created/accepted/refused/cancelled/picked_up/expired` | MS3 → MS2 | réserve/consomme le stock, `sales_count` |
| `account.status.changed`, `merchant.*` | MS1/MS4 → MS2, MS3, MS5 | suspension/réactivation |

- `pika`, queues **durables**, exchange + **DLX**, **retry avec `x-retry-count` puis DLQ
  après 3 tentatives** (contrat `docs/events.md`), workers dédiés (`run_consumers`,
  `expire_offers`, `expire_reservations`) lancés comme commandes Django en conteneurs.

### 2.5 Service Registry / Discovery Consul — ✅ CONFORME (vérifié en live)

```
GET http://127.0.0.1:8500/v1/catalog/services
{"consul":[], "ms1-accounts":[...traefik tags...],
             "ms2-catalogue":[...], "ms3-reservations":[...]}
```

Chaque API s'enregistre au démarrage (HTTP health check), les workers sont volontairement
non enregistrés (`CONSUL_ENABLED=false`).

### 2.6 Reverse proxy / Load balancer Traefik — ✅ CONFORME (vérifié en live)

- Traefik v3 en frontal, provider **`consulcatalog`** (`exposedByDefault=false`) :
  les routes viennent des tags Consul, pas d'un fichier statique.
- Exemple de routage réel : `GET http://127.0.0.1/api/categories` → **200** (MS2 via Consul).
- Rate limiting Traefik sur `POST /api/auth/telegram/start` et `/api/auth/recovery/start`.
- Load balancing : MS1 déclaré en 2 instances (`ms1-accounts-1/2`).

### 2.7 Déploiement multi-serveurs — ⚠️ PRÊT MAIS NON PROUVÉ

**Ce qui est fait :** un fichier Compose **par nœud** (`infra/nodes/`), réseau externe
commun `forsa-network`, variables d'adresses routables obligatoires (`SERVICE_ADDRESS`),
bases PostgreSQL **séparées par service** (3 conteneurs distincts), health checks,
Consul/Traefik/RabbitMQ sur le nœud d'infra.

| Nœud | Fichier | Rôle |
|---|---|---|
| S0 | `node-infra.yml` | Consul, RabbitMQ, Traefik |
| S1 | `node-ms1.yml` | MS1 (2 instances) + sa base |
| S2 | `node-ms2.yml` | MS2 API + consumers + expiration + sa base |
| S3 | `node-ms3.yml` | MS3 API + consumers + expiration + sa base |
| S4 | `node-frontend.yml` (**ajouté**) | UI nginx + build Vite |
| — | `node-ms5.yml` | MS5 non intégré (profil `ms5`, voir §5) |

**Ce qui manque pour la note complète :** aucune preuve (IP de machines distinctes,
`docker ps` par serveur, captures) n'est versionnée. En démonstration locale, tout tourne
sur un seul PC.

**Protocole de preuve fourni le 12/12 :** `docs/preuves/multi-serveurs.md` décrit la
topologie, les `.env` par nœud, l'ordre de démarrage et le test « arrêt de MS2 → 502/503 ».
Deux scripts automatisent la collecte :

- `infra/scripts/collect-node-proof.sh` (sur chaque nœud : hostname, IP, Docker, conteneurs) ;
- `infra/scripts/verify-multi-node.sh` (depuis S0 : TCP, santé par IP, adresses Consul,
  routage Traefik, frontend) — code de sortie non nul si une preuve manque.

Trois erreurs d'adressage inter-nœuds ont aussi été corrigées dans `infra/.env.example`
(`MS1_PUBLIC_KEY_URL` vers S1, `MEDIA_BASE_URL`/`MS2_URL` vers S2) et l'UI distante peut
désormais joindre Traefik via `TRAEFIK_UPSTREAM`.

**Corrections apportées le 12/12 :**
1. `node-infra.yml` : le port 8500 était publié **deux fois** (UI sur `127.0.0.1` + agent
   sur `0.0.0.0`) → échec de démarrage de Consul. Corrigé (binding unique, UI sur `/ui`).
2. `node-infra.yml` : `CONSUL_BIND_INTERFACE=eth0` entrait en conflit avec `-bind=0.0.0.0`.
   Supprimé.
3. `node-ms1.yml` : l'instance 2 publiait `MS1_2_PORT=3002`, **déjà utilisé par MS2**.
   Nouvelle variable `MS1_2_PUBLISHED_PORT=3012` (le port interne reste 3002).
4. `node-ms5.yml` : build impossible (`services/ms5-notifications` absent). Service placé
   dans le profil `ms5` → `docker compose up` ne casse plus ; `--profile ms5` reste possible.
5. Ajout du **Dockerfile de production du frontend** (build Vite + nginx, SPA, proxy
   `/api` et `/media` vers Traefik) et du nœud `node-frontend.yml`. Image construite et
   testée le 12/12 : `GET /healthz` → 200, SPA → 200, `GET /api/categories` via nginx →
   Traefik → MS2 → 200.

---

## 3. Conformité au cours WAMS (Django)

### 3.1 Django / DRF / MVT — ✅

- Django 5.2 + DRF + ORM + migrations dans les 3 services, `settings.py` par service,
  `urls.py` → `views.py` (APIView/ViewSet) → serializers.
- Une base **par microservice** (principe du cours p. 100 : « Dispose de sa propre base »).
- Pas de templates Django : l'UI est une SPA qui consomme l'API (§2.3 p. 34 du sujet).

### 3.2 Modèle utilisateur personnalisé (cours p. 113-127) — ✅ FIDÈLE

- `accounts.User(AbstractBaseUser, PermissionsMixin)` dans `services/ms1-accounts/accounts/models.py`.
- `USERNAME_FIELD = "email"`, `AUTH_USER_MODEL = "accounts.User"`, manager de création
  (`create_user` / `create_superuser`), champs `is_active` / `is_staff`.
- Synchronisation **automatique des Groupes Django** avec les rôles applicatifs
  (`CUSTOMER`, `MERCHANT`, `ADMIN`) — exactement la logique `save()`/`apps.ready()` du cours.
- Permissions personnalisées + `has_perm` non utilisées partout : le projet s'appuie sur
  des permissions DRF par rôle (choix microservices documenté).

### 3.3 Sécurité JWT & permissions (cours p. 110-152) — ✅ AVEC VARIANTE ASSUMÉE

| Exigence du cours | Projet |
|---|---|
| Authentification centralisée, un seul émetteur | ✅ MS1 émet, MS2/MS3 vérifient |
| Jetons valides pour tous les services | ✅ RS256 + clé publique partagée |
| Permissions par service | ✅ classes DRF par service |
| Valider le token à chaque requête | ✅ middleware d'authentification DRF |
| Restreindre les appels inter-services | ✅ JWT + `X-Internal-Api-Key`, `/internal` non routé par Traefik |

**Variante :** le cours utilise `djangorestframework-simplejwt` (HS256, clé partagée) ;
le projet utilise **PyJWT + RS256** (clé privée uniquement chez MS1). C'est plus sûr et
reste conforme à l'esprit du cours. **À justifier explicitement dans le rapport/soutenance.**

### 3.4 RabbitMQ / pika (cours p. 153-174) — ✅ FIDÈLE

- `BlockingConnection` + `queue_declare(durable=True)` + `basic_publish` côté producteur.
- Consommateurs lancés en **commandes Django personnalisées** (`start_consumer` /
  `run_consumers`) — « Méthode 2 » du cours (p. 173-174).
- Aller au-delà du cours : `ack/nack`, retry compté, DLX, `prefetch`, reconnexion.
- Le cours mentionne `auto_ack=True` ; le projet acquitte manuellement (meilleure fiabilité) —
  point positif à souligner.

---

## 4. Écarts et risques (classés par impact)

| # | Écart | Impact | Action recommandée |
|---|---|---|---|
| 1 | Multi-serveurs non prouvé | **20 % de la note** | Déployer sur 3-4 machines/VM, versionner `docs/preuves/` (IP + `docker ps` + `consul members`) |
| 2 | Rapport technique PDF | **10 %** | **Produit** : `docs/rapport-technique-wams.pdf` (+ `.md`) |
| 3 | Présentation | 10 % | **Produite** : `docs/presentation-wams.pdf` (+ `.html`) |
| 4 | MS4 absent | Aucun (non exigé) | Mentionner comme évolution ; les événements `merchant.*` sont déjà prévus |
| 5 | MS5 absent / Node non déployable | Aucun (non exigé) | Finir la version Django ; ne pas pousser la Node |
| 6 | Frontend non dockerisé avant ce jour | Déploiement | **Corrigé et testé** : `frontend/Dockerfile`, `nginx.conf`, `node-frontend.yml` |
| 7 | Load balancing MS1 non démontré (2ᵉ instance arrêtée en local) | 20 % | Démarrer les 2 instances (port publié 3012) et montrer la répartition |
| 8 | `simplejwt` non utilisé | Mineur | Justifier le choix RS256 en soutenance |
| 9 | `lucide-react` déclaré mais plus utilisé | Aucun | Nettoyage optionnel (lockfile volumineux) |

---

## 5. État des services au moment de l'audit

```
forsa-ms1-accounts-1   :3001  healthy     forsa-ms2-catalogue  :3002  healthy
forsa-ms3-api          :3003  healthy     forsa-consul         :8500  up
forsa-rabbitmq         :5672  up          forsa-traefik        :80    up
forsa-ms1-postgres    :5433 healthy       forsa-ms2-postgres  :5435  healthy
forsa-ms3-postgres    :5436 healthy       frontend (Vite)     :5173  200
```

Services enregistrés dans Consul : `ms1-accounts`, `ms2-catalogue`, `ms3-reservations`.
Routage Traefik testé : `/api/categories` → 200 ; `/internal` non exposé.
Image frontend `forsa-frontend:test` construite et testée : `/healthz` 200, SPA 200,
`/api/categories` via nginx → Traefik → MS2 → 200.

---

## 6. Checklist de soutenance (démonstration live)

1. `docker compose -f infra/nodes/node-infra.yml up -d` puis les nœuds MS1/MS2/MS3.
2. Montrer **Consul UI** (`:8500/ui`) : 3 services + health checks verts.
3. Montrer **Traefik** (`:8080`) : routeurs issus des tags Consul.
4. Parcours client : login → accueil → offre → panier → confirmation (code de retrait)
   → réservations → justificatif.
5. Parcours marchand : login → tableau de bord → réservations → accepter → QR/confirmer
   le retrait → mes offres.
6. RabbitMQ UI (`:15672`) : échanger un événement, montrer la queue et le DLX.
7. Preuve asynchrone : créer une réservation et montrer le stock décrémenté côté MS2.
8. Preuve multi-serveurs : `docker ps` sur chaque machine + `consul members`.

---

## 7. Plan de présentation proposé (10-15 min)

1. Contexte & problématique (gaspillage alimentaire, invendus de fin de journée).
2. Besoins métier, utilisateurs (client, commerçant, admin), contraintes.
3. Architecture : 3 microservices Django + infra (Consul, RabbitMQ, Traefik) + SPA.
4. Sécurité : MS1 émetteur unique RS256, permissions par service, clé interne.
5. Asynchrone : contrat d'événements, retry/DLQ, cohérence stock.
6. Démonstration live (checklist §6).
7. Déploiement multi-serveurs : schéma des nœuds + preuves.
8. Bilan, limites (MS4/MS5) et évolutions.

---

## 8. Fichiers de référence

- Contrats : `docs/events.md`, `docs/auth-contract.md`, `docs/integration-matrix.md`
- Architecture : `docs/devops-frontend-architecture.md`, `docs/frontend-organization.md`
- Infra : `infra/nodes/*.yml`, `infra/.env.example`
- Rapports d'intégration : `docs/rapports/modifications-ms2-devops.md`,
  `docs/rapports/modifications-ms3-devops.md`
- Rapport technique : `docs/rapport-technique-wams.md` / `.pdf`
