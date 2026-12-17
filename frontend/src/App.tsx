import React, { useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';

import { LocationProvider } from './context/LocationContext';
import { MerchantLayout, ClientLayout } from './components/layout';
import { ScrollManager } from './components/layout/ScrollManager';
import {
  getAccessToken,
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

// [INTEGRATION MS2/MS3/MS4/MS5] : Importer ici uniquement les routes.tsx des autres équipes :
import { catalogueMerchantRoutes, createCatalogueClientRoutes } from './features/catalogue/routes';
import { reservationClientRoutes, reservationMerchantRoutes } from './features/reservations/routes';
import { NotificationsPage } from './features/notifications/NotificationsPage';
import { trustClientRoutes, trustMerchantRoutes, trustAdminRoutes } from './features/trust/routes';
import { OfferTrustPanel } from './features/trust/components/OfferTrustPanel';

const cataloguePublicRoutes = createCatalogueClientRoutes({ OfferTrustPanel });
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
      // Le refresh token vit dans un cookie `HttpOnly` : impossible de savoir
      // depuis JavaScript s'il existe. On tente donc toujours la restauration ;
      // un visiteur anonyme reçoit simplement un 401 (aucun jeton en mémoire).
      // Garde-fou : ne jamais bloquer indéfiniment l'interface si le backend met
      // plus de 4 secondes à répondre au démarrage.
      try {
        await Promise.race([
          restoreAuthSession(),
          new Promise<void>((resolve) => setTimeout(resolve, 4000)),
        ]);
      } finally {
        if (active) setReady(true);
      }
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

  // Client connecté : toujours l'Accueil (plus le profil) après connexion/inscription.
  return <Navigate to="/home" replace />;
};

/**
 * Garde allégée des pages catalogue PUBLIQUES (visiteur).
 * Aucune session exigée : le visiteur consulte les offres MS2 en lecture
 * seule (UC-VIS-04…07 / F2.1–F2.4 du CdC). Seul un compte déjà connu mais
 * suspendu/supprimé est écarté, comme dans RequireRole ; la réservation
 * reste protégée ailleurs (espace client MS3, session MS1 + e-mail vérifié).
 */
const PublicCatalogueGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const user = getStoredUser();
  if (user && (user.status === 'SUSPENDED' || user.status === 'DELETED')) {
    return <Navigate to="/account/suspended" replace />;
  }
  return <>{children}</>;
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
              {catalogueMerchantRoutes}
              {reservationMerchantRoutes}
              {trustMerchantRoutes}
            </Route>

            {/* VISITEUR + CLIENT — consultation catalogue MS2 en lecture seule.
                Aucune session requise : le visiteur voit les offres, les
                catégories, le détail et la carte ; toute action (panier
                confirmé, réservation MS3) exige la session MS1 plus bas. */}
            <Route element={<PublicCatalogueGuard><ClientLayout /></PublicCatalogueGuard>}>
              {cataloguePublicRoutes}
            </Route>

            {/* ESPACE CLIENT PROTÉGÉ (MS1 + slots MS3/MS4/MS5) */}
            <Route element={<RequireRole><ClientLayout /></RequireRole>}>
              {profileClientRoutes}
              {settingsClientRoutes}
              {reservationClientRoutes}
              <Route path="/notifications" element={<NotificationsPage />} />
              {trustClientRoutes}
              {/* [INTEGRATION] {notificationClientRoutes} */}
            </Route>

            {/* AUTHENTIFICATION, STATUTS MARCHAND & LÉGAL (MS1) */}
            <Route path="/" element={<RootRedirect />} />
            {authRoutes}

            {trustAdminRoutes}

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

            {/* /notifications (client) est rendu dans l'espace client ci-dessus ;
                /merchant/notifications dans les routes commerçant MS1. Le contenu
                sera alimenté par MS5 quand il sera intégré à devops. */}

            {/* FALLBACK */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </SessionBootstrap>
      </BrowserRouter>
    </LocationProvider>
  );
};

export default App;
