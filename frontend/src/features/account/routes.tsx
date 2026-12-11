import { Navigate, Route } from 'react-router-dom';

import {
  MerchantAccountPage,
  MerchantEditProfilePage,
  MerchantPreferencesPage,
  MerchantChangeEmailPage,
  MerchantPasswordPage,
  MerchantPendingPage,
} from './index';
import { AccountDangerPage } from '../settings';

/**
 * Routes du hub commerçant MS1 (Espace 3, rendues sous MerchantLayout).
 */
export const accountMerchantRoutes = (
  <>
    <Route path="/merchant" element={<Navigate to="/merchant/account" replace />} />
    <Route path="/merchant/dashboard" element={<Navigate to="/merchant/account" replace />} />
    <Route path="/merchant/account" element={<MerchantAccountPage />} />
    <Route path="/merchant/account/pending" element={<MerchantPendingPage />} />
    <Route path="/merchant/account/edit-profile" element={<MerchantEditProfilePage />} />
    <Route path="/merchant/account/preferences" element={<MerchantPreferencesPage />} />
    <Route
      path="/merchant/notifications"
      element={<Navigate to="/merchant/account/preferences" replace />}
    />
    <Route path="/merchant/account/change-email" element={<MerchantChangeEmailPage />} />
    <Route path="/merchant/account/password" element={<MerchantPasswordPage />} />
    <Route path="/merchant/account/delete" element={<AccountDangerPage />} />
  </>
);
