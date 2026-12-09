# Revue MS4 (`mse4`) — compatibilité MS1 et ordre de merge

> Audit demandé par Asma (MS4) le 2026-12-09.
> Branche auditée : `origin/mse4`, HEAD `ef0a5d7`.
> Référence MS1 : `feature/ms1-accounts`, HEAD `b729cc7`.
> Base commune : `origin/develop` / `5accd21`.

## 1. Verdict rapide

| Axe | Verdict |
|---|---|
| Événements MS4 → MS1 | ✅ compatibles |
| Événements MS1 → MS4 | ✅ compatibles |
| JWT RS256 / clé publique | ✅ compatible |
| Documents admin MS4 → MS1 | ✅ compatible |
| Session frontend MS4 | ✅ restauration via refresh token dans le code actuel |
| Login client/marchand sur `mse4` | ⚠️ encore un stub, corrigé par la branche MS1 |
| Guard `/merchant/reviews` | ⚠️ ne vérifie pas `shopStatus === 'APPROVED'` |
| Merge direct dans `develop` | ❌ bloqué par la branche MS1, pas par MS4 |

**Conclusion :** l'implémentation MS4 est compatible avec MS1 sur les contrats
inter-services. Le vrai point bloquant est l'ordre de merge : `mse4` est
additive et ne touche pas au backend MS1, alors que `feature/ms1-accounts`
supprime aujourd'hui des pages frontend MS2/MS4/MS5 pour « isoler MS1 ».

---

## 2. MS4 → MS1 : événements consommés par MS1

MS1 consomme ces événements dans `services/ms1-accounts/ops/consumers.py`.

| Événement MS4 | Payload MS4 vérifié | Traitement MS1 | Statut |
|---|---|---|---|
| `merchant.approved` | `shopId`, `userId`, `merchantId`, `adminId`, `decidedAt` | boutique `APPROVED`, utilisateur `ACTIVE`, publie `shop.status_changed` | ✅ |
| `merchant.rejected` | `shopId`, `userId`, `merchantId`, `adminId`, `reason`, `decidedAt` | boutique `REJECTED` + `reject_reason`, publie `shop.status_changed` | ✅ |
| `merchant.suspended` | `shopId`, `userId`, `merchantId`, `reason`, `totalReports`, `suspendedAt` | boutique et utilisateur `SUSPENDED`, publie `shop.status_changed` | ✅ |
| `merchant.reactivated` | `shopId`, `userId`, `merchantId`, `adminId`, `reactivatedAt` | boutique `APPROVED`, utilisateur `ACTIVE` | ✅ |
| `user.suspended` | `userId`, `adminId`, `reason`, `suspendedAt` | utilisateur `SUSPENDED`, boutique `SUSPENDED` si elle existe, publie `account.status.changed` | ✅ |
| `user.reactivated` | `userId`, `adminId`, `reactivatedAt` | utilisateur `ACTIVE`, boutique réapprouvée si elle était `SUSPENDED` | ✅ |
| `shop.rating_updated` | `shopId`, note / compteur | journalisé par MS1 (la note est gérée par MS4/MS2) | ✅ |

MS1 accepte aussi les alias historiques `account.suspended` /
`account.reactivated`. Ils ne sont plus émis par MS4 mais restent utiles pour
MS2/MS5.

### Point d'attention mineur

`user.reactivated` réapprouve automatiquement la boutique si elle était
`SUSPENDED`. Si une boutique a été suspendue indépendamment du compte (par
exemple pour signalements), une réactivation de compte peut donc la
réapprouver. Ce n'est pas bloquant, mais MS4 peut ajouter un champ `scope`
(`ACCOUNT` / `SHOP`) ou MS1 peut vérifier `suspension_reason` avant de
réapprouver.

---

## 3. MS1 → MS4 : événements consommés par MS4

MS4 s'abonne à la file `q.ms4-trust.merchants`.

| Événement MS1 | Payload MS1 | Traitement MS4 | Statut |
|---|---|---|---|
| `shop.created` | `shopId`, `userId`, `merchantId`, `name`, adresse, GPS, téléphone, statut | upsert `VerificationRequest` en `PENDING` | ✅ |
| `merchant.submitted` | `shopId`, `userId`, `merchantId`, `name`, `documentsCount`, `documents[]` (`id`, `type`, `fileUrl`, `originalName`, `size`) | upsert du dossier + snapshot des documents | ✅ |
| `shop.documents_uploaded` | même payload que `merchant.submitted` | même handler idempotent | ✅ |

MS4 accepte `payload.shopName || payload.name` : MS1 envoie `name`, donc c'est
compatible. Le champ `documents[].fileUrl` ajouté par MS1 est bien celui utilisé
par l'interface MS4 pour télécharger les pièces.

