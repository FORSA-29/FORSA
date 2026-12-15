import { LayoutGrid, CalendarCheck, Plus, Star, User, QrCode, ListChecks, Bell, Clock } from '../components/ui/DsIcons';
import figmaHomeIcon from '../assets/figma/9e225c0b-6f87-4cb1-876e-9ea6af6f371e.svg';
import figmaTicketIcon from '../assets/figma/f0618755-608f-4874-a5c7-e017f510e768.svg';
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
    // Icône QrCode du design system : surtout PAS figmaTicketIcon (réservée
    // aux Réservations) — deux sections différentes, deux icônes différentes.
    id: 'merchant-qr-code',
    label: 'Code QR',
    icon: QrCode,
    to: '/merchant/qr-code',
    isActive: (pathname) => pathname.startsWith('/merchant/qr-code'),
  },
  {
    // MS5 : Notifications du commerçant (cloche des en-têtes + cette entrée).
    // La barre mobile garde la cloche de son en-tête fixe : cette entrée
    // est exclue de MobileBottomNav pour ne pas dépasser 6 icônes.
    id: 'merchant-notifications',
    label: 'Notifications',
    icon: Bell,
    to: '/merchant/notifications',
    isActive: (pathname) => pathname.startsWith('/merchant/notifications'),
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
    // Articles en attente de confirmation de la date (OCR ou validation
    // manuelle admin). Hors barre mobile (filtré dans MobileBottomNav) :
    // sur mobile, l'accès passe par « Mes offres » (bandeau dédié).
    id: 'merchant-pending-offers',
    label: 'Non confirmées',
    icon: Clock,
    to: '/merchant/pending-offers',
    isActive: (pathname) => pathname.startsWith('/merchant/pending-offers'),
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
    // MS4 (trust) : avis clients reçus par la boutique.
    // Icône Star du design system (surtout pas la cloche figmaNotifIcon,
    // réservée aux Notifications MS5 : « Avis » n'est pas une notification).
    id: 'merchant-reviews',
    label: 'Avis',
    icon: Star,
    to: '/merchant/reviews',
    isActive: (pathname) => pathname.startsWith('/merchant/reviews'),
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
