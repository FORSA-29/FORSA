import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { LayoutGrid } from '../ui/DsIcons';
import { CLIENT_NAV_ITEMS } from '../../navigation/client';
import { MERCHANT_NAV_ITEMS } from '../../navigation/merchant';
import type { SidebarNavItem } from '../../navigation/types';
import { cartTotalQuantity, useCartItems } from '../../features/reservations/cart';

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
 * - État actif : pastille crème comme l'item actif de la sidebar PC.
 * - Badge panier réel (même source que la sidebar : useCartItems).
 * - Respecte la zone sûre du téléphone (encoche / barre gestuelle) via
 *   env(safe-area-inset-bottom) + viewport-fit=cover.
 * - Le contenu des pages doit réserver la place en bas
 *   (pb-[calc(84px+env(safe-area-inset-bottom))] dans les layouts).
 */

const SHORT_LABELS: Record<string, string> = {
  'Mes réservations': 'Réservations',
  'Tableau de bord': 'Tableau',
  'Ajouter une offre': 'Ajouter',
  Notifications: 'Notifs',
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

  const source = variant === 'merchant' ? MERCHANT_NAV_ITEMS : CLIENT_NAV_ITEMS;
  // Seules les entrées qui mènent quelque part ont leur place en barre mobile
  // (ex. « Avis » commerçant sans route pour le moment reste dans la sidebar PC).
  const items = source.filter((item) => Boolean(item.to));

  return (
    <nav
      aria-label={variant === 'merchant' ? 'Navigation commerçant' : 'Navigation client'}
      className="fixed inset-x-0 bottom-0 z-40 md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="flex items-stretch border-t border-white/10 bg-[#0B2C25] px-1 shadow-[0_-6px_24px_rgba(11,44,37,0.25)]">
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
              className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-0.5 py-2"
            >
              <span
                className={`relative flex items-center justify-center rounded-full px-2.5 py-[3px] transition-colors ${
                  isActive ? 'bg-[#FFFAF0]' : 'bg-transparent'
                }`}
              >
                {item.svgIcon ? (
                  <img
                    src={item.svgIcon}
                    alt=""
                    className={`size-5 object-contain ${
                      isActive ? 'brightness-0' : 'brightness-0 invert'
                    }`}
                  />
                ) : (
                  <Icon
                    className={`size-5 shrink-0 ${isActive ? 'text-[#0B2C25]' : 'text-white'}`}
                    strokeWidth={1.75}
                  />
                )}

                {item.id === 'client-cart' && cartCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#EDBD4D] px-1 text-[10px] font-bold text-[#0B2C25]">
                    {cartCount}
                  </span>
                )}
              </span>

              <span
                className={`max-w-full truncate text-[8px] tracking-tight leading-none ${
                  isActive ? 'font-semibold text-white' : 'font-normal text-white/60'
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
