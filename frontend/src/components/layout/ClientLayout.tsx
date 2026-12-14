
import React from 'react';
import { Link, Outlet } from 'react-router-dom';
import { MerchantSidebar } from './MerchantSidebar';
import { MobileBottomNav } from './MobileBottomNav';
import { MobileTopBar } from './MobileTopBar';
import { LocationModal } from './LocationModal';
import { useUserProfile } from '../../features/profile/useUserProfile';
import { useLocation } from '../../context/LocationContext';

export const ClientLayout: React.FC = () => {
  // Photo réelle du profil MS1 (initiales en secours) pour l'en-tête mobile.
  const shared = useUserProfile();
  const { location } = useLocation();

  return (
    <div className="min-h-screen bg-[#FFFAF0] font-poppins text-[#0B2C25]">
      <LocationModal />

      <MerchantSidebar variant="client" />

      {/* Barre du haut mobile (composant unique, style FORSA) */}
      <MobileTopBar
        logoTo="/welcome"
        bellTo="/notifications"
        profileTo="/profile"
        avatarUrl={shared.userAvatar}
        initials={shared.initials}
        displayName={shared.displayName}
        guest={!shared.user}
        locationLabel={location.label}
        locationTo="/profile/location"
      />

      {/* Réserve la place de la barre mobile en bas d'écran (téléphone uniquement) */}
      <main className="min-h-screen md:ml-[238px] px-4 sm:px-8 pt-4 sm:pt-[30px] pb-[calc(96px+env(safe-area-inset-bottom))] md:pb-[40px] overflow-x-hidden">
        <Outlet />
      </main>

      <MobileBottomNav variant="client" />
    </div>
  );
};

export default ClientLayout;