---

## 4. HTTP et JWT

| Contrat | Vérification | Statut |
|---|---|---|
| `GET /api/auth/public-key` | MS4 utilise Axios et lit `response.data.publicKey` ; MS1 renvoie du JSON pour `Accept: application/json` | ✅ |
| `GET /api/shops/<shopId>/documents` | MS4 relaie le JWT admin ; MS1 exige `IsAuthenticated + IsAdmin` ; le JWT admin MS1 a `role=ADMIN` et `roles=[ADMIN]` | ✅ |
| `GET /api/shops/<shopId>/documents/<filename>` | MS4 passe `doc.filename` ; MS1 accepte l'id ou le filename | ✅ |
| `role` dans le JWT | MS1 émet le rôle actif (`MERCHANT` en mode merchant, `ADMIN` pour un admin, sinon `CUSTOMER`) ; `@forsa/common.requireRole()` de MS4 lit `req.user.role` | ✅ |
| `shopStatus` dans le JWT | MS1 l'émet (`APPROVED` pour `larose@forsa.dz`) ; MS4 ne l'utilise pas encore dans ses guards | ⚠️ disponible mais non exploité |
| Restauration de session MS4 | `RequireRole` MS4 appelle `restoreSession()` via `forsa_refresh_token` ; le code actuel restaure bien la session après F5 | ✅ |
| Login client/marchand | `frontend/src/features/auth/LoginPage.tsx` est encore un stub sur `mse4` | ⚠️ corrigé par la branche MS1 |

Le JWT admin réel de MS1 :

```json
{
  "sub": "82579563-5542-48ad-8000-6c657b012e09",
  "roles": ["ADMIN"],
  "mode": "customer",
  "shopStatus": null,
  "role": "ADMIN",
  "email": "admin@forsa.dz"
}
```

Il passe bien `hasAdminRole()` de MS4 (`role` et `roles` contiennent `ADMIN`).

Depuis le commit MS1 `b729cc7`, `authService.setAccessToken()` écrit aussi
`forsa_access_token` dans `localStorage` pour les guards inter-features. Le
`adminAuth` actuel de MS4 garde son access token en mémoire et restaure via le
refresh token ; il ne lit donc pas cette clé, ce qui n'est pas bloquant. En
revanche, `logoutLocally()` de MS4 ne supprime pas `forsa_access_token` : à
aligner si on conserve ce stockage.

---

## 5. Points à corriger ou à décider

1. **MS4 — guard `/merchant/reviews`** : `App.tsx` utilise
   `RequireRole allowedRoles={['MERCHANT']}` sans tester `shopStatus`.
   Le backend `GET /api/reviews/merchant/mine` exige seulement
   `requireRole('MERCHANT', 'ADMIN')`.
   Recommandation : ajouter `shopStatus === 'APPROVED'` dans le guard et, idéalement,
   dans le contrôleur MS4.
2. **MS4 — `LoginPage.tsx`** : stub sur `mse4`. Le merge de
   `feature/ms1-accounts` apporte la vraie page (e-mail/mot de passe, Telegram,
   Google). Il faut merger MS1 avant de tester le parcours client/marchand.
3. **MS2 — `offer.needs_verification`** : le payload de MS2 contient
   `merchantId` mais pas `shopId`. MS4 fait `payload.shopId || payload.merchantId`,
   donc il enregistre le `merchantId` comme `shopId` dans `DateCheck` et dans
   l'événement de retour. Ajouter `shopId` au payload MS2 évite cette confusion.
4. **MS3 — `resolveEffectiveRole`** : le correctif présent sur
   `origin/feat/ms3-event-contract` (`0473daa`) rejette les jetons admin MS1
   (`roles=["ADMIN"]`, `mode="customer"`) et renvoie `401` sur les routes
   `requireRole('ADMIN')`. Traiter `ADMIN` avant le mode. Voir
   `docs/verification-ms3-2026-12-09.md`.
5. **MS3 — `reservation.picked_up`** : MS4 consomme cet événement pour débloquer
   les avis. Vérifier que MS3 l'émet bien avec `reservationId`, `customerId`,
   `shopId`, `offerId` et `completedAt` (le code Node de
   `feature/ms3-reservations` ne le publie pas encore explicitement).
6. **MS5** : MS4 publie `review.created` et `merchant.*` / `user.*`, mais MS5
   Django ne consomme pas encore ces événements pour les notifications de
   modération. À planifier après le merge MS4.
