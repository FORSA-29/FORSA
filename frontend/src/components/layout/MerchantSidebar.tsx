import React from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutGrid,
  CalendarCheck,
  Plus,
  Star,
  User,
  LogOut,
} from 'lucide-react';
import { logout } from '../../features/auth/services/authService';

import figmaHomeIcon from '../../assets/figma/9e225c0b-6f87-4cb1-876e-9ea6af6f371e.svg';
import figmaMapIcon from '../../assets/figma/ddf326c2-b2dd-4123-a59a-3b82fac59a37.svg';
import figmaTicketIcon from '../../assets/figma/f0618755-608f-4874-a5c7-e017f510e768.svg';
import figmaNotifIcon from '../../assets/figma/a7a4461d-7dcd-4c2f-9cac-c0d6f9f7b534.svg';
import figmaUserIcon from '../../assets/figma/f9c4915d-f279-49a6-8045-cf83c226b9bc.svg';
import figmaLeafIcon from '../../assets/figma/fddc3609-4d24-437e-b327-f1036246a5b6.svg';
import figmaLogoutIcon from '../../assets/figma/b29d6bc4-ca93-4183-b306-8010498adafb.svg';
import iconBuilding from '../../assets/icons/figma/boutique-building.svg';

interface SidebarItem {
  label: string;
  icon?: React.ElementType;
  svgIcon?: string;
  to?: string;
  badge?: number;
}

interface MerchantSidebarProps {
  variant?: 'merchant' | 'client';
}

const MERCHANT_ITEMS: SidebarItem[] = [
  { label: 'Tableau de bord', icon: LayoutGrid, svgIcon: figmaHomeIcon, to: '/merchant/account' },
  { label: 'Réservations', icon: CalendarCheck, svgIcon: figmaTicketIcon },
  { label: 'Ajouter une offre', icon: Plus, svgIcon: iconBuilding },
  { label: 'Avis', icon: Star, svgIcon: figmaNotifIcon },
  { label: 'Compte', icon: User, svgIcon: figmaUserIcon, to: '/merchant/account' },
];

const CLIENT_ITEMS: SidebarItem[] = [
  { label: 'Accueil', svgIcon: figmaHomeIcon, to: '/welcome' },
  { label: 'Carte', svgIcon: figmaMapIcon },
  { label: 'Mes réservations', svgIcon: figmaTicketIcon },
  { label: 'Notifications', svgIcon: figmaNotifIcon },
  { label: 'Profil', svgIcon: figmaUserIcon, to: '/profile' },
];

export const MerchantSidebar: React.FC<MerchantSidebarProps> = ({
  variant = 'merchant',
}) => {
  const navigate = useNavigate();
  const location = useLocation();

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
          {/* Logo FORSA */}
          <Link
            to="/"
            className="block pl-[75px] pt-[71px] font-extrabold text-[18.49px] leading-normal text-white tracking-wide"
            data-node-id="72:20539"
          >
            FORSA
          </Link>

          {/* Navigation (Figma 1:18095 / 72:20540) */}
          <nav className="mt-[60px] flex flex-col gap-[3px] pl-[20px]" data-node-id="72:20540">
            {CLIENT_ITEMS.map((item) => {
              const isProfileActive =
                item.label === 'Profil' &&
                (location.pathname.startsWith('/profile') ||
                  location.pathname.startsWith('/settings') ||
                  location.pathname.startsWith('/location'));

              const isStandardActive = location.pathname === item.to;
              const isActive = isProfileActive || isStandardActive;

              return (
                <div key={item.label} className="relative w-full">
                  {/* Filet concave supérieur quand actif (recouvrement 2px anti-sous-pixel) */}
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
                    {/* Icône SVG officielle Figma */}
                    <div className="size-[18px] shrink-0 flex items-center justify-center">
                      <img
                        src={item.svgIcon}
                        alt=""
                        className={`size-[18px] object-contain ${
                          isActive ? 'brightness-0' : 'brightness-0 invert'
                        }`}
                      />
                    </div>

                    <span
                      className={`font-semibold text-[13.87px] leading-normal whitespace-nowrap ${
                        isActive ? 'text-[#0b2c25]' : 'text-white'
                      }`}
                    >
                      {item.label}
                    </span>
                  </NavLink>

                  {/* Filet concave inférieur quand actif (recouvrement 2px anti-sous-pixel) */}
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

        {/* Bas de sidebar : Impact note & Déconnexion */}
        <div className="px-[37px] pb-[54px] flex flex-col gap-[35px]" data-node-id="72:20564">
          {/* Impact note (72:20565) */}
          <div className="flex items-start gap-[10px]" data-node-id="72:20565">
            <img src={figmaLeafIcon} alt="" className="size-[24px] shrink-0" />
            <p className="font-normal text-[12px] leading-[1.5] text-[#dbf0dd]">
              Moins de gaspillage, plus de bonnes choses.
            </p>
          </div>

          {/* Bouton Déconnexion (72:20569) */}
          <button
            type="button"
            onClick={handleLogout}
            className="w-[164px] h-[46.2px] rounded-[10.79px] bg-white hover:bg-stone-50 text-[#0b2c25] font-semibold text-[13.87px] flex items-center gap-[13px] pl-[21px] pr-[14px] transition cursor-pointer shadow-xs"
            data-node-id="72:20569"
          >
            <img src={figmaLogoutIcon} alt="" className="size-[18.5px] shrink-0" />
            <span>Déconnexion</span>
          </button>
        </div>
      </aside>
    );
  }

  // Merchant variant
  return (
    <aside
      className="fixed inset-y-0 left-0 z-30 hidden w-[238px] rounded-r-[31px] bg-[#0B2C25] shadow-[10px_11px_72px_rgba(0,0,0,0.18)] md:flex flex-col justify-between select-none"
      data-node-id="1:1016"
      data-name="Sidebar — merchant"
    >
      <div>
        <Link
          to="/merchant/account"
          className="block pl-[75px] pt-[71px] font-extrabold text-[18.49px] leading-normal text-white tracking-wide"
          data-node-id="1:1017"
        >
          FORSA
        </Link>

        <nav className="mt-[60px] flex flex-col gap-[3px] pl-[20px]" data-node-id="1:1018">
          {MERCHANT_ITEMS.map((item) => {
            const Icon = item.icon || LayoutGrid;

            const isDashboardActive =
              item.label === 'Tableau de bord' &&
              (location.pathname === '/merchant/dashboard' || location.pathname === '/merchant');

            const isOfferActive =
              item.label === 'Ajouter une offre' &&
              (location.pathname.startsWith('/merchant/create-offer') ||
                location.pathname.startsWith('/merchant/account/pending'));

            const isAccountActive =
              item.label === 'Compte' &&
              ((location.pathname.startsWith('/merchant/account') &&
                !location.pathname.startsWith('/merchant/account/pending')) ||
                location.pathname.startsWith('/merchant/shop'));

            const isStandardActive =
              item.to && !['Tableau de bord', 'Ajouter une offre', 'Compte'].includes(item.label)
                ? location.pathname === item.to
                : false;

            const isActive = isDashboardActive || isOfferActive || isAccountActive || isStandardActive;

            return (
              <div key={item.label} className="relative w-full">
                {/* Filet concave supérieur quand actif */}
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

                {/* Filet concave inférieur quand actif */}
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

      {/* Bas de sidebar : Déconnexion */}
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
