// frontend/src/features/notifications/NotificationsPage.tsx
// Page Notifications atteinte depuis la cloche des en-têtes (client +
// commerçant).
//
// En attendant l'intégration de MS5 (service notifications Django), les
// notifications sont dérivées des vrais événements MS3 : l'historique de
// statuts renvoyé par GET /api/reservations/mine (client) et
// GET /api/reservations/shop/history (commerçant). Aucune donnée fictive :
// si MS3 ne renvoie aucun événement, l'état vide FORSA s'affiche.
import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bell } from '../../components/ui/DsIcons';
import { ReservationsApi } from '../reservations/services/reservationsApi';
import type { Reservation } from '../reservations/types';

interface ReservationNotification {
  id: string;
  title: string;
  body: string;
  dateLabel: string;
  timestamp: number;
  href: string;
  linkLabel: string;
}

const formatDateTime = (value?: string | null): string => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const formatPickupDeadline = (reservation: Reservation): string => {
  const end = formatDateTime(reservation.pickupEnd);
  return end ? `avant le ${end}` : 'pendant votre créneau de retrait';
};

/** Événements de statut d'une réservation : historique MS3, sinon champs de
 * dates du cycle de vie (acceptedAt, refusedAt, …) toujours fournis par MS3. */
function statusEvents(reservation: Reservation): { toStatus: string; at: string }[] {
  if (reservation.statusHistory && reservation.statusHistory.length > 0) {
    return reservation.statusHistory
      .filter((entry) => entry.toStatus && entry.createdAt)
      .map((entry) => ({ toStatus: entry.toStatus, at: entry.createdAt }));
  }
  const events: { toStatus: string; at: string }[] = [
    { toStatus: 'PENDING', at: reservation.createdAt },
  ];
  if (reservation.acceptedAt) events.push({ toStatus: 'ACCEPTED', at: reservation.acceptedAt });
  if (reservation.refusedAt) events.push({ toStatus: 'REFUSED', at: reservation.refusedAt });
  if (reservation.cancelledAt) events.push({ toStatus: 'CANCELLED', at: reservation.cancelledAt });
  if (reservation.pickedUpAt) events.push({ toStatus: 'PICKED_UP', at: reservation.pickedUpAt });
  if (reservation.expiredAt) events.push({ toStatus: 'EXPIRED', at: reservation.expiredAt });
  return events;
}

function buildClientNotifications(reservations: Reservation[]): ReservationNotification[] {
  const notifications: ReservationNotification[] = [];
  for (const reservation of reservations) {
    const offerLabel = reservation.offerTitle || 'votre commande';
    const shopLabel = reservation.shopName || 'le commerçant';
    for (const event of statusEvents(reservation)) {
      const base = {
        id: `${reservation.id}-${event.toStatus}-${event.at}`,
        dateLabel: formatDateTime(event.at),
        timestamp: new Date(event.at).getTime(),
        href: '/reservations',
        linkLabel: 'Voir mon ticket',
      };
      switch (event.toStatus) {
        case 'ACCEPTED':
          notifications.push({
            ...base,
            title: 'Réservation confirmée par le commerçant',
            body: `${shopLabel} a confirmé « ${offerLabel} ». Votre ticket est actif : présentez le QR code en magasin ${formatPickupDeadline(reservation)}.`,
          });
          break;
        case 'REFUSED':
          notifications.push({
            ...base,
            title: 'Réservation refusée par le commerçant',
            body: `${shopLabel} n'a pas pu confirmer « ${offerLabel} ». Aucun montant n'est dû.`,
          });
          break;
        case 'PICKED_UP':
          notifications.push({
            ...base,
            title: 'Retrait confirmé',
            body: `Votre commande « ${offerLabel} » a été retirée en magasin (${shopLabel}).`,
          });
          break;
        case 'EXPIRED':
          notifications.push({
            ...base,
            title: 'Réservation expirée',
            body: `Le créneau de retrait de « ${offerLabel} » (${shopLabel}) est terminé sans retrait.`,
          });
          break;
        case 'CANCELLED':
          notifications.push({
            ...base,
            title: 'Réservation annulée',
            body: `La réservation « ${offerLabel} » (${shopLabel}) a été annulée.`,
          });
          break;
        default:
          break;
      }
    }
  }
  return notifications.sort((a, b) => b.timestamp - a.timestamp);
}