7. **MS4 — logout** : `logoutLocally()` supprime `accessToken`,
   `forsa_refresh_token`, `forsa_user` et `forsa_active_mode`, mais pas
   `forsa_access_token` écrit par MS1. Ajouter cette clé au logout MS4, ou
   revenir à un stockage strictement en mémoire côté MS1.

---

## 6. Blocage de merge : la branche MS1 n'est pas mergeable telle quelle

C'est le point le plus important pour l'ordre de merge.

`feature/ms1-accounts` est basée sur `origin/develop` (`5accd21`) mais le commit
`4abff92` (« isolate ms1 scope ») supprime 20 fichiers frontend hors MS1 (et
déplace 4 layouts de `features/catalogue/components/` vers
`components/layout/`) :

- `frontend/src/features/catalogue/**` (les pages MS2, dont `OfferDetailsPage.tsx`) ;
- `frontend/src/features/notifications/README.md` ;
- `frontend/src/features/profile/NotificationsPage.tsx` ;
- `frontend/src/features/reservations/README.md` ;
- `frontend/src/features/trust/README.md`.

Elle réécrit aussi `frontend/src/App.tsx` avec uniquement les routes MS1, et
déplace les layouts de `features/catalogue/components/` vers
`components/layout/`.

Conséquence : **merger `feature/ms1-accounts` directement dans `develop`
supprime les pages et les routes MS2 déjà mergées dans `develop`.** MS4 n'y est
pour rien ; c'est la stratégie d'isolation de la branche MS1.

### Conflits prévisibles entre `mse4` et `feature/ms1-accounts`

Simulation `git merge-tree` :

| Fichier | Conflit |
|---|---|
| `frontend/src/App.tsx` | les deux branches ajoutent des routes ; MS1 a réécrit le fichier |
| `docs/events.md` | les deux branches documentent les événements |
| `package-lock.json` | les deux branches ont modifié le lockfile |
| `frontend/src/features/catalogue/components/MerchantSidebar.tsx` | modifié par MS4, supprimé/déplacé par MS1 |
| `frontend/src/features/catalogue/pages/OfferDetailsPage.tsx` | modifié par MS4 (ReviewSection/ReportModal), supprimé par MS1 |
| `frontend/src/features/trust/README.md` | modifié par MS4, supprimé par MS1 |
| `services/ms4-trust/README.md` | modifié par MS4, supprimé par MS1 |

La résolution correcte n'est pas de prendre un côté en bloc :

- garder les fichiers `frontend/src/features/trust/**` de MS4 ;
- restaurer les pages MS2 supprimées par MS1, puis réappliquer les modifications
  MS4 sur `OfferDetailsPage.tsx` (`ReviewSection`, `ReportModal`) ;
- reporter les entrées de navigation MS4 (`/merchant/reviews`, `/my-trust`) dans
  le nouveau fichier `frontend/src/components/layout/MerchantSidebar.tsx` ;
- fusionner `App.tsx` à la main : base MS1 (session bootstrap, routes MS1) +
  routes MS2 de `develop` + routes MS4 (`/merchant/reviews`, `/my-trust`,
  `/admin/login`, `/admin`) ;
- régénérer `package-lock.json` après le merge.

---

## 7. Ordre de merge recommandé

### Principe

**MS1 d'abord, puis MS4, puis MS3, puis MS5.**

Raison :

1. MS1 est la fondation d'authentification : JWT RS256, clé publique, rôles,
   `shopStatus`. MS2/MS3/MS4/MS5 en dépendent.
2. MS4 consomme les événements MS1 (`shop.created`, `merchant.submitted`,
   `shop.documents_uploaded`) et publie les décisions que MS1 applique.
3. MS4 contient déjà l'intégration frontend des avis/signalements ; il faut
   d'abord stabiliser la base MS1 + MS2 dans `develop`.
4. MS3 et MS5 viennent après, car ils dépendent du contrat `role`/`mode` et des
   événements de modération.

### Étapes concrètes

1. **Assainir `feature/ms1-accounts`** avant tout merge :
   restaurer les fichiers frontend MS2/MS4/MS5 supprimés par `4abff92`, ou
   créer une branche d'intégration et y résoudre les suppressions.
   Sans cette étape, le merge dans `develop` casse MS2.
2. **Créer `integration/ms1-ms4`** depuis `origin/develop`.
3. **Merger `feature/ms1-accounts`** dans cette branche :
   - conserver le backend Django MS1 ;
   - conserver les pages MS2 ;
   - conserver les routes MS2 dans `App.tsx` ;
   - garder les layouts MS1 dans `components/layout`.
4. **Merger `mse4`** dans la même branche :
   - garder `frontend/src/features/trust/**` ;
   - ajouter les routes MS4 dans `App.tsx` ;
   - reporter la navigation MS4 dans le nouveau `MerchantSidebar` ;
   - réappliquer `ReviewSection` / `ReportModal` sur `OfferDetailsPage` ;
   - fusionner `docs/events.md` et régénérer `package-lock.json`.
