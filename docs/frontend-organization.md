# Organisation du frontend partagé et stratégie de merge

> Contexte : toutes les équipes (MS1 à MS5) ajoutent des pages dans le **même
> frontend React**. Le problème n'est pas le merge Git en lui-même, mais le fait
> que plusieurs branches modifient les mêmes fichiers (`App.tsx`,
> `MerchantSidebar`, `package-lock.json`) et que certaines branches suppriment
> les pages des autres pour « isoler » leur périmètre.

## 1. Principe de base

**Il n'y a qu'un seul frontend.** Les microservices sont des backends ; le
frontend est une SPA unique qui appelle MS1, MS2, MS3, MS4 et MS5 via HTTP.

Le frontend doit donc être découpé **par domaine fonctionnel**, pas par
microservice ni par branche :

- chaque équipe possède un dossier `frontend/src/features/<domaine>/` ;
- chaque équipe expose ses routes dans un fichier `routes.tsx` ;
- `App.tsx` ne fait que **composer** les routes, il ne contient plus les pages ;
- les fichiers partagés sont modifiés par l'**intégrateur**, pas par chaque
  équipe.

C'est ce qui évite les conflits : au lieu de réécrire `App.tsx` à chaque merge,
chaque équipe ajoute un fichier de routes dans son propre dossier.

---

## 2. Arborescence cible

```text
frontend/src/
├── app/
│   ├── App.tsx                 # composition uniquement
│   ├── providers.tsx           # LocationProvider, SessionBootstrap...
│   └── routes.tsx              # assemble les routes de toutes les features
│
├── components/
│   ├── layout/                 # ClientLayout, MerchantLayout, sidebars
│   │   ├── MerchantSidebar.tsx
│   │   └── ClientLayout.tsx
│   └── ui/                     # boutons, modales, dropzone...
│
├── lib/
│   ├── http.ts                 # fetch + Authorization + refresh sur 401
│   ├── storage.ts              # clés localStorage partagées
│   └── auth.ts                 # getStoredUser, getAccessToken...
│
├── features/
│   ├── auth/                   # MS1 : login, register, OTP, reset, guards
│   │   ├── pages/
│   │   ├── components/
│   │   ├── services/authService.ts
│   │   └── routes.tsx
│   ├── account/                # MS1 : espace commerçant, documents
│   │   └── routes.tsx
│   ├── profile/                # MS1 : profil client
│   │   └── routes.tsx
│   ├── settings/               # MS1 : paramètres, mode, sécurité
│   │   └── routes.tsx
│   ├── shop/                   # MS1 : boutique
│   │   └── routes.tsx
│   ├── catalogue/              # MS2 : accueil, offres, panier, carte
│   │   ├── pages/
│   │   └── routes.tsx
│   ├── reservations/           # MS3 : réservations
│   │   └── routes.tsx
│   ├── trust/                  # MS4 : avis, signalements, admin, my-trust
│   │   └── routes.tsx
│   └── notifications/          # MS5 : notifications
│       └── routes.tsx
│
└── navigation/
    ├── merchant.ts             # éléments de menu espace commerçant
    └── client.ts               # éléments de menu espace client
```

Chaque dossier `features/<domaine>/` est la **zone de propriété** d'une équipe.
Une équipe ne modifie pas les dossiers des autres.

---

## 3. Qui possède quoi

| Pages / fonctionnalités | Dossier | Propriétaire |
|---|---|---|
| Login, inscription, OTP, mot de passe oublié, guards, session | `features/auth` | MS1 |
| Profil client, photo, e-mail, téléphone | `features/profile` | MS1 |
| Paramètres, mode client/commerçant, sécurité, suppression | `features/settings` | MS1 |
| Espace commerçant, dépôt de dossier, documents | `features/account` + `features/shop` | MS1 |
| Accueil, catalogue, offres, panier, carte | `features/catalogue` | MS2 |
| Réservations client et commerçant | `features/reservations` | MS3 |
| Avis, signalements, `/my-trust`, administration Trust | `features/trust` | MS4 |
| Notifications | `features/notifications` | MS5 |

