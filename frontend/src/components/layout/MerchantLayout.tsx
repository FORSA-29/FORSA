
import React from 'react';
import { Link, Outlet } from 'react-router-dom';
import { MerchantSidebar } from './MerchantSidebar';
import { MobileBottomNav } from './MobileBottomNav';
import { MobileTopBar } from './MobileTopBar';
import { useUserProfile } from '../../features/profile/useUserProfile';

export const MerchantLayout: React.FC = () => {
  // Photo réelle du profil MS1 (initiales en secours) pour l'en-tête mobile.
  const shared = useUserProfile();

  return (
    <div className="min-h-screen bg-[#FFFAF0] font-poppins text-[#0B2C25]">
      <MerchantSidebar variant="merchant" />

      {/* Barre du haut mobile (composant unique, style FORSA).
          AUCUN bouton localisation de boutique ici : l'adresse du commerce
          est celle des documents d'enregistrement (validée à l'inscription),
          le marchand ne peut pas la changer — identique au papier. */}
      <MobileTopBar
        logoTo="/merchant/account"
        bellTo="/merchant/notifications"
        profileTo="/merchant/account"
        avatarUrl={shared.userAvatar}
        initials={shared.initials}
        displayName={shared.displayName}
        shopTo="/merchant/shop"
      />

      <main className="min-h-screen md:ml-[238px] px-4 sm:px-8 pt-4 sm:pt-[30px] pb-[calc(96px+env(safe-area-inset-bottom))] md:pb-[40px] overflow-x-hidden">
        <Outlet />
      </main>

      <MobileBottomNav variant="merchant" />
    </div>
  );
};

export default MerchantLayout;