5. **Exécuter les vérifications** :
   - MS1 Django : `manage.py test services/ms1-accounts` → 14/14 ;
   - MS4 Node : tests unitaires/intégration MS4 ;
   - frontend : `npm test` → 53/53 et `npm run build` ;
   - smoke live : login admin, approbation/rejet/suspension MS4 → événements
     consommés par MS1 → `shop.status_changed` → MS2 ;
   - documents admin MS4 → MS1.
6. **Merger `integration/ms1-ms4` dans `develop`**.
7. **Puis MS3** (après correction de la régression ADMIN), **puis MS5**.

### Pourquoi ne pas merger MS4 en premier ?

MS4 seul est propre, mais il ne remplace pas le MS1 Node de `develop`. Si on
merge MS4 puis MS1, le merge MS1 supprime toujours les pages MS2/MS4 si
`4abff92` n'est pas corrigé. De plus, `App.tsx` devrait être fusionné deux fois.
Autant stabiliser MS1 d'abord, puis empiler MS4 dessus.

---

## 8. Réponse prête à envoyer à Asma / MS4

> Hi Asma,
>
> Thanks for pushing MS4. I reviewed `origin/mse4` (`ef0a5d7`) against the MS1
> Django branch and the current `develop`.
>
> **Compatibility with MS1: OK.**
>
> - MS4 publishes `merchant.approved`, `merchant.rejected`,
>   `merchant.suspended`, `merchant.reactivated`, `user.suspended`,
>   `user.reactivated`, and `shop.rating_updated`. MS1 consumes all of them
>   (with `account.*` kept as legacy aliases). Payloads match: `shopId`,
>   `userId`/`merchantId`, `reason`, `suspendedAt`/`reactivatedAt`/`decidedAt`.
> - MS1 publishes `shop.created`, `merchant.submitted`, and
>   `shop.documents_uploaded`. MS4 consumes all three on
>   `q.ms4-trust.merchants`; `name` vs `shopName` and `documents[].fileUrl` are
>   compatible.
> - The admin document flow works: MS4 relays the admin JWT to MS1
>   `GET /api/shops/:shopId/documents` and
>   `GET /api/shops/:shopId/documents/:filename`; MS1 requires `ADMIN` and the
>   MS1 admin token has `role=ADMIN`, `roles=["ADMIN"]`.
> - `GET /api/auth/public-key` returns the JSON shape MS4 expects.
> - Your current `RequireRole` restores the session through
>   `forsa_refresh_token`, so the refresh path is fine. The customer/merchant
>   `LoginPage.tsx` is still a stub on `mse4`; the full implementation is on
>   `feature/ms1-accounts` and will replace it during the merge.
>
> **Two follow-ups on the MS4 side:**
>
> 1. `/merchant/reviews` only checks `MERCHANT`. The MS1 JWT now contains
>    `shopStatus`; please also require `shopStatus === 'APPROVED'` in the guard
>    and, ideally, in `GET /api/reviews/merchant/mine`.
> 2. `user.reactivated` currently makes MS1 re-approve a shop that was
>    `SUSPENDED`. If shop suspension can be independent from account
>    suspension, a `scope` field (`ACCOUNT` / `SHOP`) would make this safer.
>
> **Merge order:** MS1 first, then MS4, then MS3/MS5.
>
> Important: `feature/ms1-accounts` is currently an *isolated MS1* branch. Its
> commit `4abff92` removes MS2 catalogue pages, MS4 trust README, MS5
> notifications pages, and rewrites `App.tsx` with MS1 routes only. Merging it
> as-is into `develop` would delete the MS2 frontend already merged there. I
> will make the MS1 branch merge-safe (restore non-MS1 frontend files and merge
> `App.tsx` routes) before we merge, then MS4 can land on top.
>
> Your branch itself does not touch `services/ms1-accounts`, so there is no
> backend conflict with the Django MS1. The remaining conflicts are frontend
> (`App.tsx`, `MerchantSidebar`, `OfferDetailsPage`, `features/trust`) and
> `package-lock.json`; we can resolve them in an `integration/ms1-ms4` branch.
>
> Best,
> Hiba

---

## 9. Ce qui n'a pas été exécuté ici

- Les tests MS4 n'ont pas été lancés dans cet environnement (ils demandent
  PostgreSQL MS4 et RabbitMQ). La revue MS4 est statique, sur `origin/mse4`.
- Le merge réel n'a pas été appliqué : `git merge-tree` a seulement servi à
  lister les conflits.
