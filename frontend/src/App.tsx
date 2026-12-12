
import React from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation as useRouterLocation,
} from 'react-router-dom';

import { LocationProvider } from './features/catalogue/context/LocationContext';

import { MerchantLayout } from './features/catalogue/components/MerchantLayout';
import { ClientLayout } from './features/catalogue/components/ClientLayout';

import { HomePage } from './features/catalogue/pages/HomePage';
import { OfferDetailsPage } from './features/catalogue/pages/OfferDetailsPage';
import { ShopsMapViewPage } from './features/catalogue/pages/ShopsMapViewPage';

import { MerchantDashboardPage } from './features/catalogue/pages/MerchantDashboardPage';
import { MyOffersPage } from './features/catalogue/pages/MyOffersPage';
import { CreateOfferPage } from './features/catalogue/pages/CreateOfferPage';
import { EditOfferPage } from './features/catalogue/pages/EditOfferPage';

const AppRoutes: React.FC = () => {
  const location = useRouterLocation();

  // When an offer is opened from another page, keep that page in the background.
  const backgroundLocation = (
    location.state as { backgroundLocation?: typeof location } | null
  )?.backgroundLocation;

  return (
    <>
      <Routes location={backgroundLocation || location}>
        {/* MERCHANT LAYOUT */}
        <Route element={<MerchantLayout />}>
          <Route
            path="/merchant"
            element={<Navigate to="/merchant/dashboard" replace />}
          />
          <Route
            path="/merchant/dashboard"
            element={<MerchantDashboardPage />}
          />
          <Route
            path="/merchant/my-offers"
            element={<MyOffersPage />}
          />
          <Route
            path="/merchant/create-offer"
            element={<CreateOfferPage />}
          />
          <Route
            path="/merchant/edit-offer/:id"
            element={<EditOfferPage />}
          />
        </Route>

        {/* CLIENT LAYOUT */}
        <Route element={<ClientLayout />}>
          <Route path="/" element={<HomePage />} />
          {/* Page /explore supprimée dans devops : recherche et filtres sur l'accueil. */}
          <Route path="/explore" element={<Navigate to="/" replace />} />
          <Route path="/offers/:id" element={<OfferDetailsPage />} />
          <Route path="/map" element={<ShopsMapViewPage />} />
        </Route>

        {/* FALLBACK */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      {/* Render the offer popup above the page that opened it. */}
      {backgroundLocation && (
        <Routes>
          <Route path="/offers/:id" element={<OfferDetailsPage />} />
        </Routes>
      )}
    </>
  );
};

export const App: React.FC = () => {
  return (
    <LocationProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </LocationProvider>
  );
};

export default App;
