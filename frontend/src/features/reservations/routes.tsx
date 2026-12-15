import React from 'react';
import { Route, useNavigate, useParams } from 'react-router-dom';

import { RequireRole } from './components/RequireRole';
import { MerchantReservationsPage } from './MerchantReservationsPage';
import { MerchantQrPickupPage } from './MerchantQrPickupPage';
import { ReservationDetail } from './ReservationDetail';
import { ReservationScreen } from './ReservationScreen';

/**
 * Routes MS3 — consommées par le `App.tsx` partagé à l'intégration DevOps :
 *   import { reservationClientRoutes, reservationMerchantRoutes }
 *     from './features/reservations/routes';
 *
 * Convention identique aux autres domaines (MS1 `authRoutes`, fragments JSX).
 * Le garde `RequireRole` est, pour cette branche, la copie locale
 * `./components/RequireRole` (mêmes props) du composant partagé MS1
 * `../auth/components/RequireRole` (branche d'intégration `origin/devops`,
 * absent ici) : à l'intégration, basculer l'import sur le partagé — une ligne.
 * Ce fichier est branché par l'`App.tsx` partagé à l'intégration DevOps.
 */

const ReservationDetailRoute: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  if (!id) return null;
  return (
    <ReservationDetail
      reservationId={id}
      onBack={() => navigate('/reservations')}
    />
  );
};

/** Espace client : liste (alias historique) + détail d'une réservation. */
export const reservationClientRoutes = (
  <>
    <Route path="/reservations" element={<ReservationScreen />} />
    <Route path="/my-reservations" element={<ReservationScreen />} />
    <Route path="/reservations/:id" element={<ReservationDetailRoute />} />
  </>
);

/** Espace commerçant : réservations de la boutique + confirmation QR/code. */
export const reservationMerchantRoutes = (
  <>
    <Route
      path="/merchant/reservations"
      element={
        <RequireRole roles={['MERCHANT']} requireApprovedShop>
          <MerchantReservationsPage />
        </RequireRole>
      }
    />
    <Route
      path="/merchant/qr-code"
      element={
        <RequireRole roles={['MERCHANT']} requireApprovedShop>
          <MerchantQrPickupPage />
        </RequireRole>
      }
    />
  </>
);
