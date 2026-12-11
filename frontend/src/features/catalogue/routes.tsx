import { Route } from 'react-router-dom';

import { HomePage } from './pages/HomePage';
import { ExploreOffersPage } from './pages/ExploreOffersPage';
import { OfferDetailsPage } from './pages/OfferDetailsPage';
import { ShopsMapViewPage } from './pages/ShopsMapViewPage';
import { MerchantDashboardPage } from './pages/MerchantDashboardPage';
import { MyOffersPage } from './pages/MyOffersPage';
import { CreateOfferPage } from './pages/CreateOfferPage';
import { EditOfferPage } from './pages/EditOfferPage';

/**
 * Routes catalogue client (MS2 - rendues sous ClientLayout).
 */
export const catalogueClientRoutes = (
  <>
    <Route path="/home" element={<HomePage />} />
    <Route path="/explore" element={<ExploreOffersPage />} />
    <Route path="/offers/:id" element={<OfferDetailsPage />} />
    <Route path="/map" element={<ShopsMapViewPage />} />
  </>
);

/**
 * Routes catalogue commerçant (MS2 - rendues sous MerchantLayout).
 */
export const catalogueMerchantRoutes = (
  <>
    <Route path="/merchant/dashboard" element={<MerchantDashboardPage />} />
    <Route path="/merchant/my-offers" element={<MyOffersPage />} />
    <Route path="/merchant/create-offer" element={<CreateOfferPage />} />
    <Route path="/merchant/edit-offer/:id" element={<EditOfferPage />} />
  </>
);
