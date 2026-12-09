# Vérification des points soulevés par MS4 — 2026-12-09

> Audit demandé par Asma (MS4) sur l’intégration MS1 ↔ MS4.
> Vérification faite sur **`feature/ms1-accounts`** (Django), commit `f01dd80`
> (+ doc `3a9bec8`), et sur la branche `mse4` pour expliquer les écarts.

## 1. Verdict rapide

| Point soulevé par MS4 | Réalité sur `feature/ms1-accounts` | Statut |
|---|---|---|
| MS4 émet `user.suspended` / `user.reactivated`, pas `account.*` | Confirmé. MS1 consomme `user.*` **et** garde `account.*` en alias | ✅ fait |
| MS1 ne consomme que `merchant.suspended` | Faux sur la branche Django : MS1 consomme `merchant.approved/rejected/suspended/reactivated`, `user.suspended/reactivated` (+ alias), `reservation.picked_up`, `shop.rating_updated` | ✅ fait |
| Le JWT ne contient pas `shopStatus` | Faux sur la branche Django : le JWT contient `shopStatus`, `roles[]`, `mode` et `role` actif | ✅ fait |
| `/my-trust` doit exiger `CUSTOMER` plutôt qu’`ADMIN` | Oui. Le code `mse4` utilise déjà `RequireRole(['CUSTOMER'])` | ✅ déjà fait |
| `RequireRole` ne restaure pas la session après refresh | Le guard lit bien `localStorage` via `getStoredToken()`, mais l’access token n’y était pas persisté par MS1. **Corrigé** : `setAccessToken()` écrit `forsa_access_token` et le supprime au logout | ✅ corrigé |
| `LoginPage.tsx` est un stub | Vrai sur `mse4` / `develop`. Faux sur `feature/ms1-accounts` : la page appelle déjà `POST /api/auth/login`, le mode Telegram et Google | ✅ côté MS1 Django |
| `/merchant/reviews` ne vérifie que `MERCHANT` | Confirmé. Le JWT fournit maintenant `shopStatus`, mais le guard ne le teste pas encore | ⚠️ à faire côté MS4 |
| MS1 ne doit plus publier les événements de modération | Confirmé : MS1 ne publie plus `merchant.approved/rejected/suspended/reactivated` ni `user.*` | ✅ fait |
| Les timestamps `decidedAt` / `suspendedAt` / `reactivatedAt` sont compatibles | Confirmé. MS1 utilise `suspendedAt` / `reactivatedAt` pour `user.*` ; `decidedAt` n’est pas requis pour `merchant.*` | ✅ compatible |

## 2. Cause principale des écarts : mauvaise branche

Asma a vérifié `mse4`. Sur cette branche, `services/ms1-accounts` est encore
l’**ancienne implémentation Node/TypeScript** :

- `origin/mse4:services/ms1-accounts/src/services/rabbitmq.service.ts` ne
  s’abonne qu’à `merchant.suspended` ;
- `origin/mse4:services/ms1-accounts/src/services/jwt.service.ts` ne met pas
  `shopStatus` dans le JWT.

La version Django est sur **`feature/ms1-accounts`** et n’est **pas encore
mergée** dans `mse4` ni dans `develop` :

```text
feature/ms1-accounts N'EST PAS dans origin/mse4
feature/ms1-accounts N'EST PAS dans origin/develop
```

Tant que la branche d’intégration n’est pas mise à jour, MS4 continuera de voir
l’ancien MS1. Il faut merger/déployer `feature/ms1-accounts` avant de refaire
la vérification.

## 3. Preuves côté MS1 Django

### Consommateurs

`services/ms1-accounts/ops/consumers.py` :

```python
ACCOUNT_SUSPENDED_EVENTS = ("account.suspended", "user.suspended")
ACCOUNT_REACTIVATED_EVENTS = ("account.reactivated", "user.reactivated")
```

Files :

- `q.ms1-accounts.merchant.events` :
  `merchant.suspended`, `merchant.approved`, `merchant.reactivated`,
  `merchant.rejected`, `reservation.picked_up`, `shop.rating_updated`
- `q.ms1-accounts.account.events` :
  `account.suspended`, `account.reactivated`, `user.suspended`,
  `user.reactivated`
- `q.ms1-accounts.telegram.contact.received`
- `q.ms1-accounts.telegram.contact.rejected`

Bindings RabbitMQ vérifiés en direct : les quatre routing keys `merchant.*` et
les quatre routing keys `user.*` / `account.*` sont bien présentes.

### JWT