**Point important :** l'authentification, la session, les guards et les layouts
appartiennent à **MS1**. MS2/MS3/MS4/MS5 ne doivent pas réimplémenter un
`LoginPage`, un `authService` ou un `RequireRole` parallèle. Ils consomment les
fonctions partagées de `features/auth/services/authService.ts` et le guard
commun.

C'est exactement le problème actuel de MS4 : `features/trust/services/adminAuth.ts`
duplique la gestion du token. À terme, il doit utiliser le même stockage
(`forsa_refresh_token`, `forsa_user`, `forsa_access_token`) et le même
`authFetch`. On peut le faire dans la branche d'intégration.

---

## 4. Routes par feature

### `features/trust/routes.tsx`

```tsx
import { Route } from 'react-router-dom';
import { MerchantReviewsPage } from './pages/MerchantReviewsPage';
import { MyTrustActivityPage } from './pages/MyTrustActivityPage';
import { RequireRole } from '../auth/components/RequireRole';

export const trustClientRoutes = (
  <Route
    path="/my-trust"
    element={
      <RequireRole roles={['CUSTOMER']}>
        <MyTrustActivityPage />
      </RequireRole>
    }
  />
);

export const trustMerchantRoutes = (
  <Route
    path="/merchant/reviews"
    element={
      <RequireRole roles={['MERCHANT']}>
        <MerchantReviewsPage />
      </RequireRole>
    }
  />
);
```

### `features/reservations/routes.tsx`

```tsx
export const reservationClientRoutes = (
  <>
    <Route path="/reservations" element={<MyReservationsPage />} />
    <Route path="/reservations/:id" element={<ReservationDetailsPage />} />
  </>
);
```

### `features/catalogue/routes.tsx`

```tsx
export const catalogueClientRoutes = (
  <>
    <Route path="/" element={<HomePage />} />
    <Route path="/explore" element={<ExploreOffersPage />} />
    <Route path="/offers/:id" element={<OfferDetailsPage />} />
    <Route path="/map" element={<ShopsMapViewPage />} />
  </>
);

export const catalogueMerchantRoutes = (
  <>
    <Route path="/merchant/dashboard" element={<MerchantDashboardPage />} />
    <Route path="/merchant/offers" element={<MyOffersPage />} />
    <Route path="/merchant/create-offer" element={<CreateOfferPage />} />
  </>
);
```

### `App.tsx` / `app/routes.tsx`

```tsx
<Routes>
  {/* Espace commerçant */}
  <Route
    element={
      <RequireRole roles={['MERCHANT']}>
        <MerchantLayout />
      </RequireRole>
    }
  >
    {merchantAccountRoutes}
    {shopRoutes}
    {catalogueMerchantRoutes}
    {trustMerchantRoutes}
    {reservationMerchantRoutes}
  </Route>

  {/* Espace client */}
  <Route
    element={
      <RequireRole>
        <ClientLayout />
      </RequireRole>
    }
  >
    {profileRoutes}
    {settingsRoutes}
    {catalogueClientRoutes}
    {trustClientRoutes}
    {reservationClientRoutes}
    {notificationRoutes}
  </Route>

  {authRoutes}
  {adminRoutes}
</Routes>
```

Ainsi, quand MS4 merge, il ajoute `trustMerchantRoutes` et `trustClientRoutes`
dans son dossier ; la modification d'`App.tsx` se limite à deux lignes.

---

## 5. Navigation : éviter de réécrire `MerchantSidebar`

Aujourd'hui, MS4 modifie `MerchantSidebar.tsx` pour ajouter `/merchant/reviews`
et `/my-trust`, alors que MS1 a déplacé ce fichier. Résultat : conflit.

Solution : chaque feature exporte ses entrées de menu.

```ts
// features/trust/navigation.ts
export const trustMerchantNav = [
  { label: 'Avis', to: '/merchant/reviews', icon: Star },
];

export const trustClientNav = [
  { label: 'Mon activité Trust', to: '/my-trust', icon: Star },
];
```

```ts
// navigation/merchant.ts
import { trustMerchantNav } from '../features/trust/navigation';
import { reservationMerchantNav } from '../features/reservations/navigation';

export const merchantNav = [
  ...baseMerchantNav,
  ...reservationMerchantNav,
  ...trustMerchantNav,
];
```

