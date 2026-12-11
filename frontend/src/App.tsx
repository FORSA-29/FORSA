import React, { useEffect, useState } from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
} from 'react-router-dom';

import { LocationProvider } from './context/LocationContext';
import { MerchantLayout, ClientLayout } from './components/layout';
import {
  getAccessToken,
  getStoredRefreshToken,
  getStoredUser,
  restoreAuthSession,
} from './features/auth/services/authService';

// Shop & Commerce MS1
import { ShopEditPage } from './features/shop';

// Hub Commerçant & Paramètres MS1 (Espace 3)
import {
  MerchantAccountPage,
  MerchantEditProfilePage,
  MerchantPreferencesPage,
  MerchantChangeEmailPage,
  MerchantPasswordPage,
  MerchantPendingPage,
} from './features/account';

// Profil & Compte MS1 (Espace 2)
import {
  ProfilePage,
  EditProfilePage,
  EditPhotoPage,
  ChangeEmailPage,
  ChangePhonePage,
  LocationPage,
} from './features/profile';

import {
  SettingsPage,
  SecuritySettingsPage,
  ModeSwitchPage,
  AccountDangerPage,
  AccountDangerPage as DeleteAccountPage,
} from './features/settings';

// Suite Authentification Telegram & Profil MS1 (Espace 1)
import {
  WelcomePage,
  RoleChoicePage,
  LoginPage,
  RegisterPage,
  PendingValidationPage,
  VerifyEmailPage,
  VerifyPhonePage,
  ForgotPasswordPage,
  ResetPasswordPage,
  SocialChooseSpacePage,
  SocialAddPhonePage,
  SocialLinkedPage,
  SocialAccountExistsPage,
  MerchantStatusPage,
  AccountSuspendedPage,
  MerchantDocumentsPage,
  DocumentResubmitPage,
  AccessDeniedPage,
  SessionExpiredPage,
  TermsPage,
  RequireRole,
} from './features/auth';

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
        <Routes>
          {/* MERCHANT LAYOUT (MS1 - Espace 3) */}
          <Route element={<RequireRole roles={['MERCHANT']}><MerchantLayout /></RequireRole>}>
            <Route
              path="/merchant"
              element={<Navigate to="/merchant/account" replace />}
            />
            <Route
              path="/merchant/dashboard"
              element={<Navigate to="/merchant/account" replace />}
            />
            <Route
              path="/merchant/shop"
              element={<ShopEditPage />}
            />
            <Route
              path="/merchant/shop/edit"
              element={<ShopEditPage />}
            />
            <Route
              path="/merchant/account"
              element={<MerchantAccountPage />}
            />
            <Route
              path="/merchant/account/pending"
              element={<MerchantPendingPage />}
            />
            <Route
              path="/merchant/account/edit-profile"
              element={<MerchantEditProfilePage />}
            />
            <Route
              path="/merchant/account/preferences"
              element={<MerchantPreferencesPage />}
            />
            <Route
              path="/merchant/notifications"
              element={<Navigate to="/merchant/account/preferences" replace />}
            />
            <Route
              path="/merchant/account/change-email"
              element={<MerchantChangeEmailPage />}
            />
            <Route
              path="/merchant/account/password"
              element={<MerchantPasswordPage />}
            />
            <Route
              path="/merchant/mode"
              element={<ModeSwitchPage />}
            />
            <Route
              path="/merchant/account/delete"
              element={<DeleteAccountPage />}
            />
          </Route>

          {/* CLIENT LAYOUT (MS1 - Espace 2) */}
          <Route element={<RequireRole><ClientLayout /></RequireRole>}>
            <Route path="/location" element={<LocationPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/profile/edit" element={<EditProfilePage />} />
            <Route path="/profile/photo" element={<EditPhotoPage />} />
            <Route path="/profile/email" element={<ChangeEmailPage />} />
            <Route path="/profile/phone" element={<ChangePhonePage />} />
            <Route path="/profile/location" element={<LocationPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/settings/security" element={<SecuritySettingsPage />} />
            <Route path="/settings/mode" element={<ModeSwitchPage />} />
            <Route path="/settings/account" element={<AccountDangerPage />} />
            <Route path="/settings/danger" element={<AccountDangerPage />} />
            <Route path="/account/danger" element={<AccountDangerPage />} />
            <Route path="/mode-switch" element={<ModeSwitchPage />} />
          </Route>

          {/* AUTHENTICATION SUITE MS1 (Espace 1 - Screens 01 à 23) */}
          <Route path="/" element={<RootRedirect />} />
          <Route path="/welcome" element={<WelcomePage />} />
          <Route path="/role" element={<RoleChoicePage />} />
          <Route path="/role-select" element={<RoleChoicePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/register/merchant" element={<RegisterPage />} />
          <Route path="/register/merchant/shop" element={<RegisterPage />} />
          <Route path="/register/merchant/docs" element={<RegisterPage />} />
          <Route path="/register/pending" element={<PendingValidationPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/verify-phone" element={<VerifyPhonePage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/auth/social/choose" element={<SocialChooseSpacePage />} />
          <Route path="/auth/social/phone" element={<SocialAddPhonePage />} />
          <Route path="/auth/social/linked" element={<SocialLinkedPage />} />
          <Route path="/auth/social/exists" element={<SocialAccountExistsPage />} />

          {/* STATUTS & ACCÈS MARCHAND */}
          <Route path="/merchant/status" element={<RequireRole><MerchantStatusPage /></RequireRole>} />
          <Route path="/merchant/documents" element={<RequireRole><MerchantDocumentsPage /></RequireRole>} />
          <Route path="/merchant/documents/resubmit" element={<RequireRole><DocumentResubmitPage /></RequireRole>} />
          <Route path="/account/suspended" element={<AccountSuspendedPage />} />
          <Route path="/403" element={<AccessDeniedPage />} />
          <Route path="/access-denied" element={<AccessDeniedPage />} />
          <Route path="/401" element={<SessionExpiredPage />} />
          <Route path="/session-expired" element={<SessionExpiredPage />} />

          {/* CONDITIONS & CONFIDENTIALITÉ (Loi 18-07) */}
          <Route path="/cgu" element={<TermsPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/conditions" element={<TermsPage />} />
          <Route path="/confidentialite" element={<TermsPage />} />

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

          {/* REDIRECTIONS SÉCURISÉES POUR PAGES HORS-MS1 (MS2, MS3, MS5) */}
          <Route path="/notifications" element={<Navigate to="/profile" replace />} />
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
