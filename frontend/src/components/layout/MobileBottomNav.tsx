import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { LayoutGrid } from '../ui/DsIcons';
import { CLIENT_NAV_ITEMS } from '../../navigation/client';
import { MERCHANT_NAV_ITEMS } from '../../navigation/merchant';
import type { SidebarNavItem } from '../../navigation/types';
import { cartTotalQuantity, useCartItems } from '../../features/reservations/cart';
import { useUnreadCount } from '../../features/notifications/useUnreadCount';

/**
 * Barre de navigation mobile (< md) — version téléphone de la sidebar PC.
 *
 * Elle réutilise EXACTEMENT les mêmes entrées et les mêmes icônes que
 * `MerchantSidebar` (CLIENT_NAV_ITEMS / MERCHANT_NAV_ITEMS : figma*.svg +
 * icônes du design system), pour que le téléphone et le PC offrent la même
 * navigation. En PC/tablette (>= md) la sidebar reste affichée et cette
 * barre est masquée.
 *
 * - 6 entrées max (celles qui ont une route `to`) : les libellés longs sont
 *   raccourcis sur mobile (aria-label = libellé complet PC).
 * - État actif : pilule vert foncé FORSA (texte crème), comme l'item
 *   actif mis en valeur sur la barre flottante des apps mobiles.
 * - Badge panier réel (même source que la sidebar : useCartItems).
 * - Forme flottante : pilule décollée des bords, fond crème translucide
 *   avec flou d'arrière-plan (backdrop-blur), ombre douce — la page
 *   reste visible autour de la barre.
 * - Respecte la zone sûre du téléphone (encoche / barre gestuelle) via
 *   env(safe-area-inset-bottom) + viewport-fit=cover.
 * - Le contenu des pages doit réserver la place en bas
 *   (pb-[calc(96px+env(safe-area-inset-bottom))] dans les layouts).
 */

const SHORT_LABELS: Record<string, string> = {
  'Mes réservations': 'Résa',
  'Tableau de bord': 'Tableau',
  'Ajouter une offre': 'Ajouter',
  Notifications: 'Notifs',
  'Mes avis': 'Avis',
};

function isNavItemActive(item: SidebarNavItem, pathname: string): boolean {
  if (item.isActive) return item.isActive(pathname);
  return Boolean(item.to && pathname === item.to);
}

interface MobileBottomNavProps {
  variant?: 'merchant' | 'client';
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({ variant = 'client' }) => {
  const location = useLocation();
  const cartItems = useCartItems();
  const cartCount = cartTotalQuantity(cartItems);
  const unreadCount = useUnreadCount();

  const source = variant === 'merchant' ? MERCHANT_NAV_ITEMS : CLIENT_NAV_ITEMS;
  // Seules les entrées qui mènent quelque part ont leur place en barre mobile
  // (ex. « Avis » commerçant sans route pour le moment reste dans la sidebar PC).
  // « Notifications » marchand reste dans la sidebar PC : sur mobile la cloche
  // de l'en-tête fixe suffit, et la barre garde ses 6 entrées lisibles.
  const items = source.filter(
    (item) =>
      Boolean(item.to) &&
      item.id !== 'merchant-notifications' &&
      // « Non confirmées » : sidebar PC + bandeau « Mes offres » sur mobile,
      // pour garder une barre mobile lisible.
      item.id !== 'merchant-pending-offers',
  );

  return (
    <nav
      aria-label={variant === 'merchant' ? 'Navigation commerçant' : 'Navigation client'}
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[90] md:hidden"
      style={{ paddingBottom: 'calc(10px + env(safe-area-inset-bottom))' }}
    >
      <div className="pointer-events-auto mx-3 flex items-stretch gap-0.5 rounded-[999px] border border-[#17664E]/15 bg-[#FFFAF0]/92 px-1.5 py-1.5 shadow-[0_12px_36px_rgba(11,44,37,0.30)] backdrop-blur-xl">
        {items.map((item) => {
          const Icon = item.icon || LayoutGrid;
          const isActive = isNavItemActive(item, location.pathname);
          const to = item.to as string;

          return (
            <NavLink
              key={item.id}
              to={to}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-[2px] rounded-[16px] px-0.5 py-1 transition-all ${
                isActive
                  ? 'bg-[#DBF0DD] ring-1 ring-[#17664E]/20 shadow-[0_2px_8px_rgba(11,44,37,0.10)]'
                  : 'bg-transparent'
              }`}
            >
              <span className="relative flex items-center justify-center">
                {item.svgIcon ? (
                  <img
                    src={item.svgIcon}
                    alt=""
                    className={`size-[21px] object-contain brightness-0 ${isActive ? 'opacity-100' : 'opacity-60'}`}
                  />
                ) : (
                  <Icon
                    className={`size-[21px] shrink-0 ${isActive ? 'text-[#0B2C25]' : 'text-[#0B2C25]/70'}`}
                    strokeWidth={1.75}
                  />
                )}

                {item.id === 'client-cart' && cartCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#EDBD4D] px-1 text-[10px] font-bold text-[#0B2C25]">
                    {cartCount}
                  </span>
                )}

                {item.id === 'client-notifications' && unreadCount > 0 && (
                  <span
                    aria-label={`${unreadCount} notifications non lues`}
                    className="absolute -right-1.5 -top-1.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#EDBD4D] px-1 text-[10px] font-bold text-[#0B2C25]"
                  >
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </span>

              <span
                className={`max-w-full truncate text-[9px] tracking-tight leading-none ${
                  isActive ? 'font-semibold text-[#0B2C25]' : 'font-medium text-[#0B2C25]/60'
                }`}
              >
                {SHORT_LABELS[item.label] ?? item.label}
              </span>
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
};

export default MobileBottomNav;
