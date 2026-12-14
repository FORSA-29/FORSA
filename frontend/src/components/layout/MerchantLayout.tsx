
import React from 'react';
import { Link, Outlet } from 'react-router-dom';
import { Bell, MapPin, Store } from '../ui/DsIcons';
import { MerchantSidebar } from './MerchantSidebar';
import { MobileBottomNav } from './MobileBottomNav';
import { LocationModal } from './LocationModal';
import { useUserProfile } from '../../features/profile/useUserProfile';
import { useLocation } from '../../context/LocationContext';

export const MerchantLayout: React.FC = () => {
  // Photo réelle du profil MS1 (initiales en secours) pour l'en-tête mobile.
  const shared = useUserProfile();
  const { openModal } = useLocation();

  return (
    <div className="min-h-screen bg-[#FFFAF0] font-poppins text-[#0B2C25]">
      {/* Popup localisation (même composant que l'espace client) */}
      <LocationModal />

      <MerchantSidebar variant="merchant" />

      {/* Mobile header identique à l'espace client */}
      <header className="sticky top-0 z-40 flex items-center justify-between bg-[#0B2C25] px-4 py-2.5 text-white md:hidden">
        <Link to="/merchant/account" className="text-[18px] font-extrabold tracking-wide">
          FORSA
        </Link>

        <div className="flex items-center gap-4">
          <Link to="/merchant/shop" aria-label="Ma boutique" className="hover:opacity-85 transition">
            <Store size={19} />
          </Link>

          {/* Localisation (réelle) -> popup « Choisir votre localisation »
              (la page « Ma localisation » /profile/location reste celle de
              l'espace client ; en espace commerçant on ouvre la popup) */}
          <button
            type="button"
            onClick={openModal}
            aria-label="Modifier ma localisation"
            title="Modifier ma localisation"
            className="cursor-pointer hover:opacity-85 transition"
          >
            <MapPin size={19} />
          </button>

          {/* Cloche -> page Notifications commerçant */}
          <Link to="/merchant/notifications" aria-label="Notifications" title="Notifications" className="hover:opacity-85 transition">
            <Bell size={19} />
          </Link>

          {/* Avatar réel -> compte commerçant */}
          <Link
            to="/merchant/account"
            aria-label="Mon compte"
            title="Mon compte"
            className="flex h-[30px] w-[30px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/15 text-[10px] font-bold hover:opacity-85 transition"
          >
            {shared.userAvatar ? (
              <img src={shared.userAvatar} alt={shared.displayName} className="size-full object-cover" />
            ) : (
              shared.initials
            )}
          </Link>
        </div>
      </header>

      <main className="min-h-screen md:ml-[238px] px-4 sm:px-8 pt-4 sm:pt-[30px] pb-[calc(96px+env(safe-area-inset-bottom))] md:pb-[40px] overflow-x-hidden">
        <Outlet />
      </main>

      <MobileBottomNav variant="merchant" />
    </div>
  );
};

export default MerchantLayout;