function buildMerchantNotifications(reservations: Reservation[]): ReservationNotification[] {
  const notifications: ReservationNotification[] = [];
  for (const reservation of reservations) {
    const offerLabel = reservation.offerTitle || 'une offre';
    const customerLabel = reservation.customerName || 'Un client';
    for (const event of statusEvents(reservation)) {
      const base = {
        id: `${reservation.id}-${event.toStatus}-${event.at}`,
        dateLabel: formatDateTime(event.at),
        timestamp: new Date(event.at).getTime(),
        href: '/merchant/reservations',
        linkLabel: 'Voir la réservation',
      };
      switch (event.toStatus) {
        case 'PENDING':
          notifications.push({
            ...base,
            title: 'Nouvelle réservation à confirmer',
            body: `${customerLabel} a réservé « ${offerLabel} » (${reservation.quantity} unité${reservation.quantity > 1 ? 's' : ''}). Confirmez ou refusez cette réservation depuis vos réservations.`,
          });
          break;
        case 'CANCELLED':
          notifications.push({
            ...base,
            title: 'Réservation annulée par le client',
            body: `${customerLabel} a annulé sa réservation « ${offerLabel} ».`,
          });
          break;
        case 'PICKED_UP':
          notifications.push({
            ...base,
            title: 'Retrait confirmé',
            body: `${customerLabel} a retiré « ${offerLabel} » : le ticket a été scanné.`,
          });
          break;
        case 'EXPIRED':
          notifications.push({
            ...base,
            title: 'Réservation expirée sans retrait',
            body: `Le créneau de « ${offerLabel} » s'est terminé sans retrait de la commande.`,
          });
          break;
        default:
          break;
      }
    }
  }
  return notifications.sort((a, b) => b.timestamp - a.timestamp);
}

export const NotificationsPage: React.FC = () => {
  const { pathname } = useLocation();
  const isMerchantSpace = pathname.startsWith('/merchant');
  const [notifications, setNotifications] = useState<ReservationNotification[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (isMerchantSpace) {
          const reservations = await ReservationsApi.getShopHistory();
          if (!cancelled) setNotifications(buildMerchantNotifications(reservations));
        } else {
          const { data, error } = await ReservationsApi.getMyReservationsDetailed();
          if (cancelled) return;
          if (error) {
            setLoadError(error);
            setNotifications([]);
          } else {
            setNotifications(buildClientNotifications(data));
          }
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Impossible de charger vos notifications.');
          setNotifications([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isMerchantSpace]);

  return (
    <div className="min-h-screen bg-[#FFFAF0] pb-32 font-poppins text-[#0B2C25]">
      <div className="mx-auto max-w-[1120px]">
        <p className="mb-2 text-xs font-medium text-[#7B8178]">
          {isMerchantSpace ? 'Mon espace commerçant / Notifications' : 'Mon espace / Notifications'}
        </p>
        <h1 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px]">
          Notifications
        </h1>
        <p className="mt-1 text-sm text-[#73796F]">
          Retrouvez ici les confirmations et rappels liés à vos réservations.
        </p>

        {notifications === null ? (
          <p className="mt-6 text-sm text-[#73796F]" role="status">
            Chargement de vos notifications…
          </p>
        ) : loadError ? (
          <div
            className="mt-6 flex flex-col items-center rounded-[20px] border border-[#DBF0DD] bg-white px-6 py-14 text-center shadow-sm"
            role="alert"
          >
            <p className="text-[16px] font-semibold">Impossible de charger vos notifications</p>
            <p className="mt-1 max-w-[420px] text-[12px] leading-normal text-[#78847F]">{loadError}</p>
          </div>
        ) : notifications.length > 0 ? (
          <ul className="mt-6 flex flex-col gap-3">
            {notifications.map((notification) => (
              <li
                key={notification.id}
                className="flex items-start gap-4 rounded-[20px] border border-[#DBF0DD] bg-white px-5 py-4 shadow-sm"
              >
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#EBEEE1] text-[#17664E]">
                  <Bell size={20} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold leading-snug">{notification.title}</p>
                  <p className="mt-1 text-[13px] leading-normal text-[#5C665E]">{notification.body}</p>
                  <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#78847F]">
                    <span>{notification.dateLabel}</span>
                    <Link to={notification.href} className="font-semibold text-[#17664E] hover:underline">
                      {notification.linkLabel}
                    </Link>
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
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
        )}
      </div>
    </div>
  );
};

export default NotificationsPage;
