import React from 'react';
import { MerchantDashboard } from './MerchantDashboard';

/**
 * Route wrapper that makes the MS3 merchant dashboard reachable at
 * /merchant/reservations (inside MerchantLayout).
 */
export const MerchantReservationsPage: React.FC = () => {
  return <MerchantDashboard onBack={() => undefined} />;
};

export default MerchantReservationsPage;
