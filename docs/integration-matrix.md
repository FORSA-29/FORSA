# Matrice d'intégration inter-microservices — état au 2026-12-09

> Périmètre : MS1 (Accounts & Shops) ↔ MS2 (Catalogue), MS3 (Réservations),
> MS4 (Trust & Moderation), MS5 (Notifications).
> Cette matrice décrit ce que chaque service **émet** et **consomme réellement**
> (vérifié dans le code des branches `feature/ms1-accounts`,
> `feature/ms2-catalogue`, `feature/ms3-reservations`, `mse4` et le MS5 Django).

---

## 1. Contrats HTTP

| Appel | De | Vers | Authentification | État |
|---|---|---|---|---|
| `GET /api/auth/public-key` | MS3 / MS4 | MS1 | public | ✅ MS1 renvoie du JSON (`{publicKey, algorithm, issuer}`) aux clients Axios et du PEM aux autres ; `?output=json\|pem` pour forcer |
| `GET /api/auth/jwks` | tous | MS1 | public | ✅ |
| `GET /api/shops/<shopId>/documents` | MS4 | MS1 | JWT `ADMIN` relayé | ✅ réponse `{documents: [...]}` |
| `GET /api/shops/<shopId>/documents/<id>` | MS4 | MS1 | JWT `ADMIN` relayé | ✅ binaire + `Content-Type` |
| `POST /api/auth/login`, `/refresh` | frontend | MS1 | public | ✅ |
| `GET /api/users/me` | frontend / MS5 | MS1 | JWT | ✅ |
| `POST /internal/*` | — | MS1 | — | ⚪ aucun endpoint interne : MS1 n'a pas besoin d'être interrogé en synchrone par les autres MS (MS4 passe par le JWT admin pour les documents) |

