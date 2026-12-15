import React from 'react';
import { Route } from 'react-router-dom';

import { RequireAdmin } from './components/RequireAdmin';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { MerchantReviewsPage } from './pages/MerchantReviewsPage';
import { MyTrustActivityPage } from './pages/MyTrustActivityPage';

/**
 * Routes MS4 consommées par l'`App.tsx` DevOps :
 * - `trustMerchantRoutes` : slot marchand (déjà protégé MERCHANT + MerchantLayout)
 * - `trustClientRoutes` : slot client protégé (ClientLayout)
 * - `trustAdminRoutes` : administration (login dédié + RequireAdmin)
 */
export const trustMerchantRoutes = (
  <>
    <Route path="/merchant/reviews" element={<MerchantReviewsPage />} />
  </>
);

export const trustClientRoutes = (
  <>
    <Route path="/my-trust" element={<MyTrustActivityPage />} />
  </>
);

export const trustAdminRoutes = (
  <>
    <Route path="/admin/login" element={<AdminLoginPage />} />
    <Route
      path="/admin"
      element={
        <RequireAdmin>
          <AdminDashboardPage />
        </RequireAdmin>
      }
    />
    {/* Alias direct vers la file de confirmation manuelle des dates (OCR) */}
    <Route
      path="/admin/ocr"
      element={
        <RequireAdmin>
          <AdminDashboardPage />
        </RequireAdmin>
      }
    />
  </>
);