`services/ms1-accounts/ops/jwt_keys.py` :

```python
"roles": roles,
"mode": user.active_mode,
"shopStatus": shop_status,
"role": effective_role(user, roles),
```

Jeton réel de `larose@forsa.dz` (décodé) :

```json
{
  "roles": ["CUSTOMER", "MERCHANT"],
  "mode": "merchant",
  "shopStatus": "APPROVED",
  "role": "MERCHANT",
  "shopId": "2606f1e7-f2d6-44ff-ae06-a082982ffe5d"
}
```

### Tests

```text
Ran 14 tests
OK
```

## 4. Points restants (hors MS1)

1. **Frontend — `LoginPage.tsx`** : sur `mse4` / `develop`, c’est encore un
   stub. Sur `feature/ms1-accounts`, la page est déjà complète et appelle
   `POST /api/auth/login`, Telegram et Google. Le correctif de persistance de
   l’access token est appliqué dans `frontend/src/features/auth/services/authService.ts` :
   `setAccessToken()` écrit `forsa_access_token` dans `localStorage` et le
   supprime au logout. Tests frontend : **53/53 OK**, build OK.
2. **MS4 — `/merchant/reviews`** : le guard ne vérifie que `MERCHANT`. Le JWT
   contient désormais `shopStatus`, donc on peut ajouter
   `shopStatus === 'APPROVED'`. Idéalement, l’API MS4 doit aussi le vérifier
   côté serveur.
3. **MS5** : consommateurs de modération toujours manquants
   (`merchant.*`, `user.*`, `user.registered`).
4. **MS3** : `offer.expired` toujours non consommé.

## 5. Réponse prête à envoyer à Asma

> Hi Asma,
>
> Thanks for the detailed verification. I checked your findings against the
> current MS1 Django branch (`feature/ms1-accounts`, commit `f01dd80`).
>
> Important: your read-only verification was done on `mse4`, where
> `services/ms1-accounts` is still the old Node implementation. The Django MS1
> is on `feature/ms1-accounts` and is not merged into `mse4`/`develop` yet.
> That explains most of the discrepancies.
>
> Point by point:
>
> 1. **Account moderation events** — confirmed: MS4 publishes
>    `user.suspended` / `user.reactivated`. Django MS1 consumes both and keeps
>    `account.*` as legacy aliases.
> 2. **MS1 consumers** — on `feature/ms1-accounts`, MS1 consumes
>    `merchant.approved`, `merchant.rejected`, `merchant.suspended`,
>    `merchant.reactivated`, `user.suspended`, `user.reactivated`,
>    `reservation.picked_up`, `shop.rating_updated`, and the Telegram contact
>    events. The “only `merchant.suspended`” finding applies to the old Node
>    MS1 still present on `mse4`.
> 3. **JWT `shopStatus`** — the Django MS1 token includes `shopStatus`,
>    `roles[]`, `mode`, and the active `role`. Verified live with a merchant
>    login: `role=MERCHANT`, `mode=merchant`, `shopStatus=APPROVED`. The old
>    Node token on `mse4` indeed lacks it.
> 4. **`/my-trust`** — yes, it should require `CUSTOMER`; the current `mse4`
>    `App.tsx` already uses `RequireRole(['CUSTOMER'])`. No change needed.
> 5. **`RequireRole` refresh** — you were right: the guard reads
>    `localStorage`, but MS1 did not persist the access token there, so a
>    refresh could not restore the MS4 guard. Fixed on `feature/ms1-accounts`:
>    `setAccessToken()` now writes `forsa_access_token` to `localStorage` and
>    removes it on logout (frontend tests 53/53, build OK). `LoginPage.tsx` is
>    already a real implementation on `feature/ms1-accounts`; the stub is only
>    on `mse4`/`develop` and will be replaced by the merge.
> 6. **`/merchant/reviews`** — confirmed, it only checks `MERCHANT`. Now that
>    the JWT contains `shopStatus`, the guard can also require
>    `shopStatus === 'APPROVED'`; ideally MS4 should enforce it server-side
>    too.
> 7. **Timestamps** — `decidedAt`, `suspendedAt`, `reactivatedAt` are
>    compatible. MS1 uses `suspendedAt`/`reactivatedAt` for `user.*`;
>    `decidedAt` is not required for the current `merchant.*` handlers.
>
> Next step: merge/deploy `feature/ms1-accounts` into the integration branch
> and re-run the read-only verification against the Django MS1. Until then,
> `mse4` will keep the old MS1 behavior.
>
> Best,
> Hiba
