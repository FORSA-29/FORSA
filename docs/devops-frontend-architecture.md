# Architecture Frontend DevOps — Intégration MS1 à MS5

**Date** : 2026-12-11
**Branche socle** : `feature/ms1-accounts` (MS1 uniquement)

## 1. État constaté sur les branches de l'équipe

| Microservice | Branche analysée | Dossier frontend | Points d'écrasement / problèmes détectés |
|---|---|---|---|
| **MS1 (Accounts & Shops)** | `feature/ms1-accounts` | `features/{auth,account,profile,settings,shop}` + socle `components/ui`, `components/layout`, `context/`, `navigation/` | Socle complet (auth RS256, session, layouts, `RequireRole`, UI kit, sécurité). |
| **MS2 (Catalogue)** | `origin/feature/ms2-catalogue` | `features/catalogue/` | Modifie `App.tsx` directement ; embarque d'anciennes copies de `ClientLayout`, `MerchantLayout`, `MerchantSidebar`, `LocationModal`, `LocationContext` dans `features/catalogue/` ; `services/api.ts` pointe en dur sur `http://localhost:3002`. |
| **MS3 (Réservations)** | `origin/feature/ms3-reservations` | `features/reservations/` | Modifie `App.tsx` ; a ajouté des fichiers hors périmètre (`frontend/forsa_icon/`, `main.local-backup.tsx`, `tsconfig.tsbuildinfo`) ; `reservationsApi.ts` lit `localStorage.getItem('token')` au lieu d'`authFetch` (`forsa_access_token`) et appelle `http://localhost:3003` en dur ; route marchand non branchée. |
| **MS4 (Trust & Modération)** | `origin/mse4` | `features/trust/` | Modifie `App.tsx`, `MerchantSidebar.tsx` et `OfferDetailsPage.tsx` (MS2) ; duplique `RequireRole.tsx` (`allowedRoles`) et `adminAuth.ts` au lieu d'utiliser MS1 (`authService.ts` + `RequireRole`). |
| **MS5 (Notifications)** | `origin/feature/ms5-frontend` / `origin/feature/ms5-notifications-django` | `features/notifications/` | `ms5-frontend` utilise bien `authFetch` et `/api/notifications`, mais modifie `App.tsx`, `ClientLayout.tsx`, `HomePage.tsx`, `ProfilePage.tsx`, `vite.config.ts`. `ms5-notifications-django` contient le backend Django mais pas encore `features/notifications/`. |

---

## 2. Règle d'or anti-écrasement (DevOps)

Chaque équipe **ne possède que son dossier** `frontend/src/features/<domaine>/` :

| Équipe | Dossier exclusif | Exports attendus pour l'intégrateur |
|---|---|---|
| **MS1** | `features/auth`, `features/account`, `features/profile`, `features/settings`, `features/shop` + socle `components/`, `context/`, `navigation/`, `App.tsx`, `vite.config.ts` | Déjà en place sur `feature/ms1-accounts` |
| **MS2** | `frontend/src/features/catalogue/` | `routes.tsx` (`catalogueClientRoutes`, `catalogueMerchantRoutes`) + `navigation.ts` (`catalogueClientNav`, `catalogueMerchantNav`) |
| **MS3** | `frontend/src/features/reservations/` | `routes.tsx` (`reservationClientRoutes`, `reservationMerchantRoutes`) + `navigation.ts` (`reservationClientNav`, `reservationMerchantNav`) |
| **MS4** | `frontend/src/features/trust/` | `routes.tsx` (`trustClientRoutes`, `trustMerchantRoutes`, `trustAdminRoutes`) + `navigation.ts` (`trustClientNav`, `trustMerchantNav`) + composant `<OfferTrustPanel offerId shopId />` |
| **MS5** | `frontend/src/features/notifications/` | `routes.tsx` (`notificationClientRoutes`) + `navigation.ts` (`notificationClientNav`) + `<NotificationsProvider>` / `<NotificationBell />` |

### Fichiers protégés (modifiés uniquement par l'intégrateur DevOps / MS1)
- `frontend/src/App.tsx` (contient déjà les slots `[INTEGRATION]`)
- `frontend/src/navigation/client.ts` & `frontend/src/navigation/merchant.ts` (lus automatiquement par `MerchantSidebar.tsx`)
- `frontend/src/components/layout/*` (`ClientLayout`, `MerchantLayout`, `MerchantSidebar`, `LocationModal`)
- `frontend/src/context/LocationContext.tsx`
- `frontend/src/features/auth/services/authService.ts` & `frontend/src/features/auth/components/RequireRole.tsx`
- `frontend/vite.config.ts` & `frontend/package.json`

---

## 3. Contrats communs imposés à toutes les équipes

1. **Authentification & requêtes HTTP** :
   - Importer `authFetch`, `getAccessToken`, `getStoredUser` depuis `../auth/services/authService` (jamais `localStorage.getItem('token')`, jamais de token en dur).
   - Utiliser des chemins relatifs `/api/...` (jamais `http://localhost:300x` en dur) : `vite.config.ts` et Traefik routent automatiquement chaque préfixe (`/api/offers`, `/api/reservations`, `/api/reviews`, `/api/notifications`, `/api/...`).
2. **Garde de routes (`RequireRole`)** :
   - Importer `RequireRole` depuis `../auth` (compatible à la fois avec `roles={[...]}` et `allowedRoles={[...]}` et supporte `requireApprovedShop` pour les pages commerçant réservées aux boutiques `APPROVED`).
3. **Design & UI Kit partagé** :
   - Réutiliser les composants de `src/components/ui` (`BackButton`, `Header`, `Button`, `Banner`, `Chip`, `Modal`, etc.) et la palette FORSA (`#0b2c25`, `#17664e`, `#fffaf0`, `#dbf0dd`, police Poppins).
   - Pas de fil d'Ariane texte : utiliser `<BackButton />` (ou `Header` avec `backLabel`/`backTo`).
4. **Localisation** :
   - Importer `useLocation` depuis `../../context/LocationContext` (jamais créer un second `LocationContext`).
