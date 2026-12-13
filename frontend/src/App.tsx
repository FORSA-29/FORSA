import React, { useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';

import { LocationProvider } from './context/LocationContext';
import { MerchantLayout, ClientLayout } from './components/layout';
import { ScrollManager } from './components/layout/ScrollManager';
import {
  getAccessToken,
  getStoredRefreshToken,
  getStoredUser,
  restoreAuthSession,
} from './features/auth/services/authService';
import { RequireRole } from './features/auth';

// Routes MS1 (chaque domaine expose son propre routes.tsx)
import { authRoutes } from './features/auth/routes';
import { accountMerchantRoutes } from './features/account/routes';
import { shopMerchantRoutes } from './features/shop/routes';
import { profileClientRoutes } from './features/profile/routes';
import { settingsClientRoutes, settingsMerchantRoutes } from './features/settings/routes';
import { NotificationsPage } from './features/notifications/NotificationsPage';

// [INTEGRATION MS2/MS3/MS4/MS5] : Importer ici uniquement les routes.tsx des autres équipes :
// import { catalogueClientRoutes, catalogueMerchantRoutes } from './features/catalogue/routes';
// import { reservationClientRoutes, reservationMerchantRoutes } from './features/reservations/routes';
// import { trustClientRoutes, trustMerchantRoutes, trustAdminRoutes } from './features/trust/routes';
// import { notificationClientRoutes } from './features/notifications/routes';

// Dev Gallery (Lot R0) - STRICTEMENT réservé au mode développement
const DevUiGallery = import.meta.env.DEV
  ? React.lazy(() => import('./dev/DevUiGallery'))
  : null;

/**
 * Bootstrap de session : après un F5, l'access token (en mémoire) est perdu.
 * On échange le refresh token persistant contre un nouvel access token avant
 * de rendre les routes, sinon RootRedirect renverrait l'utilisateur au /welcome.
 */
const SessionBootstrap: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;

    const bootstrap = async () => {
      if (getStoredRefreshToken()) {
        await restoreAuthSession();
      }
      if (active) setReady(true);
    };

    void bootstrap();
    return () => {
      active = false;
    };
  }, []);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-[#0b2c25]">
        Chargement de votre session…
      </div>
    );
  }

  return <>{children}</>;
};

const RootRedirect: React.FC = () => {
  const token = getAccessToken();
  const user = getStoredUser();

  if (!token || !user) {
    return <Navigate to="/welcome" replace />;
  }

  if (user.status === 'SUSPENDED' || user.status === 'DELETED') {
    return <Navigate to="/account/suspended" replace />;
  }

  const storedMode = localStorage.getItem('forsa_active_mode');
  const effectiveMode = storedMode || user.activeMode || 'customer';

  if (effectiveMode === 'merchant' && user.roles?.includes('MERCHANT')) {
    return user.shop?.verificationStatus === 'APPROVED' ? (
      <Navigate to="/merchant/account" replace />
    ) : (
      <Navigate to="/merchant/status" replace />
    );
  }

  return <Navigate to="/profile" replace />;
};

export const App: React.FC = () => {
  return (
    <LocationProvider>
      <BrowserRouter>
        <SessionBootstrap>
          {/* Chaque nouvelle page démarre en haut (et Retour restaure la position) */}
          <ScrollManager />
          <Routes>
            {/* ESPACE COMMERÇANT (MS1 + slots MS2/MS3/MS4) */}
            <Route element={<RequireRole roles={['MERCHANT']}><MerchantLayout /></RequireRole>}>
              {accountMerchantRoutes}
              {shopMerchantRoutes}
              {settingsMerchantRoutes}
              {/* [INTEGRATION] {catalogueMerchantRoutes} */}
              {/* [INTEGRATION] {reservationMerchantRoutes} */}
              {/* [INTEGRATION] {trustMerchantRoutes} */}
            </Route>

            {/* ESPACE CLIENT (MS1 + slots MS2/MS3/MS4/MS5) */}
            <Route element={<RequireRole><ClientLayout /></RequireRole>}>
              {profileClientRoutes}
              {settingsClientRoutes}
              {/* Notifications client (MS1, dérivées des événements MS3 réels) */}
              <Route path="/notifications" element={<NotificationsPage />} />
              {/* [INTEGRATION] {catalogueClientRoutes} */}
              {/* [INTEGRATION] {reservationClientRoutes} */}
              {/* [INTEGRATION] {trustClientRoutes} */}
              {/* [INTEGRATION] {notificationClientRoutes} */}
            </Route>

            {/* AUTHENTIFICATION, STATUTS MARCHAND & LÉGAL (MS1) */}
            <Route path="/" element={<RootRedirect />} />
            {authRoutes}

            {/* [INTEGRATION MS4 Admin] : {trustAdminRoutes} */}

            {/* DEV ONLY ROUTE (Lot R0) */}
            {import.meta.env.DEV && DevUiGallery && (
              <Route
                path="/dev/ui"
                element={
                  <React.Suspense fallback={<div className="p-8">Chargement de la galerie UI...</div>}>
                    <DevUiGallery />
                  </React.Suspense>
                }
              />
            )}

            {/* REDIRECTIONS SÉCURISÉES EN MODE MS1 SEUL (à retirer lors de l'intégration MS2/MS3/MS5) */}
            <Route path="/explore" element={<Navigate to="/welcome" replace />} />
            <Route path="/map" element={<Navigate to="/welcome" replace />} />
            <Route path="/offers/*" element={<Navigate to="/welcome" replace />} />
            <Route path="/reservations" element={<Navigate to="/profile" replace />} />

            {/* FALLBACK */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </SessionBootstrap>
      </BrowserRouter>
    </LocationProvider>
  );
};

export default App;
