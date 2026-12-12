import { LayoutGrid, CalendarCheck, Plus, Star, User, QrCode, ListChecks } from '../components/ui/DsIcons';
import figmaHomeIcon from '../assets/figma/9e225c0b-6f87-4cb1-876e-9ea6af6f371e.svg';
import figmaTicketIcon from '../assets/figma/f0618755-608f-4874-a5c7-e017f510e768.svg';
import figmaNotifIcon from '../assets/figma/a7a4461d-7dcd-4c2f-9cac-c0d6f9f7b534.svg';
import figmaUserIcon from '../assets/figma/f9c4915d-f279-49a6-8045-cf83c226b9bc.svg';
import iconBuilding from '../assets/icons/figma/boutique-building.svg';
import type { SidebarNavItem } from './types';

/**
 * Navigation de la barre latérale Commerçant.
 *
 * Règle DevOps : chaque équipe expose ses entrées dans
 * `features/<domaine>/navigation.ts` ; l'intégrateur les assemble ici sans
 * modifier `MerchantSidebar.tsx`.
 *
 * Slots prévus lors de l'intégration :
 * - MS2 (`catalogue`) : Tableau de bord (`/merchant/dashboard`), Offres / Ajouter (`/merchant/create-offer`)
 * - MS3 (`reservations`) : Réservations (`/merchant/reservations`)
 * - MS4 (`trust`) : Avis (`/merchant/reviews`)
 */
export const MERCHANT_NAV_ITEMS: SidebarNavItem[] = [
  {
    id: 'merchant-dashboard',
    label: 'Tableau de bord',
    icon: LayoutGrid,
    svgIcon: figmaHomeIcon,
    to: '/merchant/dashboard',
    isActive: (pathname) =>
      pathname === '/merchant/dashboard' || pathname === '/merchant',
  },
  {
    id: 'merchant-reservations',
    label: 'Réservations',
    icon: CalendarCheck,
    svgIcon: figmaTicketIcon,
    to: '/merchant/reservations',
    isActive: (pathname) => pathname.startsWith('/merchant/reservations'),
  },
  {
    id: 'merchant-qr-code',
    label: 'Code QR',
    icon: QrCode,
    svgIcon: figmaTicketIcon,
    to: '/merchant/qr-code',
    isActive: (pathname) => pathname.startsWith('/merchant/qr-code'),
  },
  {
    id: 'merchant-my-offers',
    label: 'Mes offres',
    icon: ListChecks,
    to: '/merchant/my-offers',
    isActive: (pathname) =>
      pathname.startsWith('/merchant/my-offers') ||
      pathname.startsWith('/merchant/edit-offer'),
  },
  {
    id: 'merchant-create-offer',
    label: 'Ajouter une offre',
    icon: Plus,
    svgIcon: iconBuilding,
    to: '/merchant/create-offer',
    isActive: (pathname) =>
      pathname.startsWith('/merchant/create-offer') ||
      pathname.startsWith('/merchant/account/pending'),
  },
  {
    id: 'merchant-reviews',
    label: 'Avis',
    icon: Star,
    svgIcon: figmaNotifIcon,
  },
  {
    id: 'merchant-account',
    label: 'Compte',
    icon: User,
    svgIcon: figmaUserIcon,
    to: '/merchant/account',
    isActive: (pathname) =>
      (pathname.startsWith('/merchant/account') &&
        !pathname.startsWith('/merchant/account/pending')) ||
      pathname.startsWith('/merchant/shop'),
  },
];
