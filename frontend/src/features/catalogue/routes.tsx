import React from 'react';
import { Navigate, Route } from 'react-router-dom';

import { RequireRole } from '../auth';
import { HomePage } from './pages/HomePage';
import { OfferDetailsPage } from './pages/OfferDetailsPage';
import type { OfferTrustPanelComponent } from './pages/OfferDetailsPage';
import { ShopsMapViewPage } from './pages/ShopsMapViewPage';
import { MerchantDashboardPage } from './pages/MerchantDashboardPage';
import { MyOffersPage } from './pages/MyOffersPage';
import { PendingOffersPage } from './pages/PendingOffersPage';
import { CreateOfferPage } from './pages/CreateOfferPage';
import { EditOfferPage } from './pages/EditOfferPage';

export interface CatalogueRouteOptions {
  /**
   * Slot MS4 (`features/trust`) : composant `<OfferTrustPanel offerId shopId />`.
   * Laissé indéfini tant que MS4 n'est pas branché ; le détail garde alors son
   * rendu d'avis statique.
   */
  OfferTrustPanel?: OfferTrustPanelComponent;
}

/**
 * Routes consultation MS2 — LECTURE SEULE, publiques (visiteur inclus).
 *
 * Le visiteur non connecté peut parcourir les offres, ouvrir le détail et
 * la carte (les API MS2 GET sont publiques) ; il ne peut PAS réserver :
 * la création de réservation est MS3, montée plus loin dans l'espace
 * client protégé, et exige une session MS1 + e-mail vérifié (F2.5 du CdC).
 * L'intégrateur monte ces routes HORS du garde de session (ex.
 * `cataloguePublicRoutes` dans App.tsx), dans le layout client.
 *
 * Export de fabrique pour injecter le panneau MS4 sans importer `features/trust`
 * ici : `createCatalogueClientRoutes({ OfferTrustPanel })`.
 */
export const createCatalogueClientRoutes = ({
  OfferTrustPanel,
}: CatalogueRouteOptions = {}) => (
  <>
    {/* "/" reste sur RootRedirect (MS1) dans App.tsx : la home MS2 est sur /home */}
    <Route path="/home" element={<HomePage />} />
    {/* Page de résultats de recherche supprimée : recherche et filtres
        s'appliquent sur place sur l'accueil. Ancien lien redirigé. */}
    <Route path="/explore" element={<Navigate to="/home" replace />} />
    <Route
      path="/offers/:id"
      element={<OfferDetailsPage TrustPanel={OfferTrustPanel} />}
    />
    <Route path="/map" element={<ShopsMapViewPage />} />
  </>
);

/** Routes publiques visiteur/client (sans panneau MS4) — lecture seule MS2. */
export const cataloguePublicRoutes = createCatalogueClientRoutes();

/** Alias historique des intégrateurs : mêmes routes de consultation MS2. */
export const catalogueClientRoutes = createCatalogueClientRoutes();

/**
 * Routes marchand MS2 — protégées par le rôle MERCHANT et une boutique APPROVED.
 * L'intégrateur les monte dans `MerchantLayout` (le guard est idempotent).
 */
export const catalogueMerchantRoutes = (
  <Route
    element={
      <RequireRole roles={['MERCHANT']} requireApprovedShop />
    }
  >
    <Route path="/merchant/dashboard" element={<MerchantDashboardPage />} />
    <Route path="/merchant/my-offers" element={<MyOffersPage />} />
    <Route path="/merchant/pending-offers" element={<PendingOffersPage />} />
    <Route path="/merchant/create-offer" element={<CreateOfferPage />} />
    <Route path="/merchant/edit-offer/:id" element={<EditOfferPage />} />
  </Route>
);
