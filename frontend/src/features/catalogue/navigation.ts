import { Clock, Home, LayoutDashboard, ListChecks, Map, Plus } from '../../components/ui/DsIcons';

import type { SidebarNavItem } from '../../navigation/types';

/**
 * Entrées de navigation MS2 pour la sidebar client.
 * IDs préfixés `catalogue-` pour éviter toute collision avec MS1/MS3/MS4/MS5.
 */
export const catalogueClientNav: SidebarNavItem[] = [
  {
    id: 'catalogue-client-home',
    label: 'Accueil',
    icon: Home,
    to: '/home',
    isActive: (pathname) => pathname === '/home',
  },
  {
    id: 'catalogue-client-map',
    label: 'Carte',
    icon: Map,
    to: '/map',
    isActive: (pathname) => pathname.startsWith('/map'),
  },
];

/**
 * Entrées de navigation MS2 pour la sidebar commerçant.
 */
export const catalogueMerchantNav: SidebarNavItem[] = [
  {
    id: 'catalogue-merchant-dashboard',
    label: 'Tableau de bord',
    icon: LayoutDashboard,
    to: '/merchant/dashboard',
    isActive: (pathname) =>
      pathname === '/merchant/dashboard' || pathname === '/merchant',
  },
  {
    id: 'catalogue-merchant-offers',
    label: 'Mes offres',
    icon: ListChecks,
    to: '/merchant/my-offers',
    isActive: (pathname) =>
      pathname.startsWith('/merchant/my-offers') ||
      pathname.startsWith('/merchant/edit-offer'),
  },
  {
    id: 'catalogue-merchant-pending',
    label: 'Non confirmées',
    icon: Clock,
    to: '/merchant/pending-offers',
    isActive: (pathname) => pathname.startsWith('/merchant/pending-offers'),
  },
  {
    id: 'catalogue-merchant-create',
    label: 'Ajouter une offre',
    icon: Plus,
    to: '/merchant/create-offer',
    isActive: (pathname) => pathname.startsWith('/merchant/create-offer'),
  },
];
