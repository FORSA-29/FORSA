# Contrat d'authentification partagé — FORSA

> Référence stable pour MS1 (Accounts), MS3 (Reservations) et MS4 (Trust & Moderation).
> Dernière mise à jour : 2026-12-09. Version de contrat : **1.1**.

MS1 est l'**unique** émetteur de jetons. Les autres services ne font que vérifier
la signature RS256 avec la clé publique MS1 ; ils ne créent jamais de JWT.

## 1. Endpoints

| Méthode | Route | Description |
|---|---|---|
| `POST` | `/api/auth/login` | Connexion e-mail + mot de passe |
| `POST` | `/api/auth/refresh` | Rotation du refresh token |
| `POST` | `/api/auth/logout` | Révocation du refresh token |
| `GET` | `/api/auth/jwks` | Clés publiques (JWKS) |
| `GET` | `/api/auth/public-key` | Clé publique : PEM par défaut, JSON `{publicKey, algorithm, issuer}` si `Accept: application/json` (Axios/MS4) ; `?output=pem\|json` pour forcer |
| `GET` | `/api/users/me` | Profil réel du porteur du jeton |

## 2. Login

Requête :

```json
{ "email": "client1@forsa.dz", "password": "Forsa2026!" }
```

Réponse `200` :

```json
{
  "user": {
    "id": "uuid",
    "phone": "+213550000010",
    "roles": ["CUSTOMER"],
    "activeMode": "customer",
    "status": "ACTIVE",
    "email": "client1@forsa.dz",
    "emailVerified": true,
    "fullName": "Client Un",
    "avatarUrl": null,
    "shop": null,
    "preferences": { "...": "..." }
  },
  "accessToken": "<JWT RS256>",
  "refreshToken": "<opaque hex>",
  "expiresIn": 900
}
```

Erreurs : `401 UNAUTHORIZED` (identifiants invalides), `403 FORBIDDEN`
(compte `SUSPENDED`/`DELETED`), `400 BAD_REQUEST` (payload invalide).

## 3. Refresh (rotation)

Requête :

```json
{ "refreshToken": "<opaque hex>" }
```

Réponse `200` :

```json
{
  "accessToken": "<nouveau JWT RS256>",
  "refreshToken": "<nouveau refresh token>",
  "expiresIn": 900
}
```

- L'ancien refresh token est **révoqué** à chaque rotation.
- Le rejeu d'un refresh token déjà consommé révoque la session (détection de vol).
- La réponse **ne contient pas** `user` : pour connaître les rôles après un
  refresh, il faut soit décoder le JWT, soit appeler `GET /api/users/me`.
- Un compte `SUSPENDED`/`DELETED` ne peut plus rafraîchir (`401`).

## 4. Access token (JWT)

- Algorithme : **RS256**, `kid` = `JWT_KEY_ID` (défaut `forsa-ms1-auth-v1`).
- `iss` = `forsa-ms1-accounts`.
- Durée : `JWT_ACCESS_TTL_SECONDS` (défaut 900 s / 15 min).

Claims :

| Claim | Type | Description |
|---|---|---|
| `sub` | string | UUID utilisateur |
| `roles` | string[] | `CUSTOMER`, `MERCHANT`, `ADMIN` |
| `mode` | string | Mode actif : `customer` ou `merchant` |
| `role` | string | Rôle **actif**, aligné sur `mode` : `MERCHANT` en mode merchant, `ADMIN` si le compte est admin, sinon `CUSTOMER`. Utilisable directement par `requireRole()` (MS3/MS4) |
| `shopStatus` | string \| null | `PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED` (majuscules) |
| `shopId` | string \| null | UUID boutique |
| `merchantId` | string \| null | UUID utilisateur commerçant |
| `email` | string | E-mail |
| `emailVerified` | boolean | E-mail vérifié |
| `phone` | string | Téléphone E.164 |
| `fullName` | string | Nom complet |
| `iat` / `exp` / `iss` | — | Standard JWT |

### Règle d'autorisation commerçant (MS3/MS4)

```ts
const isApprovedMerchant =
  payload.roles.includes('MERCHANT') && payload.shopStatus === 'APPROVED';
```

Ne **pas** utiliser `payload.role` ni `payload.mode` seuls : un commerçant dont
le mode actif est `customer` a `role = "CUSTOMER"` et `mode = "customer"`, mais
reste autorisé s'il a le rôle `MERCHANT` et une boutique `APPROVED`.

### Mode actif vs rôle

Depuis le 2026-12-09, `role` reflète le **rôle actif** et suit `mode` :

