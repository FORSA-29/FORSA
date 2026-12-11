import { Route } from 'react-router-dom';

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
} from './index';

/**
 * Routes d'authentification, statuts marchand et pages légales (MS1).
 */
export const authRoutes = (
  <>
    {/* Suite Authentification MS1 (Screens 01 à 23) */}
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

    {/* Statuts & accès marchand */}
    <Route
      path="/merchant/status"
      element={
        <RequireRole>
          <MerchantStatusPage />
        </RequireRole>
      }
    />
    <Route
      path="/merchant/documents"
      element={
        <RequireRole>
          <MerchantDocumentsPage />
        </RequireRole>
      }
    />
    <Route
      path="/merchant/documents/resubmit"
      element={
        <RequireRole>
          <DocumentResubmitPage />
        </RequireRole>
      }
    />
    <Route path="/account/suspended" element={<AccountSuspendedPage />} />
    <Route path="/403" element={<AccessDeniedPage />} />
    <Route path="/access-denied" element={<AccessDeniedPage />} />
    <Route path="/401" element={<SessionExpiredPage />} />
    <Route path="/session-expired" element={<SessionExpiredPage />} />

    {/* Conditions & confidentialité (Loi 18-07) */}
    <Route path="/cgu" element={<TermsPage />} />
    <Route path="/terms" element={<TermsPage />} />
    <Route path="/conditions" element={<TermsPage />} />
    <Route path="/confidentialite" element={<TermsPage />} />
  </>
);
