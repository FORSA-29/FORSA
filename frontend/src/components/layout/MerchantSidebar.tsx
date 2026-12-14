import React from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { LayoutGrid } from '../ui/DsIcons';
import { ForsaLogo } from '../ui/ForsaLogo';
import { logout, getAccessToken, getStoredUser } from '../../features/auth/services/authService';
import { cartTotalQuantity, useCartItems } from '../../features/reservations/cart';
import { useUnreadCount } from '../../features/notifications/useUnreadCount';
import { CLIENT_NAV_ITEMS } from '../../navigation/client';
import { MERCHANT_NAV_ITEMS } from '../../navigation/merchant';
import type { SidebarNavItem } from '../../navigation/types';

import figmaLeafIcon from '../../assets/figma/fddc3609-4d24-437e-b327-f1036246a5b6.svg';
import figmaLogoutIcon from '../../assets/figma/b29d6bc4-ca93-4183-b306-8010498adafb.svg';

interface MerchantSidebarProps {
  variant?: 'merchant' | 'client';
}

function isNavItemActive(item: SidebarNavItem, pathname: string): boolean {
  if (item.isActive) return item.isActive(pathname);
  return Boolean(item.to && pathname === item.to);
}

export const MerchantSidebar: React.FC<MerchantSidebarProps> = ({
  variant = 'merchant',
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const cartItems = useCartItems();
  const cartCount = cartTotalQuantity(cartItems);
  const unreadCount = useUnreadCount();
  // Visiteur (consultation catalogue publique) : pas de session à fermer,
  // on propose la connexion à la place du bouton « Déconnexion ».
  const hasSession = Boolean(getAccessToken() && getStoredUser());

  const handleLogout = async () => {
    try {
      await logout();
    } finally {
      navigate('/login');
    }
  };

  if (variant === 'client') {
    return (
      <aside
        className="fixed inset-y-0 left-0 z-30 hidden w-[238px] rounded-r-[31px] bg-[#0B2C25] shadow-[10px_11px_72px_rgba(0,0,0,0.18)] md:flex flex-col justify-between select-none"
        data-node-id="617:18233"
        data-name="Sidebar Client PC"
      >
        <div>
          <Link
            to="/"
            className="block pl-[75px] pt-[71px]"
            data-node-id="72:20539"
          >
            <ForsaLogo tone="light" className="text-[18.49px] leading-normal" />
          </Link>

          <nav className="mt-[60px] flex flex-col gap-[3px] pl-[20px]" data-node-id="72:20540">
            {CLIENT_NAV_ITEMS.map((item) => {
              const Icon = item.icon || LayoutGrid;
              const isActive = isNavItemActive(item, location.pathname);

              return (
                <div key={item.id} className="relative w-full">
                  {isActive && (
                    <div className="absolute -top-[23px] -right-px w-[24px] h-[25px] pointer-events-none z-20">
                      <svg width="24" height="25" viewBox="0 0 24 25" fill="none" className="size-full block">
                        <path d="M24 0V25H0V24C13.2548 24 24 13.2548 24 0Z" fill="#fffaf0" />
                      </svg>
                    </div>
                  )}

                  <NavLink
                    to={item.to || '/'}
                    className={`relative flex items-center gap-[9px] h-[60px] pl-[35px] pr-[16px] transition-colors ${
                      isActive
                        ? 'bg-[#fffaf0] rounded-l-[30px] text-[#0b2c25] z-10 -mr-px'
                        : 'text-white hover:bg-white/5 rounded-l-[30px]'
                    }`}
                  >
                    <div className="size-[18px] shrink-0 flex items-center justify-center">
                      {item.svgIcon ? (
                        <img
                          src={item.svgIcon}
                          alt=""
                          className={`size-[18px] object-contain ${
                            isActive ? 'brightness-0' : 'brightness-0 invert'
                          }`}
                        />
                      ) : (
                        <Icon
                          className={`size-[18px] shrink-0 ${
                            isActive ? 'text-[#0b2c25]' : 'text-white'
                          }`}
                          strokeWidth={1.75}
                        />
                      )}
                    </div>

                    <span
                      className={`font-semibold text-[13.87px] leading-normal whitespace-nowrap ${
                        isActive ? 'text-[#0b2c25]' : 'text-white'
                      }`}
                    >
                      {item.label}
                    </span>

                    {item.id === 'client-cart' && cartCount > 0 && (
                      <span
                        className={`ml-auto flex h-[20px] min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold ${
                          isActive
                            ? 'bg-[#17664E] text-white'
                            : 'bg-[#EDBD4D] text-[#0B2C25]'
                        }`}
                      >
                        {cartCount}
                      </span>
                    )}

                    {item.id === 'client-notifications' && unreadCount > 0 && (
                      <span
                        className={`ml-auto flex h-[20px] min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold ${
                          isActive
                            ? 'bg-[#17664E] text-white'
                            : 'bg-[#EDBD4D] text-[#0B2C25]'
                        }`}
                        aria-label={`${unreadCount} notifications non lues`}
                      >
                        {unreadCount > 99 ? '99+' : unreadCount}
                      </span>
                    )}
                  </NavLink>

                  {isActive && (
                    <div className="absolute -bottom-[23px] -right-px w-[24px] h-[25px] pointer-events-none z-20">
                      <svg width="24" height="25" viewBox="0 0 24 25" fill="none" className="size-full block">
                        <path d="M0 0H24V25C24 11.7452 13.2548 0 0 0Z" fill="#fffaf0" />
                      </svg>
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        <div className="px-[37px] pb-[54px] flex flex-col gap-[35px]" data-node-id="72:20564">
          <div className="flex items-start gap-[10px]" data-node-id="72:20565">
            <img src={figmaLeafIcon} alt="" className="size-[24px] shrink-0" />
            <p className="font-normal text-[12px] leading-[1.5] text-[#dbf0dd]">
              Moins de gaspillage, plus de bonnes choses.
            </p>
          </div>

          {hasSession ? (
            <button
              type="button"
              onClick={handleLogout}
              className="w-[164px] h-[46.2px] rounded-[10.79px] bg-white hover:bg-stone-50 text-[#0b2c25] font-semibold text-[13.87px] flex items-center gap-[13px] pl-[21px] pr-[14px] transition cursor-pointer shadow-xs"
              data-node-id="72:20569"
            >
              <img src={figmaLogoutIcon} alt="" className="size-[18.5px] shrink-0" />
              <span>Déconnexion</span>
            </button>
          ) : (
            <Link
              to="/login"
              className="w-[164px] h-[46.2px] rounded-[10.79px] bg-white hover:bg-stone-50 text-[#0b2c25] font-semibold text-[13.87px] flex items-center justify-center transition shadow-xs"
            >
              <span>Se connecter</span>
            </Link>
          )}
        </div>
      </aside>
    );
  }

  return (
    <aside
      className="fixed inset-y-0 left-0 z-30 hidden w-[238px] rounded-r-[31px] bg-[#0B2C25] shadow-[10px_11px_72px_rgba(0,0,0,0.18)] md:flex flex-col justify-between select-none"
      data-node-id="1:1016"
      data-name="Sidebar — merchant"
    >
      <div>
        <Link
          to="/merchant/account"
          className="block pl-[75px] pt-[71px]"
          data-node-id="1:1017"
        >
          <ForsaLogo tone="light" className="text-[18.49px] leading-normal" />
        </Link>

        <nav className="mt-[60px] flex flex-col gap-[3px] pl-[20px]" data-node-id="1:1018">
          {MERCHANT_NAV_ITEMS.map((item) => {
            const Icon = item.icon || LayoutGrid;
            const isActive = isNavItemActive(item, location.pathname);

            return (
              <div key={item.id} className="relative w-full">
                {isActive && (
                  <div className="absolute -top-[23px] -right-px w-[24px] h-[25px] pointer-events-none z-20">
                    <svg width="24" height="25" viewBox="0 0 24 25" fill="none" className="size-full block">
                      <path d="M24 0V25H0V24C13.2548 24 24 13.2548 24 0Z" fill="#fffaf0" />
                    </svg>
                  </div>
                )}

                {item.to ? (
                  <NavLink
                    to={item.to}
                    className={`relative flex items-center gap-[9px] h-[60px] pl-[35px] pr-[16px] transition-colors ${
                      isActive
                        ? 'bg-[#fffaf0] rounded-l-[30px] text-[#0b2c25] z-10 -mr-px font-semibold'
                        : 'text-white hover:bg-white/5 rounded-l-[30px] font-semibold'
                    }`}
                  >
                    {item.svgIcon ? (
                      <div className="size-[18px] shrink-0 flex items-center justify-center">
                        <img
                          src={item.svgIcon}
                          alt=""
                          className={`size-[18px] object-contain ${
                            isActive ? 'brightness-0' : 'brightness-0 invert'
                          }`}
                        />
                      </div>
                    ) : (
                      <Icon
                        className={`size-[18.5px] shrink-0 ${isActive ? 'text-[#0b2c25]' : 'text-white'}`}
                        strokeWidth={1.75}
                      />
                    )}
                    <span
                      className={`text-[13.87px] leading-normal whitespace-nowrap ${
                        isActive ? 'text-[#0b2c25]' : 'text-white'
                      }`}
                    >
                      {item.label}
                    </span>
                    {item.id === 'merchant-notifications' && unreadCount > 0 && (
                      <span
                        className={`ml-auto flex h-[20px] min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold ${
                          isActive ? 'bg-[#17664E] text-white' : 'bg-[#EDBD4D] text-[#0B2C25]'
                        }`}
                        aria-label={`${unreadCount} notifications non lues`}
                      >
                        {unreadCount > 99 ? '99+' : unreadCount}
                      </span>
                    )}
                  </NavLink>
                ) : (
                  <div
                    className="relative flex items-center gap-[9px] h-[60px] pl-[35px] pr-[16px] text-white/60 cursor-default rounded-l-[30px] font-semibold"
                  >
                    {item.svgIcon ? (
                      <div className="size-[18px] shrink-0 flex items-center justify-center">
                        <img
                          src={item.svgIcon}
                          alt=""
                          className="size-[18px] object-contain brightness-0 invert opacity-60"
                        />
                      </div>
                    ) : (
                      <Icon className="size-[18.5px] shrink-0 text-white/60" strokeWidth={1.75} />
                    )}
                    <span className="text-[13.87px] leading-normal whitespace-nowrap text-white/60">
                      {item.label}
                    </span>
                  </div>
                )}

                {isActive && (
                  <div className="absolute -bottom-[23px] -right-px w-[24px] h-[25px] pointer-events-none z-20">
                    <svg width="24" height="25" viewBox="0 0 24 25" fill="none" className="size-full block">
                      <path d="M0 0H24V25C24 11.7452 13.2548 0 0 0Z" fill="#fffaf0" />
                    </svg>
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      <div className="px-[37px] pb-[54px]">
        <button
          type="button"
          onClick={handleLogout}
          className="w-[164px] h-[46.2px] rounded-[10.79px] bg-white hover:bg-stone-50 text-[#0b2c25] font-semibold text-[13.87px] flex items-center gap-[13px] pl-[21px] pr-[14px] transition cursor-pointer shadow-xs"
          data-node-id="1:1034"
        >
          <img src={figmaLogoutIcon} alt="" className="size-[18.5px] shrink-0" />
          <span>Déconnexion</span>
        </button>
      </div>
    </aside>
  );
};

export default MerchantSidebar;