- `mode = "merchant"` + `roles` contient `MERCHANT` → `role = "MERCHANT"`
- `mode = "customer"` → `role = "CUSTOMER"` (même si le compte est aussi marchand)
- compte admin → `role = "ADMIN"` quel que soit le mode (l'admin navigue en
  mode customer côté frontend mais doit passer `requireRole('ADMIN')`).

`roles` reste la source de vérité pour les **droits** du compte (tous ses rôles).
Cela rend `@forsa/common.requireRole(...)` (MS3/MS4) directement fonctionnel :
avant, `role = roles[0]` valait `"CUSTOMER"` pour un commerçant seedé, d'où des
`403` sur les routes marchand.

Règle MS3 recommandée pour les actions marchand :

```ts
const canActAsMerchant =
  payload.mode === 'merchant' &&
  payload.roles.includes('MERCHANT') &&
  payload.shopStatus === 'APPROVED';
```

Si seul le droit (et non le mode courant) est testé, utiliser
`roles.includes('MERCHANT') && payload.shopStatus === 'APPROVED'`.

Le statut est en **MAJUSCULES**. Les services JavaScript doivent comparer
`'APPROVED'` (ou normaliser avec `toUpperCase()`).

### Règle administrateur (MS4)

```ts
const isAdmin = payload.roles.includes('ADMIN');
```

## 5. Vérification locale du jeton

1. Récupérer la JWKS MS1 (`GET /api/auth/jwks`) et sélectionner la clé `kid`.
2. Vérifier la signature RS256, `iss` et `exp`.
3. Refuser les comptes dont le statut applicatif est `SUSPENDED`/`DELETED`
   (`GET /api/users/me` ou cache court). Depuis le 2026-12-08, MS1 refuse
   aussi immédiatement ces jetons côté API.

## 6. Session côté frontend

- Access token : **mémoire uniquement** (pas de `localStorage`).
- Refresh token : `localStorage` (clé `forsa_refresh_token`), rotation à chaque usage.
- Au démarrage (F5 / nouvel onglet) : `restoreAuthSession()` échange le refresh
  token puis recharge `GET /api/users/me` **avant** d'afficher les routes.
- Garde de route partagée : `RequireRole` (`frontend/src/features/auth/components/RequireRole.tsx`).
  - pas de session → `/login` ;
  - compte suspendu/supprimé → `/account/suspended` ;
  - rôle manquant → `/403` ;
  - `ADMIN` passe toujours.

Exemple MS4 :

```tsx
<Route element={<RequireRole roles={['ADMIN']} />}>
  <Route path="/my-trust" element={<MyTrustPage />} />
</Route>

<Route element={<RequireRole roles={['MERCHANT']} />}>
  <Route path="/merchant/reviews" element={<MerchantReviewsPage />} />
</Route>
```

## 7. Propriété des événements de modération

| Événement | Émetteur | Consommateurs | Horodatage de déduplication |
|---|---|---|---|
| `merchant.submitted` | MS1 | MS4 | — |
| `shop.status_changed` | MS1 | MS2 | — |
| `account.status.changed` | MS1 | MS2, MS5 | — |
| `merchant.approved` | **MS4** | MS1, MS2, MS5 | `decidedAt` |
| `merchant.rejected` | **MS4** | MS1, MS2, MS5 | `decidedAt` |
| `merchant.suspended` | **MS4** | MS1, MS2, MS3, MS5 | `suspendedAt` |
| `merchant.reactivated` | **MS4** | MS1, MS2, MS3, MS5 | `reactivatedAt` |
| `account.suspended` | **MS4** | MS1, MS2, MS5 | `suspendedAt` |
| `account.reactivated` | **MS4** | MS1, MS2, MS5 | `reactivatedAt` |

MS1 ne republie **jamais** `merchant.approved|suspended|reactivated` ni
`account.suspended|reactivated` : il les consomme puis publie ses propres
événements d'état (`shop.status_changed`, `account.status.changed`).

MS1 consomme les événements de compte sur la file durable
`q.ms1-accounts.account.events` et les événements marchands sur
`q.ms1-accounts.merchant.events`.

## 8. Format d'erreur

```json
{
  "error": {
    "code": "EMAIL_ALREADY_EXISTS",
    "message": "Un compte existe déjà avec cette adresse e-mail.",
    "details": []
  }
}
```

## 9. Stabilité

Toute évolution cassante (renommage de claim, changement de casse, nouveau champ
obligatoire) doit être annoncée à MS3/MS4 avant merge et accompagnée d'une
montée de version de ce document.