La sidebar lit `merchantNav`. Chaque équipe ajoute une ligne dans
`navigation/merchant.ts` ; le conflit est minime et facile à résoudre.

---

## 6. Règles de merge

### À faire

- Chaque équipe ne modifie que `frontend/src/features/<son-domaine>/` et son
  fichier `navigation.ts`.
- Chaque équipe ajoute ses routes dans son `routes.tsx`.
- Les fichiers partagés (`App.tsx`, `components/layout`, `lib/`, `package.json`,
  `package-lock.json`, `docs/events.md`) sont modifiés par l'intégrateur.
- Les guards et l'authentification restent dans `features/auth` (MS1).
- Avant un merge : `npm test` et `npm run build`.

### À ne pas faire

- Supprimer les pages des autres équipes pour « isoler » son périmètre.
- Réécrire `App.tsx` avec seulement ses propres routes.
- Faire `git checkout --ours` / `--theirs` sur `App.tsx`.
- Committer `package-lock.json` sans `npm install` après merge.
- Créer un deuxième `LoginPage` ou un deuxième `authService` dans un autre
  service.

### Résolution des conflits

| Type de conflit | Règle |
|---|---|
| Fichier dans `features/<domaine>/` | Le propriétaire du domaine décide |
| `App.tsx` / `app/routes.tsx` | L'intégrateur fusionne les routes des deux côtés |
| `MerchantSidebar` / `navigation` | Fusionner les entrées de menu, ne pas écraser |
| `package-lock.json` | Régénérer avec `npm install`, jamais résoudre à la main |
| `docs/events.md` | Fusionner les deux catalogues d'événements |

---

## 7. Ordre de merge recommandé

1. **MS1** : auth, session, layouts, routes de base, profil, paramètres,
   espace commerçant. C'est la fondation.
2. **MS2** : déjà dans `develop` ; vérifier que le merge MS1 n'a pas supprimé
   ses pages.
3. **MS4** : avis, signalements, admin Trust, `/my-trust`,
   `/merchant/reviews`.
4. **MS3** : réservations.
5. **MS5** : notifications.

MS4 avant MS3/MS5 parce que MS4 ajoute l'intégration des avis sur les offres
MS2 et les routes Trust ; MS3/MS5 ajoutent ensuite leurs propres routes.

---

## 8. Plan concret pour la branche MS1 actuelle

La branche `feature/ms1-accounts` n'est pas mergeable telle quelle : son commit
`4abff92` supprime 20 fichiers frontend MS2/MS4/MS5 et réécrit `App.tsx` avec
les seules routes MS1.

Deux options :

### Option A — Corriger la branche MS1

1. Restaurer les fichiers supprimés depuis `origin/develop`.
2. Découper `App.tsx` en fichiers `routes.tsx` par feature.
3. Réintégrer les routes MS2 dans `App.tsx`.
4. Pousser la branche corrigée.
5. Merger MS1 dans `develop`.

### Option B — Branche d'intégration (recommandée)

1. Créer `integration/ms1-ms4` depuis `origin/develop`.
2. Merger `feature/ms1-accounts` dedans.
3. Résoudre les suppressions en gardant les fichiers MS2/MS4/MS5 de `develop`.
4. Merger `mse4` dedans.
5. Fusionner `App.tsx` et `MerchantSidebar` à la main.
6. Tester, puis merger `integration/ms1-ms4` dans `develop`.

L'option B est plus sûre : elle ne touche pas à la branche MS1 tant que
l'intégration n'est pas validée, et elle permet de résoudre les conflits MS1 +
MS4 en une seule fois.

---

## 9. Résumé

- **Un seul frontend**, découpé par domaine dans `features/`.
- **MS1 possède l'authentification, la session et les layouts.**
- **Chaque équipe possède son dossier `features/<domaine>/` et son `routes.tsx`.**
- **`App.tsx` ne fait que composer les routes.**
- **Les fichiers partagés sont résolus par l'intégrateur.**
- **Ordre : MS1 → MS2 (déjà là) → MS4 → MS3 → MS5.**
- **Ne jamais supprimer les pages des autres équipes pour isoler sa branche.**
