
import React from 'react';
import { Link, Outlet } from 'react-router-dom';
import { MapPin, UserRound } from 'lucide-react';
import { MerchantSidebar } from './MerchantSidebar';
import { LocationModal } from './LocationModal';
import { ForsaLogo } from '../../../components/ui/ForsaLogo';
import { NotificationsProvider, useNotifications } from '../../notifications/NotificationsProvider';
import { HeaderBellButton } from '../../notifications/HeaderBellButton';

const ClientShell: React.FC = () => {
  const { unreadCount } = useNotifications();

  return (
    <>
      <MerchantSidebar variant="client" notificationsCount={unreadCount} />

      {/* Mobile header */}
      <header className="sticky top-0 z-40 flex items-center justify-between bg-[#0B2C25] px-5 py-4 text-white md:hidden">
        <Link to="/" className="hover:opacity-90 transition">
          <ForsaLogo tone="light" className="text-xl" />
        </Link>

        <div className="flex items-center gap-3">
          <Link to="/map" aria-label="Carte" className="flex size-10 items-center justify-center rounded-full hover:bg-white/10 transition">
            <MapPin size={20} />
          </Link>

          <HeaderBellButton to="/notifications" dark compact />

          <Link to="/profile" aria-label="Mon Profil" className="flex size-10 items-center justify-center rounded-full hover:bg-white/10 transition">
            <UserRound size={20} />
          </Link>
        </div>
      </header>

      <main className="min-h-screen md:ml-[238px]">
        <Outlet />
      </main>
    </>
  );
};

export const ClientLayout: React.FC = () => {
  return (
    <div className="min-h-screen bg-[#FFFAF0] font-poppins text-[#0B2C25]">
      <LocationModal />

      <NotificationsProvider>
        <ClientShell />
      </NotificationsProvider>
    </div>
  );
};

export default ClientLayout;
