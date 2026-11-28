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
import { logout } from '../../auth/services/authService';

import figmaHomeIcon from '../../../assets/figma/4b82e5be-86c0-40c7-9e52-97e793808bf5.svg';
import figmaMapIcon from '../../../assets/figma/21debbb3-ef5c-4a51-bf86-52e33289aced.svg';
import figmaTicketIcon from '../../../assets/figma/bc9d9495-4b7c-4de4-a3f6-befd0bb44c5e.svg';
import figmaNotifIcon from '../../../assets/figma/5b4553d3-2480-4d27-906c-3a1654a6c974.svg';
import figmaUserIcon from '../../../assets/figma/3e209f7a-36eb-4328-8106-fece9eea4b35.svg';
import figmaLeafIcon from '../../../assets/figma/2f1b04a9-d8a3-46c2-b237-44514279d9aa.svg';
import figmaLogoutIcon from '../../../assets/figma/26ef9135-d05c-4ecc-ac3c-d97809deaa27.svg';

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
  { label: 'Tableau de bord', icon: LayoutGrid, to: '/merchant/dashboard' },
  { label: 'Réservations', icon: CalendarCheck },
  { label: 'Ajouter une offre', icon: Plus, to: '/merchant/create-offer' },
  { label: 'Avis', icon: Star },
  { label: 'Compte', icon: User, to: '/merchant/account' },
];

const CLIENT_ITEMS: SidebarItem[] = [
  { label: 'Accueil', svgIcon: figmaHomeIcon, to: '/' },
  { label: 'Carte', svgIcon: figmaMapIcon, to: '/map' },
  { label: 'Mes réservations', svgIcon: figmaTicketIcon, to: '/reservations' },
  { label: 'Notifications', svgIcon: figmaNotifIcon, to: '/notifications' },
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

          {/* Navigation */}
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
                <NavLink
                  key={item.label}
                  to={item.to || '/'}
                  className={`relative flex items-center gap-[9px] h-[60px] pl-[55px] pr-[16px] transition-colors ${
                    isActive
                      ? 'bg-[#fffaf0] rounded-l-[30px] text-[#0b2c25]'
                      : 'text-white hover:bg-white/10 rounded-l-[30px]'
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
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[238px] rounded-r-[31px] bg-[#0B2C25] shadow-[10px_11px_72px_rgba(0,0,0,0.18)] md:block">
      <Link
        to="/merchant/dashboard"
        className="absolute left-[75px] top-[71px] font-poppins text-[18.49px] font-extrabold leading-[28px] text-white"
      >
        FORSA
      </Link>

      <nav className="absolute inset-x-0 top-[190px] flex flex-col gap-[3px]">
        {MERCHANT_ITEMS.map((item) => {
          const Icon = item.icon || LayoutGrid;
          return item.to ? (
            <NavLink
              key={item.label}
              to={item.to}
              end
              className={({ isActive }) =>
                `ml-[15px] h-[60px] pl-[39px] pt-[10px] text-[13.87px] font-semibold leading-[21px] block ${
                  isActive
                    ? 'forsa-nav-active text-[#0B2C25]'
                    : 'text-white'
                }`
              }
            >
              <span className="flex h-[21px] items-center gap-[9px] whitespace-nowrap">
                <Icon className="h-[18.5px] w-[18.5px] shrink-0" strokeWidth={1.75} />
                {item.label}
              </span>
            </NavLink>
          ) : (
            <div
              key={item.label}
              className="ml-[15px] h-[60px] pl-[39px] pt-[10px] text-[13.87px] font-semibold leading-[21px] cursor-default text-white"
            >
              <span className="flex h-[21px] items-center gap-[9px] whitespace-nowrap">
                <Icon className="h-[18.5px] w-[18.5px] shrink-0" strokeWidth={1.75} />
                {item.label}
              </span>
            </div>
          );
        })}
      </nav>

      <button
        type="button"
        onClick={handleLogout}
        className="absolute bottom-[54px] left-[37px] flex h-[46px] w-[164px] items-center gap-[15px] rounded-[10.8px] bg-white pl-5 font-poppins text-[13.87px] font-semibold text-[#0B2C25] cursor-pointer hover:bg-stone-50 transition-colors shadow-xs"
      >
        <LogOut className="h-[18.5px] w-[18.5px]" strokeWidth={1.75} />
        Déconnexion
      </button>
    </aside>
  );
};

export default MerchantSidebar;
