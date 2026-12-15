import type React from 'react';
import { CalendarCheck, QrCode } from 'lucide-react';

/**
 * Entrées de navigation MS3 (sidebar client / commerçant).
 *
 * Forme structurellement identique à `SidebarNavItem`
 * (`src/navigation/types.ts`, branche d'intégration `origin/devops`) :
 * à l'intégration, remplacer l'interface locale par l'import partagé
 *   import type { SidebarNavItem } from '../../navigation/types';
 * L'intégrateur assemble ces entrées dans `src/navigation/client.ts` /
 * `merchant.ts` (slots `client-reservations` et `merchant-reservations`
 * déjà réservés) sans modifier les sidebars.
 */
export interface ReservationNavItem {
  id: string;
  label: string;
  icon?: React.ElementType;
  to?: string;
  isActive?: (pathname: string) => boolean;
}

export const reservationClientNav: ReservationNavItem[] = [
  {
    id: 'client-reservations',
    label: 'Mes réservations',
    icon: CalendarCheck,
    to: '/reservations',
    isActive: (pathname) =>
      pathname.startsWith('/reservations') || pathname.startsWith('/my-reservations'),
  },
];

export const reservationMerchantNav: ReservationNavItem[] = [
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
