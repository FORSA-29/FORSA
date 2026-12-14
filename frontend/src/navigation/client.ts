import figmaHomeIcon from '../assets/figma/9e225c0b-6f87-4cb1-876e-9ea6af6f371e.svg';
import figmaMapIcon from '../assets/figma/ddf326c2-b2dd-4123-a59a-3b82fac59a37.svg';
import figmaTicketIcon from '../assets/figma/f0618755-608f-4874-a5c7-e017f510e768.svg';
import figmaNotifIcon from '../assets/figma/a7a4461d-7dcd-4c2f-9cac-c0d6f9f7b534.svg';
import figmaUserIcon from '../assets/figma/f9c4915d-f279-49a6-8045-cf83c226b9bc.svg';
import { ShoppingCart, Star } from '../components/ui/DsIcons';
import type { SidebarNavItem } from './types';

/**
 * Navigation de la barre latérale Client.
 *
 * Règle DevOps : chaque équipe expose ses entrées dans
 * `features/<domaine>/navigation.ts` ; l'intégrateur les assemble ici sans
 * modifier `MerchantSidebar.tsx`.
 *
 * Slots prévus lors de l'intégration :
 * - MS2 (`catalogue`) : Accueil (`/`), Carte (`/map`)
 * - MS3 (`reservations`) : Mes réservations (`/reservations` ou `/my-reservations`)
 * - MS4 (`trust`) : Mon activité Trust (`/my-trust`)
 * - MS5 (`notifications`) : Notifications (`/notifications`)
 */
export const CLIENT_NAV_ITEMS: SidebarNavItem[] = [
  {
    id: 'client-home',
    label: 'Accueil',
    svgIcon: figmaHomeIcon,
    to: '/home',
    isActive: (pathname) => pathname === '/home',
  },
  {
    id: 'client-map',
    label: 'Carte',
    svgIcon: figmaMapIcon,
    to: '/map',
    isActive: (pathname) => pathname.startsWith('/map'),
  },
  {
    id: 'client-cart',
    label: 'Panier',
    icon: ShoppingCart,
    to: '/panier',
    isActive: (pathname) => pathname.startsWith('/panier'),
  },
  {
    id: 'client-reservations',
    label: 'Mes réservations',
    svgIcon: figmaTicketIcon,
    to: '/reservations',
    isActive: (pathname) =>
      pathname.startsWith('/reservations') || pathname.startsWith('/my-reservations'),
  },
  {
    id: 'client-notifications',
    label: 'Notifications',
    svgIcon: figmaNotifIcon,
    to: '/notifications',
    isActive: (pathname) => pathname.startsWith('/notifications'),
  },
  {
    // MS4 (trust) : avis publiés + signalements envoyés par le client.
    // Libellé court « Mes avis » : « Mes avis & signalements » déborde de la
    // sidebar PC (238 px, texte coupé en pleine mot) — le titre complet
    // reste affiché en H1 sur la page /my-trust.
    id: 'client-my-trust',
    label: 'Mes avis',
    icon: Star,
    to: '/my-trust',
    isActive: (pathname) => pathname.startsWith('/my-trust'),
  },
  {
    id: 'client-profile',
    label: 'Profil',
    svgIcon: figmaUserIcon,
    to: '/profile',
    isActive: (pathname) =>
      pathname.startsWith('/profile') ||
      pathname.startsWith('/settings') ||
      pathname.startsWith('/location'),
  },
];
