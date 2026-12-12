import { CalendarCheck, QrCode } from '../../components/ui/DsIcons';

import type { SidebarNavItem } from '../../navigation/types';

/**
 * Entrées de navigation MS3 (sidebar client / commerçant).
 *
 * Conforme à `SidebarNavItem` (`src/navigation/types.ts`).
 * L'intégrateur assemble ces entrées dans `src/navigation/client.ts` /
 * `merchant.ts` (slots `client-reservations` et `merchant-reservations`
 * déjà réservés) sans modifier les sidebars.
 */
export const reservationClientNav: SidebarNavItem[] = [
  {
    id: 'client-reservations',
    label: 'Mes réservations',
    icon: CalendarCheck,
    to: '/reservations',
    isActive: (pathname) =>
      pathname.startsWith('/reservations') || pathname.startsWith('/my-reservations'),
  },
];

export const reservationMerchantNav: SidebarNavItem[] = [
  {
    id: 'merchant-reservations',
    label: 'Réservations',
    icon: CalendarCheck,
    to: '/merchant/reservations',
    isActive: (pathname) => pathname.startsWith('/merchant/reservations'),
  },
  {
    id: 'merchant-qr-code',
    label: 'Code QR',
    icon: QrCode,
    to: '/merchant/qr-code',
    isActive: (pathname) => pathname.startsWith('/merchant/qr-code'),
  },
];
