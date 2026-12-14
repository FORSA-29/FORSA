# Frontend — Confiance, Avis & Modération 👤 Rafes Maroua

**Responsable :** Rafes Maroua  
**Microservice associé :** `services/ms4-trust` (Port 3004)  

---

## 🎨 Écrans et Composants implémentés :
1. **`components/ReviewSection.tsx`** :
   - Évaluation par étoiles (1 à 5) + commentaire (débloqué uniquement après retrait `reservation.picked_up`, redirection `/login?redirect=...` pour les visiteurs).
2. **`components/ReportModal.tsx`** :
   - Formulaire modal de signalement d'anomalie (motif, description, photo preuve optionnelle) avec suivi du seuil de 5 signalements distincts.
3. **`pages/MyTrustActivityPage.tsx`** :
   - Vue client : « Mes avis publiés » et « Mes signalements ».
4. **`pages/MerchantReviewsPage.tsx`** :
   - Vue commerçant : note moyenne, répartition par étoiles et liste des avis clients reçus.
5. **`pages/AdminDashboardPage.tsx`** :
   - Panneau Admin complet : KPIs, liste + fiche détails + visionneuse sécurisée des 3 documents légaux, modération des offres, gestion des utilisateurs & sanctions, signalements avec jauge `X/5`, modération des avis, file OCR manuelle, et journal d'audit.

---

## 🔗 Intégration dans les routes partagées (`App.tsx` & `OfferDetailsPage.tsx`)
Pour respecter le cloisonnement de branche `mse4` sans modifier les fichiers partagés, ajouter lors de la phase d'intégration sur `develop` :
- Dans `frontend/src/App.tsx` :
  ```tsx
  import {
    AdminDashboardPage,
    MyTrustActivityPage,
    MerchantReviewsPage,
  } from './features/trust';
  // ...
  <Route path="/admin" element={<AdminDashboardPage />} />
  <Route path="/my-trust" element={<MyTrustActivityPage />} />
  <Route path="/merchant/reviews" element={<MerchantReviewsPage />} />
  ```
- Dans `frontend/src/features/catalogue/pages/OfferDetailsPage.tsx` :
  ```tsx
  import { ReviewSection, ReportModal } from '../../trust';
  ```
