import React from 'react';
import { Route, useNavigate, useParams } from 'react-router-dom';

import { RequireRole } from '../auth/components/RequireRole';
import { CartPage } from './CartPage';
import { MerchantReservationsPage } from './MerchantReservationsPage';
import { MerchantQrPickupPage } from './MerchantQrPickupPage';
import { ReservationDetail } from './ReservationDetail';
import { ReservationScreen } from './ReservationScreen';

/**
 * Routes MS3 — consommées par le `App.tsx` partagé à l'intégration DevOps :
 *   import { reservationClientRoutes, reservationMerchantRoutes }
 *     from './features/reservations/routes';
 *
 * Convention identique aux autres domaines (MS1 `authRoutes`, fragments JSX),
 * branché par l'`App.tsx` partagé.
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

/** Espace client : panier + liste (alias historique) + détail d'une réservation. */
export const reservationClientRoutes = (
  <>
    <Route path="/panier" element={<CartPage />} />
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
