# MS3 — Vérification finale contre le cahier des charges

**Périmètre :** MS3 Reservations uniquement (back-end + front-end), propriété Lydia Mokrani.
**Références :** *Cahier de charge technique* v2 (23/10/2026) · *Cahier des charges fonctionnel* v1 — F3.22→F3.36, F4.17→F4.23, F7 · *FORSA — Team Technical Plan* v1 (19/11/2026) — §2, §3, §4, §5.3, §6, §7, §8 (flux B+C), §9, §11.
**Branche auditée :** `feat/ms3-event-contract` (PR #6, empilée sur PR #7 docs) — **Date :** 11/12/2026.
**Stack livrée :** `services/ms3-reservations-django/` (Django + DRF, même méthode que MS2 Django) ; `services/ms3-reservations/` (Node/Express/Prisma) conservé en référence fonctionnelle.

## Verdict synthétique

| Bloc | Verdict | Preuve |
|---|---|---|
| Back-end §5.3 (Django) | ✅ Conforme | 18/18 tests verts, audit code ligne à ligne |
| Back-end Node (référence) | ✅ Conforme | 8/8 tests verts |
| Front MS3 §5.3 | ✅ Conforme après correctifs du 11/12 | build vert, enveloppe `{data}` dépaquetée, enrichissement MS2 |
| Events §7 + contrat `docs/events.md` | ✅ Conforme | retry consommateur 3 tentatives→DLQ implémenté + testé |
| Conventions §6 | ✅ Conforme (1 écart de forme assumé, voir §Écarts) | erreurs, pagination, UTC, `X-Request-Id` |
| Livrables propriétaire (§5a–g) | ✅ Présents | code, schéma, openapi, Postman, Docker, README, seed, ce document pour le rapport |
| Déploiement §9 | ⚠️ Artefacts prêts, preuve multi-serveur en attente d’accès S0–S5 | `node-ms3.yml` validé, pas de captures Consul/Traefik |
| Merge | ⚠️ En attente des réponses Asma (MS4, PR #7) et Maroua (go équipe) | prompts déjà envoyés |

---

## 1. Back-end MS3 (§5.3 Team Plan + F3.22→F3.36)

### Endpoints (tous présents, Django `reservations/urls.py`, Node `reservation.routes.ts`)

| Endpoint §5.3 | Django | Node |
|---|---|---|
| `POST /api/reservations` | ✅ | ✅ |
| `GET /api/reservations/mine` | ✅ | ✅ |
| `GET /api/reservations/:id` | ✅ | ✅ |
| `POST /api/reservations/:id/cancel` | ✅ | ✅ |
| `GET /api/reservations/shop` | ✅ | ✅ |
| `POST /api/reservations/:id/accept` | ✅ | ✅ |
| `POST /api/reservations/:id/refuse` | ✅ | ✅ |
| `POST /api/reservations/pickup` `{code}` | ✅ (`code` ou `pickupCode`) | ✅ |
| `GET /api/reservations/shop/history` | ✅ | ✅ |
| Bonus : `POST /:id/pickup`, `GET /` descriptor, `GET /health[/live|/ready]` | ✅ | ✅ |
| Internes (jamais via Traefik) : `GET /internal/reservations/picked-up` (curseur `(completedAt,reservationId)`), `POST /internal/reservations/:id/republish` | ✅ protégés `X-Internal-Api-Key` | ✅ |

### Règles métier critiques

| Exigence | État | Preuve |
|---|---|---|
| Réservation seulement client e-mail vérifié (F3.25/§8B.2) | ✅ | `require_customer` + `email_verified is True` sinon 403 (`views.py:105`) |
| Client bloqué si no-show ≥ seuil (3, blocage 7 j) | ✅ | `NO_SHOW_LIMIT=3`, `_can_create` + `_increment_no_show` (`services.py`) |
| Stock : MS2 seul propriétaire, atomique, jamais négatif (§5.2/§8B) | ✅ | MS3 appelle `POST /internal/offers/:id/reserve` **avant** sauvegarde ; refus MS2 → rien n’est persisté ; aucun accès direct à la DB MS2 |
| Prix serveur fait foi | ✅ | prix MS2 `discountedPrice` prioritaire sur `unitPrice` client |
| Quantité > 0, entière, validée serveur | ✅ | serializer strict + garde service |
| Code unique + QR (contenu = code, data URL, bibliothèque `qrcode`) | ✅ | `qrcode.make(pickup_code)` → `qrCodeData` data-URL PNG, unicité DB + retry |
| Cycle de vie `PENDING→ACCEPTED/REFUSED→PICKED_UP`, `CANCELLED`, `EXPIRED` | ✅ | transitions conditionnelles first-writer-wins en transaction |
| Release stock exactement une fois (annulation/refus/expiration) | ✅ | 1 seul gagnant via `update()` conditionnel + release retry×3 ; MS2 idempotent par `reservationId` |
| Pickup : marchand propriétaire, `ACCEPTED` uniquement, fenêtre `[pickupStart,pickupEnd]`, une seule fois (F3.32→F3.35) | ✅ | contrôles dans `pickup()`/`pickup_by_code()` ; 2ᵉ confirmation impossible (statut ≠ ACCEPTED) |
| Exception suspension : pickup permis ssi `acceptedAt < suspendedAt` | ✅ | compare horodatages persistés `ShopSuspension` |
| Suspension marchand : annule `PENDING`, bloque nouvelles réservations (§8C.3) | ✅ | consumer `merchant.suspended` + garde création + acceptation |
| Offre cachée/rejetée → annule `PENDING+ACCEPTED` (`OFFER_WITHDRAWN`) ; offre expirée → annule `PENDING` (`OFFER_EXPIRED`) | ✅ | consumer `offer.*`, sémantique du contrat figé |
| Expiration automatique (tâche planifiée serveur) | ✅ | commande `expire_reservations --loop` (60 s), worker Docker dédié |
| No-show compté uniquement `ACCEPTED→EXPIRED` + `CUSTOMER_NO_SHOW` | ✅ | garde explicite ; `DEADLINE_PASSED` (PENDING) et `MERCHANT_SUSPENDED` ne comptent pas — tests dédiés |
| Historique client + marchand, statuts datés (F7.3→F7.5) | ✅ | `reservation_status_history` complète, `/mine`, `/shop`, `/shop/history` |
| Refus marchand : raison libre propagée, défaut `MERCHANT_REFUSED` | ✅ | `refusalReason` persisté, payload `reservation.refused.reason` jamais null |

### Base de données (§5.3 tables)

`reservations` (code unique, index client/shop/offer/statut+deadline), `reservation_status_history`, `customer_no_shows`, `shop_suspensions` (persistante) — migrations Django présentes, PostgreSQL 16 en Docker, SQLite local uniquement pour les tests.

### Events (§7 + `docs/events.md` figé)

- Publiés : `reservation.created` (+`code`,`totalPrice`,fenêtre), `.accepted`, `.refused` (`reason`), `.cancelled` (`reason`), `.picked_up` (`code`,`completedAt`), `.expired` (`reason`) — raisons fermées du contrat.
- `eventId` déterministe UUIDv5 namespace figé → republish idempotent, recovery par curseur.
- Consommés : `merchant.suspended/reactivated`, `offer.expired/hidden/rejected` (files durables `ms3.shop.events`, `ms3.offer.events`, DLX `forsa.dlq.exchange` → `forsa.dlq.queue`).
- **Correctif 11/12 :** consommateur Django = **3 tentatives (header `x-retry-count`) avant DLQ**, publisher avec confirms + retries. ⚠️ Le consumer Node/`@forsa/common` (référence) nack→DLQ dès le 1er échec : alignement du package commun = périmètre MS5.

## 2. Front-end MS3 (§5.3 pages)

| Page §5.3 | Route / composant | État |
|---|---|---|
| Dialogue réservation sur page offre (quantité + confirmation) | `ReservationDialog` dans `OfferDetailsPage` | ✅ quantité bornée 1→stock affiché, serveur fait foi |
| Écran succès : code + QR + adresse + rappel paiement sur place | `ReservationSuccess` + `ReceiptTicketModal` | ✅ code, `qrCodeData` réel du back-end, total, échéance, « à payer sur place » |
| Mes réservations (statuts + historique) | `/my-reservations` → `ReservationScreen`/`ReservationList` | ✅ |
| Détail réservation (code/QR) | `ReservationDetail` + ticket | ✅ |
| Confirmation d’annulation | `CancelReservationModal` (+ `CancelImpossibleModal`) | ✅ |
| Liste marchand accept/refuse | `/merchant/reservations` → `MerchantDashboard` | ✅ accept/refuse réels API |
| Confirmation retrait scan **ou** saisie code, puis remise | `/merchant/qr-code` → `MerchantQrPickupPage` (maquette Figma `42:1922`) | ✅ `html5-qrcode` (tous navigateurs) + `BarcodeDetector` si présent + saisie manuelle |
| Historique retraits marchand | tables codes actifs / retraits (`GET /shop`, `/shop/history`) | ✅ |

**Correctifs front du 11/12 :**
1. Dépaquetage enveloppe `{data}` Django (le Node répondait nu) dans `createReservation`/`getReservationById` — sans cela, écran succès et QR étaient vides avec le back-end Django.
2. Enrichissement MS2 best-effort (titre offre, nom/adresse boutique depuis `GET /api/offers/:id`) sur `/mine` et détail → reçu complet **après refresh** (F3.26), suppression de la distance fictive codée en dur.
3. Token : lecture `localStorage` multi-clés (`token`, `accessToken`, `access_token`, `forsa_token`).

⚠️ Câblage du token front MS1 (login réel qui stocke le JWT) = périmètre MS1/shared-front, pas MS3 : pour la démo avant câblage, injecter un token MS1 dans `localStorage.setItem('token', …)` puis recharger.

## 3. Conventions transverses (§6)

| Convention | État |
|---|---|
| Erreurs `{error:{code,message,details?}}` + statuts 400/401/403/404/409 | ✅ vérifié live (401 sans token) |
| Pagination `?page&limit` | ✅ forme réelle des services `{data:[…],pagination:{page,limit,total,totalPages,hasNext,hasPrev}}` (écart vs sketch `{items,…}` du plan, contrat d’équipe uniforme) |
| camelCase JSON / snake_case DB, UUID, ISO-8601 UTC (`…Z`) | ✅ |
| Validation serveur stricte (jamais confiance au front) | ✅ serializers stricts (types JS, quantité int > 0, prix décimal) |
| JWT RS256 vérifié localement (aucun appel MS1/requête), rôle effectif `mode`+`roles` ADMIN-prioritaire | ✅ |
| `/internal/*` hors Traefik + `X-Internal-Api-Key` temps-constant | ✅ tags Consul limités à `PathPrefix(/api/reservations)` |
| Secrets par environnement, requis en production (`DEBUG=false`) | ✅ `.env` jamais commité (vérifié `git ls-files`) |
| CORS limité à l’origine front | ✅ env `CORS_ORIGINS` (défaut compose : `localhost:5173,localhost`) |
| `X-Request-Id` propagé inter-services + log 1 ligne/requête | ✅ **ajouté le 11/12** (middleware + propagation MS2), vérifié live |
| `GET /health` + enregistrement Consul au démarrage | ✅ `/health`, `/health/live`, `/health/ready` ; workers exclus de l’enregistrement |
| Un service = une DB, HTTP synchrone seulement si réponse immédiate (reserve/release) | ✅ |

## 4. Livrables (§4 + package propriétaire §5)

Code ✅ · schéma + migrations ✅ · `openapi.yaml` (14 paths) ✅ · collection Postman ✅ · Dockerfile (multi-stage) + `docker-compose.yml` (postgres+api+consumers+expiration) + `infra/nodes/node-ms3.yml` (S3) ✅ · `README.md` service ✅ · seed démo (`seed_demo`) ✅ · section rapport = le présent document ✅.

## 5. Tests (§11 — preuves fraîches du 11/12/2026)

| Suite | Résultat |
|---|---|
| Django MS3 `manage.py test tests` | **18/18 OK** (13 métier/API + 5 nouveaux : retry DLQ ×3, ack succès, `X-Request-Id` echo/génération) |
| Node MS3 `npm test` (référence) | **8/8 OK** |
| Front `npm run build` | ✅ vert (2205 modules) |
| Live local | `/health/live` 200 + echo `X-Request-Id` · `/health` 200 (DB connected, RabbitMQ/Consul honnêtement signalés) · descriptor 200 · sans token → 401 forme exacte |
| Smoke broker réel (antérieur) | `docs/smoke-test-ms2-ms3.md` — flux reserve/suspension/expiration/redelivery validés sur RabbitMQ réel. **Non rejoué le 11/12 : daemon Docker arrêté sur ce poste** ; le retry DLQ est couvert par tests unitaires |

Rejouer soi-même :
```powershell
# Django (depuis services/ms3-reservations-django, venv du cours)
python manage.py test tests
# Node référence (depuis services/ms3-reservations)
npm test
# Front (depuis frontend)
npm run build
npm run dev   # http://localhost:5173/merchant/qr-code
```

## 6. Écarts assumés (à connaître pour la soutenance)

1. **Stack back-end :** le cahier technique §2 prévoit Node/Express ; le livrable MS3 primaire est **Django** (parité MS2 + méthode du cours : MVT/ORM/venv/migrations/settings par environnement), Node conservé en référence testée. PostgreSQL 16 en Docker ; SQLite = local/tests seulement.
2. **Front :** React 19 (le cahier dit 18) ; axios/TanStack Query/react-hook-form/zod absents — couche partagée MS5 ; MS3 utilise `fetch` natif + validation front bornée et serveur stricte.
3. **Pagination :** forme `{data,pagination}` uniforme de l’équipe plutôt que le sketch `{items,page,limit,total}`.
4. **IDs démo permissifs** (`shopId`/`offerId` non-UUID acceptés, parité Node) alors que MS5 exige des UUID stricts — les IDs réels MS1/MS2 sont des UUID.
5. `TIME_ZONE=Africa/Algiers` en settings, mais toutes les dates émises sont en UTC `…Z` (conversion systématique).

## 7. Blocages externes — pas des oublis MS3

1. **PR #7 (docs)** : en attente de relecture/réponse d’Asma (MS4) sur la clarification `reservation.refused.reason` — prompts déjà envoyés.
2. **PR #6 (code)** : mergée seulement après accord de l’équipe (Maroua) puis retarget `develop`.
3. **Preuve multi-serveur §9** : aucune capture Consul/Traefik/RabbitMQ produite — accès aux serveurs S0–S3 requis (artefacts prêts).
4. **Token front MS1** non câblé côté login (voir §2) ; **consommateurs MS4/MS5** (avis après `picked_up`, notifications) hors périmètre Lydia, contrats figés dans `docs/events.md`.

## 8. Addendum 11/12 — conformance front partagé (instructions responsable DevOps)

Propriété exclusive `frontend/src/features/reservations/` appliquée, vérifiée par build vert (`tsc -b && vite build`) :

1. **Fichiers partagés intacts** : `App.tsx` et `MerchantSidebar.tsx` restaurés à la base (diff vide) ; aucun autre fichier partagé touché. Les 4 parasites signalés (`forsa_icon/`, `main.local-backup.tsx`, `tsconfig.tsbuildinfo`, `vite-env.d.ts`) **n’existent pas sur cette branche** — rien à supprimer. Icônes uniquement dans `reservations/assets/`.
2. **`reservationsApi.ts`** : plus aucun `http://localhost:3003` ni lecture directe du token ; appels via `authFetch` en chemins relatifs `/api/reservations/...`. Base relative par défaut (proxy Vite devops / Traefik prod) ; `VITE_MS3_API_BASE_URL` = dev isolé de cette branche uniquement (`.env.local` gitignoré).
3. **`routes.tsx`** : `reservationClientRoutes` (`/reservations`, alias `/my-reservations`, `/reservations/:id`) et `reservationMerchantRoutes` (`/merchant/reservations` + `/merchant/qr-code`, gardés `roles={['MERCHANT']}` + `requireApprovedShop`), fragments JSX comme MS1 — noms attendus par l’`App.tsx` devops.
4. **`navigation.ts`** : `reservationClientNav` / `reservationMerchantNav`, forme identique à `SidebarNavItem` (slots devops `client-reservations`/`merchant-reservations` déjà réservés).
5. **Charte + retour** : palette `#0b2c25/#17664e/#fffaf0`/Poppins conservée ; aucun fil d’Ariane ; boutons retour remplacés par `<BackButton />` (détail, dashboard marchand, succès, page QR).

**Écart documenté (branche)** : les modules partagés (`auth/services/authService`, `components/ui/BackButton`, `RequireRole`, `navigation/types`) existent sur `origin/devops`, pas sur cette branche (base ancienne), et `src/features/auth/*` est interdit en modification. Le dossier MS3 contient donc des équivalents locaux à signature identique (`services/authFetch.ts`, `components/BackButton.tsx`, `components/RequireRole.tsx`, interface locale dans `navigation.ts`), chacun avec un TODO de bascule d’import en une ligne à l’intégration DevOps. Conséquence visible sur cette branche : `/merchant/qr-code` n’est plus montée par l’`App.tsx` partagé restauré — elle est livrée dans `routes.tsx` pour le branchement devops.