**Clé publique.** MS4 lit encore `response.data.publicKey` (format JSON de
l'ancien MS1 Node). MS1 négocie désormais le format : `Accept:
application/json` → JSON, sinon PEM. Aucun changement n'est requis côté MS4.
MS3, qui accepte déjà les deux formats, continue de fonctionner.

## 2. Contrat JWT (émis par MS1 uniquement)

| Claim | Usage inter-MS | État |
|---|---|---|
| `sub`, `email`, `emailVerified`, `shopId`, `shopStatus` | identité / droits | ✅ |
| `roles[]` | liste complète des rôles du compte | ✅ |
| `mode` | mode actif `customer` / `merchant` | ✅ |
| `role` | **rôle actif** : `MERCHANT` en mode merchant, `ADMIN` pour un admin, sinon `CUSTOMER` | ✅ corrigé le 2026-12-09 (valait `roles[0]`, d'où les `403` sur `requireRole('MERCHANT')` de MS3/MS4) |

`@forsa/common.requireRole()` lit `req.user.role` : il fonctionne maintenant
sans modification de MS3/MS4. Les middlewares de MS2, qui résolvent le rôle
depuis `roles` + `mode`, restent compatibles.

## 3. Événements RabbitMQ

Légende : ✅ branché et testé · ⚠️ partiel · ❌ absent.

| Événement | Émetteur | Consommateurs réels | État |
|---|---|---|---|
| `user.registered` | MS1 | ~~MS5~~ | ⚠️ MS5 Django ne le consomme pas (pas de notification de bienvenue) |
| `email.send` | MS1 | MS5 | ✅ templates `verify`, `recovery`, `phone-change-pending`, `phone-changed` |
| `telegram.challenge.created` | MS1 | MS5 | ✅ |
| `telegram.send.otp` | MS1 | MS5 | ✅ |
| `telegram.send.message` | MS1 | MS5 | ✅ |
| `telegram.contact.received` | MS5 | MS1 | ✅ file `q.ms1-accounts.telegram.contact.received` |
| `telegram.contact.rejected` | MS5 | MS1 | ✅ file `q.ms1-accounts.telegram.contact.rejected` |
| `shop.created` | MS1 | MS2, MS4 | ✅ |
| `shop.updated` | MS1 | MS2 | ✅ |
| `shop.status_changed` | MS1 | MS2 | ✅ |
| `shop.documents_uploaded` | MS1 | MS4 | ✅ (alias de `merchant.submitted`) |
| `merchant.submitted` | MS1 | MS4 | ✅ `documents[]` + `fileUrl` ajoutés |
| `account.status.changed` | MS1 | ~~MS5~~ | ⚠️ aucun consommateur actif (notification de suspension manquante) |
| `merchant.approved` | MS4 | MS1, MS2 | ✅ |
| `merchant.rejected` | MS4 | MS1, MS2 | ✅ |
| `merchant.suspended` | MS4 | MS1, MS2, MS3 | ✅ |
| `merchant.reactivated` | MS4 | MS1, MS2 | ✅ `reactivatedAt` fourni |
| `user.suspended` | MS4 | MS1 | ✅ MS1 écoute aussi l'alias `account.suspended` |
| `user.reactivated` | MS4 | MS1 | ✅ MS1 écoute aussi l'alias `account.reactivated` |
| `offer.needs_verification` | MS2 | MS4 | ✅ |
| `offer.date_verified` / `.rejected` / `offer.manual_review` | MS4 | MS2 | ✅ |
| `offer.published` | MS2 | — | ⚠️ aucun consommateur (MS5 ne notifie pas les nouvelles offres) |
| `offer.sold_out` | MS2 | — | ⚠️ aucun consommateur |
| `offer.expired` | MS2 | ~~MS3~~ | ❌ MS3 ne l'écoute pas : les réservations en attente ne sont pas annulées |
| `reservation.created` | MS3 | MS4 | ✅ |
| `reservation.picked_up` | MS3 | MS1 (compteur), MS2, MS4 | ✅ |
| `reservation.expired` / `.cancelled` / `.refused` | MS3 | — | ⚠️ aucun consommateur (MS5 ne notifie pas, MS2 libère le stock en HTTP) |
| `shop.rating_updated` | MS4 | MS1, MS2 | ✅ |

## 4. Files MS1 (deux instances, clés distinctes)

| File | Routing keys | Consommateur |
|---|---|---|
| `q.ms1-accounts.merchant.events` | `merchant.*`, `reservation.picked_up`, `shop.rating_updated` | MS1 × 2 |
| `q.ms1-accounts.account.events` | `account.suspended`, `account.reactivated`, `user.suspended`, `user.reactivated` | MS1 × 2 |
| `q.ms1-accounts.telegram.contact.received` | `telegram.contact.received` | MS1 × 2 |
| `q.ms1-accounts.telegram.contact.rejected` | `telegram.contact.rejected` | MS1 × 2 |

## 5. Ce qui reste à faire (hors périmètre MS1)

1. **MS5 Django** : ajouter la consommation de `merchant.approved`,
   `merchant.rejected`, `merchant.suspended`, `merchant.reactivated`,
   `user.suspended`, `user.reactivated` et `user.registered` pour les
   notifications in-app/e-mail de modération. L'ancienne implémentation Node de
   `feature/ms5-notifications` le faisait ; la version Django actuelle ne le
   fait pas encore.
2. **MS3** : consommer `offer.expired` pour annuler les réservations en attente
   (et éventuellement `user.suspended` pour bloquer la création de réservation
   d'un client suspendu).
3. **MS2** : optionnel, consommer `account.status.changed` si le catalogue doit
   masquer des offres lors d'une suspension de compte (aujourd'hui les
   suspensions marchand passent par `merchant.suspended`, ce qui suffit).
4. **MS5 / MS2** : décider si `offer.published` / `offer.sold_out` doivent
   déclencher une notification ; aujourd'hui personne ne les consomme.

## 6. Points vérifiés en direct (2026-12-09)

- MS1 : 2 instances `healthy`, round-robin Traefik `3001/3002`.
- Connexion PostgreSQL 16 locale `ms1-postgres` : OK.
- Login marchand `larose@forsa.dz` : `shopStatus = "APPROVED"`, `role = "MERCHANT"`.
- `GET /api/auth/public-key` : PEM par défaut, JSON avec `Accept: application/json`.
- `user.suspended` → compte `SUSPENDED` ; `user.reactivated` → compte `ACTIVE`.
- 14/14 tests Django OK.

## 7. Revue MS4 et ordre de merge (2026-12-09)

Audit de `origin/mse4` (`ef0a5d7`) : voir
`docs/review-ms4-mse4-2026-12-09.md`.

- MS4 -> MS1 : `merchant.approved`, `merchant.rejected`,
  `merchant.suspended`, `merchant.reactivated`, `user.suspended`,
  `user.reactivated`, `shop.rating_updated` : payloads compatibles, MS1 les
  consomme tous.
- MS1 -> MS4 : `shop.created`, `merchant.submitted`,
  `shop.documents_uploaded` : MS4 les consomme sur `q.ms4-trust.merchants`.
- HTTP : documents admin MS4 -> MS1 OK (JWT admin relaye, MS1 exige `ADMIN`) ;
  public-key JSON OK ; JWT MS1 avec `role` actif et `shopStatus` OK.
- MS4 : `/merchant/reviews` ne teste pas encore `shopStatus === 'APPROVED'` ;
  `LoginPage.tsx` reste un stub sur `mse4` et sera remplace par la branche MS1.

**Ordre recommande : MS1, puis MS4, puis MS3, puis MS5.**

Attention : `feature/ms1-accounts` (commit `4abff92`) supprime 20 fichiers
frontend MS2/MS4/MS5 et reecrit `App.tsx` avec les seules routes MS1. Un merge
direct dans `develop` supprimerait les pages MS2 deja presentes. Il faut
d'abord restaurer ces fichiers (ou resoudre les suppressions dans une branche
`integration/ms1-ms4`), puis merger MS4 par-dessus.
