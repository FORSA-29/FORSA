
import React from 'react';
import { Link, Outlet } from 'react-router-dom';
import { Bell, MapPin } from '../ui/DsIcons';
import { MerchantSidebar } from './MerchantSidebar';
import { MobileBottomNav } from './MobileBottomNav';
import { LocationModal } from './LocationModal';
import { useUserProfile } from '../../features/profile/useUserProfile';

export const ClientLayout: React.FC = () => {
  // Photo réelle du profil MS1 (initiales en secours) pour l'en-tête mobile.
  const shared = useUserProfile();

  return (
    <div className="min-h-screen bg-[#FFFAF0] font-poppins text-[#0B2C25]">
      <LocationModal />

      <MerchantSidebar variant="client" />

      {/* Mobile header */}
      <header className="sticky top-0 z-40 flex items-center justify-between bg-[#0B2C25] px-4 py-2.5 text-white md:hidden">
        <Link to="/welcome" className="text-[18px] font-extrabold tracking-wide">
          FORSA
        </Link>

        <div className="flex items-center gap-4">
          {/* Localisation (réelle) -> page « Ma localisation » /profile/location */}
          <Link to="/profile/location" aria-label="Modifier ma localisation" title="Modifier ma localisation">
            <MapPin size={19} />
          </Link>

          {/* Cloche -> page Notifications */}
          <Link to="/notifications" aria-label="Notifications" title="Notifications" className="hover:opacity-85 transition">
            <Bell size={19} />
          </Link>

          {/* Avatar réel -> profil ; visiteur : bouton Connexion à la place */}
          {shared.user ? (
            <Link
              to="/profile"
              aria-label="Mon profil"
              title="Mon profil"
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/15 text-[10px] font-bold hover:opacity-85 transition"
            >
              {shared.userAvatar ? (
                <img src={shared.userAvatar} alt={shared.displayName} className="size-full object-cover" />
              ) : (
                shared.initials
              )}
            </Link>
          ) : (
            <Link
              to="/login"
              aria-label="Se connecter"
              title="Se connecter"
              className="flex h-[32px] shrink-0 items-center justify-center rounded-full bg-white px-3 text-[11px] font-bold text-[#0B2C25] hover:opacity-85 transition"
            >
              Connexion
            </Link>
          )}
        </div>
      </header>

      {/* Réserve la place de la barre mobile en bas d'écran (téléphone uniquement) */}
      <main className="min-h-screen md:ml-[238px] px-4 sm:px-8 pt-4 sm:pt-[30px] pb-[calc(96px+env(safe-area-inset-bottom))] md:pb-[40px] overflow-x-hidden">
        <Outlet />
      </main>

      <MobileBottomNav variant="client" />
    </div>
  );
};

export default ClientLayout;
