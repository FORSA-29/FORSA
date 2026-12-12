// frontend/src/features/notifications/NotificationsPage.tsx
// Page Notifications atteinte depuis la cloche des en-têtes (client +
// commerçant). MS5 (service notifications Django) n'est pas encore intégré
// à devops : cette page affiche l'état vide FORSA et sera alimentée par MS5
// dès son branchement, sans changer de route.
import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bell } from '../../components/ui/DsIcons';

export const NotificationsPage: React.FC = () => {
  const { pathname } = useLocation();
  const isMerchantSpace = pathname.startsWith('/merchant');

  return (
    <div className="min-h-screen bg-[#FFFAF0] px-5 pb-32 pt-7 font-poppins text-[#0B2C25] sm:px-8 lg:px-10">
      <div className="mx-auto max-w-[920px]">
        <p className="mb-2 text-xs font-medium text-[#7B8178]">
          {isMerchantSpace ? 'Mon espace commerçant / Notifications' : 'Mon espace / Notifications'}
        </p>
        <h1 className="text-[32px] font-semibold tracking-tight sm:text-[38px]">
          Notifications
        </h1>
        <p className="mt-1 text-sm text-[#73796F]">
          Retrouvez ici les confirmations et rappels liés à vos réservations.
        </p>

        <div className="mt-6 flex flex-col items-center rounded-[20px] border border-[#DBF0DD] bg-white px-6 py-14 text-center shadow-sm">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#EBEEE1] text-[#17664E]">
            <Bell size={28} />
          </span>
          <p className="mt-4 text-[16px] font-semibold">
            Aucune notification pour le moment
          </p>
          <p className="mt-1 max-w-[420px] text-[12px] leading-normal text-[#78847F]">
            Les confirmations, refus et rappels de retrait apparaîtront ici dès
            qu’un commerçant ou un client interagira avec vos réservations.
          </p>
          <Link
            to={isMerchantSpace ? '/merchant/dashboard' : '/home'}
            className="mt-6 flex h-12 items-center justify-center rounded-[14px] bg-[#0B2C25] px-6 text-[13px] font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
          >
            {isMerchantSpace ? 'Voir mon tableau de bord' : 'Découvrir les offres'}
          </Link>
        </div>
      </div>
    </div>
  );
};

export default NotificationsPage;
