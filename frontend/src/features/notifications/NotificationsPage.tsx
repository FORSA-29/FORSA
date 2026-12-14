// frontend/src/features/notifications/NotificationsPage.tsx
// Page Notifications atteinte depuis la cloche des en-têtes (client +
// commerçant).
//
// Les notifications sont le travail de MS5 : MS3 publie les événements de
// réservation (reservation.created, reservation.accepted, …), MS5 les
// consomme, stocke les notifications et les distribue. MS5 n'est pas encore
// intégré ni démarré dans cet environnement (devops ne contient que
// MS1/MS2/MS3), donc cette page n'affiche volontairement rien de dérivé de
// MS3 : elle indiquera l'indisponibilité tant que le service MS5 de
// l'équipe notifications ne sera pas intégré. Aucune donnée fictive.
import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bell } from '../../components/ui/DsIcons';

export const NotificationsPage: React.FC = () => {
  const { pathname } = useLocation();
  const isMerchantSpace = pathname.startsWith('/merchant');

  return (
    <div className="min-h-screen bg-[#FFFAF0] pb-32 font-poppins text-[#0B2C25]">
      <div className="mx-auto max-w-[1120px]">
        <p className="mb-2 text-xs font-medium text-[#7B8178]">
          {isMerchantSpace ? 'Mon espace commerçant / Notifications' : 'Mon espace / Notifications'}
        </p>
        <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px]">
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
            Service de notifications pas encore disponible
          </p>
          <p className="mt-1 max-w-[480px] text-[12px] leading-normal text-[#78847F]">
            Les notifications sont gérées par le service MS5, qui n’est pas encore
            intégré ni démarré dans cet environnement. Les événements de réservation
            sont bien publiés par MS3, mais tant que MS5 ne les consomme pas, aucune
            notification ne peut s’afficher ici. Vos réservations restent consultables
            depuis votre espace.
          </p>
          <Link
            to={isMerchantSpace ? '/merchant/reservations' : '/reservations'}
            className="mt-6 flex h-12 items-center justify-center rounded-[14px] bg-[#0B2C25] px-6 text-[13px] font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
          >
            Voir mes réservations
          </Link>
        </div>
      </div>
    </div>
  );
};

export default NotificationsPage;
