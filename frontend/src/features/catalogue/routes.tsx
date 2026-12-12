import React from 'react';
import { Navigate, Route } from 'react-router-dom';

import { RequireRole } from '../auth';
import { HomePage } from './pages/HomePage';
import { OfferDetailsPage } from './pages/OfferDetailsPage';
import type { OfferTrustPanelComponent } from './pages/OfferDetailsPage';
import { ShopsMapViewPage } from './pages/ShopsMapViewPage';
import { MerchantDashboardPage } from './pages/MerchantDashboardPage';
import { MyOffersPage } from './pages/MyOffersPage';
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
 * Routes client MS2 — montées par l'intégrateur dans le layout client.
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

/** Routes client par défaut (sans panneau MS4). */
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
    <Route path="/merchant/create-offer" element={<CreateOfferPage />} />
    <Route path="/merchant/edit-offer/:id" element={<EditOfferPage />} />
  </Route>
);
