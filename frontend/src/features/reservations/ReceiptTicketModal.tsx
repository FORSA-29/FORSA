import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Reservation } from './types';
import { useMs1Profile, headerLocationLabel, headerInitials } from './useMs1Profile';
import { useLocation } from '../../context/LocationContext';
import { BackButton } from '../../components/ui';
import { HeaderBellButton } from '../notifications/HeaderBellButton';
import { MobileTopBar } from '../../components/layout/MobileTopBar';
import './ticket-animation.css';

import IconHeaderLocation from './assets/icons/header-location.svg';

import ImgTicketZigzag from './assets/receipt/ticket-zigzag.svg';
import ImgTicketBorder from './assets/receipt/ticket-border.svg';
import ImgTicketDots from './assets/receipt/ticket-dots.svg';
import ImgTicketQr from './assets/receipt/ticket-qr.svg';
import ImgPrinterLed from './assets/receipt/printer-led.svg';
import ImgStatusTick from './assets/receipt/status-tick.svg';
import ImgDarkTick from './assets/receipt/dark-tick.svg';
import ImgDarkClock from './assets/receipt/dark-clock.svg';
import ImgTrackCheck from './assets/receipt/track-check-circle.svg';
import ImgStepTick from './assets/receipt/step-tick.svg';
import ImgStepCurrent from './assets/receipt/step-current.svg';
import ImgStepStar from './assets/receipt/step-star.svg';
import ImgMapBg from './assets/receipt/map-bg.svg';
import ImgPinLocation from './assets/receipt/pin-location.svg';
import ImgNav from './assets/receipt/nav.svg';
import ImgTipQr from './assets/receipt/tip-qr.svg';
import ImgTipWallet from './assets/receipt/tip-wallet.svg';
import ImgTipBag from './assets/receipt/tip-bag.svg';

interface ReceiptTicketModalProps {
  isOpen: boolean;
  reservation: Reservation | null;
  onClose: () => void;
  onCancel?: (reservation: Reservation) => void;
}

/** Durée de sortie du ticket (choix d'implémentation, pas une valeur Figma). */
const TICKET_ANIMATION_DURATION_S = 1.8;

/** Icône Figma : conteneur + insets exacts exportés par Figma. */
const FigIcon: React.FC<{ src: string; size: number; inset: string; inner: string }> = ({
  src,
  size,
  inset,
  inner,
}) => (
  <div className="relative shrink-0 overflow-clip" style={{ width: size, height: size }}>
    <div className="absolute" style={{ inset }}>
      <div className="absolute" style={{ inset: inner }}>
        <img src={src} alt="" className="block size-full max-w-none" />
      </div>
    </div>
  </div>
);

const Dots: React.FC<{ top: number }> = ({ top }) => (
  <div className="absolute left-[33.6px] w-[280.8px]" style={{ top }}>
    <img src={ImgTicketDots} alt="" className="block w-full max-w-none -mt-[1.2px]" />
  </div>
);

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const isValid = (d: Date) => !Number.isNaN(d.getTime());
const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const dayLabel = (d: Date) => {
  const now = new Date();
  if (sameDay(d, now)) return 'Aujourd’hui';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return 'Hier';
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
};

export const ReceiptTicketModal: React.FC<ReceiptTicketModalProps> = ({
  isOpen,
  reservation,
  onClose,
  onCancel,
}) => {
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    // Verrouille le scroll de fond : seul le justificatif défile (pas de double barre).
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen, onClose]);

  // En-tête synchronisé avec le vrai profil MS1 (localisation + photo)
  const profileUser = useMs1Profile(isOpen);
  const { location: currentLocation } = useLocation();
  // Localisation réelle : préférence MS1, sinon localisation courante du contexte
  const locationLabel =
    headerLocationLabel(profileUser) || currentLocation.label || 'Ma localisation à définir';
  const avatarInitials = headerInitials(profileUser);
  const [avatarError, setAvatarError] = useState(false);
  useEffect(() => {
    setAvatarError(false);
  }, [profileUser?.avatarUrl]);

  if (!isOpen || !reservation) return null;

  const productName = reservation.offerTitle || 'Commande FORSA';
  const shopName = reservation.shopName || 'Commerce partenaire';
  const shopDistance = reservation.shopDistance || reservation.shopAddress || '';
  const totalNum = Math.round(parseFloat(reservation.totalPrice) || 0);
  const price = `${totalNum} DA`;
  const unitPrice =
    reservation.quantity > 0 ? `${Math.round(totalNum / reservation.quantity)} DA` : price;
  const unitsLabel = `${reservation.quantity} unité${reservation.quantity > 1 ? 's' : ''} × ${unitPrice}`;
  // En attente : numéro dérivé du seul id (le code de retrait n'est pas encore
  // présenté au client tant que le commerçant n'a pas confirmé).
  const reservationNum =
    reservation.status === 'PENDING'
      ? `FORSA-${reservation.id.slice(0, 6).toUpperCase()}-${reservation.id.slice(-3).toUpperCase()}`
      : `FORSA-${(reservation.pickupCode || reservation.id.slice(0, 6)).replace('-', '')}-${reservation.id
          .slice(-3)
          .toUpperCase()}`;

  const start = new Date(reservation.pickupStart);
  const end = new Date(reservation.pickupEnd);
  const created = new Date(reservation.createdAt);
  const startStr = isValid(start) ? hhmm(start) : '—';
  const endStr = isValid(end) ? hhmm(end) : '—';
  const slotStr = `${startStr} – ${endStr}`;
  const retraitDate = isValid(start)
    ? `${pad(start.getDate())}/${pad(start.getMonth() + 1)}/${start.getFullYear()}`
    : '';
  const retraitLine = `RETRAIT : ${retraitDate ? `${retraitDate} · ` : ''}${slotStr}`;
  const createdLine = isValid(created) ? `${dayLabel(created)} · ${hhmm(created)}` : '';

  // Temps restant + progression (carte sombre)
  const now = Date.now();
  const totalMs = isValid(start) && isValid(end) ? end.getTime() - start.getTime() : 0;
  const remainingMs = isValid(end) ? end.getTime() - now : 0;
  const progressPct =
    totalMs > 0 ? Math.min(100, Math.max(0, ((now - start.getTime()) / totalMs) * 100)) : 0;
  const remainingLabel = (() => {
    if (remainingMs <= 0) return 'Créneau terminé';
    const h = Math.floor(remainingMs / 3600000);
    const m = Math.round((remainingMs % 3600000) / 60000);
    return h > 0 ? `Il vous reste ${h} h ${pad(m)}` : `Il vous reste ${m} min`;
  })();
  const slotDayLabel = isValid(start) ? dayLabel(start) : 'Aujourd’hui';

  const isAccepted = reservation.status === 'ACCEPTED';
  const isPending = reservation.status === 'PENDING';
  const isPickedUp = reservation.status === 'PICKED_UP';
  const isExpired = reservation.status === 'EXPIRED';
  const isCancelled = reservation.status === 'CANCELLED' || reservation.status === 'REFUSED';
  const canCancel = (isPending || isAccepted) && !!onCancel;

  const statusLabel = isPickedUp
    ? 'Retirée · ticket scanné'
    : isExpired
      ? 'Réservation expirée'
      : isCancelled
        ? 'Réservation annulée'
        : isPending
          ? 'En attente du commerçant'
          : 'Confirmée par le commerçant';

  const darkTitle = isPickedUp
    ? 'Retiré'
    : isExpired
      ? 'Expiré'
      : isCancelled
        ? 'Annulée'
        : isPending
          ? 'En attente'
          : 'Prêt à retirer';
  const darkSubtitle = isPickedUp
    ? 'Ticket scanné en magasin'
    : isPending
      ? 'En attente de confirmation du commerçant'
      : isCancelled
        ? 'Aucun retrait · réservation annulée'
        : isExpired
          ? 'Créneau dépassé · aucun retrait'
          : 'Ticket généré · à scanner en magasin';

  // Suivi aligné sur le cycle réel MS3 : Réservée -> confirmation du commerçant
  // (ACCEPTED) -> ticket actif -> retrait. Tant que le commerçant n'a pas
  // confirmé, le ticket n'est ni « généré » ni présentable (le scan serait
  // refusé par MS3, qui n'accepte le retrait qu'en ACCEPTED).
  const acceptedDate = reservation.acceptedAt ? new Date(reservation.acceptedAt) : null;
  const acceptedLine =
    acceptedDate && isValid(acceptedDate)
      ? `${dayLabel(acceptedDate)} · ${hhmm(acceptedDate)}`
      : 'Confirmée';
  type StepState = 'done' | 'current' | 'todo';
  const terminal = isCancelled || isExpired;
  const trackingSteps: { label: string; sub: string; state: StepState }[] = [
    { label: 'Réservée', sub: createdLine, state: 'done' },
    {
      label: 'Confirmation du commerçant',
      sub: terminal ? '—' : isPending ? 'En attente du commerçant' : acceptedLine,
      state: terminal ? 'todo' : isPending ? 'current' : 'done',
    },
    {
      label: 'Ticket généré',
      sub: terminal ? '—' : isPending ? 'Après confirmation' : `Code ${reservation.pickupCode}`,
      state: terminal || isPending ? 'todo' : 'done',
    },
    {
      label: 'Retrait',
      sub: 'Scan en magasin',
      state: isPickedUp ? 'done' : isAccepted && !terminal ? 'current' : 'todo',
    },
  ];
  const currentStepIndex = trackingSteps.findIndex((s) => s.state === 'current');
  const trackingBadge = isPickedUp
    ? 'Terminée'
    : isCancelled
      ? 'Annulée'
      : isExpired
        ? 'Expirée'
        : currentStepIndex >= 0
          ? `Étape ${currentStepIndex + 1} sur 4`
          : 'Suivi';

  return (
    <div
      className="receipt-modal-scroll fixed inset-x-0 top-0 bottom-0 z-[80] overflow-y-auto overflow-x-hidden bg-[#FFFAF0] font-poppins md:left-[238px]"
      role="dialog"
      aria-modal="true"
    >
      {/* Barre du haut mobile (composant unique, style FORSA) : ce plein
          écran recouvre le layout, la barre doit donc être réaffichée ici */}
      <MobileTopBar
        logoTo="/welcome"
        bellTo="/notifications"
        profileTo="/profile"
        avatarUrl={avatarError ? undefined : (profileUser?.avatarUrl ?? undefined)}
        initials={avatarInitials}
        displayName={profileUser?.fullName ?? undefined}
        locationLabel={locationLabel}
        locationTo="/profile/location"
      />

      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-3 px-3 pt-3 pb-[calc(92px+env(safe-area-inset-bottom))] sm:gap-[24px] sm:px-8 sm:pt-[30px] sm:pb-[40px]">
        {/* ===== Page header — Figma 1:16543 ===== */}
        <div className="flex w-full flex-row flex-wrap items-center justify-between gap-[16px]">
          <div className="flex min-w-[260px] flex-1 flex-col gap-[3px] text-[#0B2C25]">
            {/* Flèche retour sur la même ligne que le titre */}
            <div className="flex items-center gap-3">
              <BackButton label="Mes réservations" onClick={onClose} />
              <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px]">Justificatif de retrait</h1>
            </div>
            <p className="max-w-[560px] text-[14px] leading-relaxed text-[#68756E]">
              {isPending
                ? 'Votre QR code sera activé dès que le commerçant confirmera votre réservation. Présentez-le ensuite en magasin pour le retrait.'
                : 'Présentez ce QR code au commerçant : lui seul confirme le retrait après votre règlement en magasin.'}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-[14px]">
            <Link
              to="/profile/location"
              title="Ma localisation"
              aria-label="Ma localisation"
              className="hidden items-center gap-[7px] pr-[12px] cursor-pointer md:flex"
            >
              <FigIcon src={IconHeaderLocation} size={18} inset="8.33% 12.49% 8.33% 12.5%" inner="-5% -5.56%" />
              <span className="text-[12px] font-normal leading-[1.5] text-[#0B2C25] truncate max-w-[160px]">
                {locationLabel}
              </span>
            </Link>
            {/* Cloche unique du site (44px/glyphe 24px, badge non-lues MS5) */}
            <HeaderBellButton to="/notifications" className="hidden md:flex" />
            {/* Avatar : photo du profil MS1 (initiales si aucune photo),
                clic -> page profil */}
            <Link
              to="/profile"
              title="Mon profil"
              aria-label="Mon profil"
              className="hidden size-11 shrink-0 items-center justify-center rounded-full bg-[#D9D9D9] text-xs font-bold text-[#0B2C25] overflow-hidden cursor-pointer md:flex"
            >
              {profileUser?.avatarUrl && !avatarError ? (
                <img
                  src={profileUser.avatarUrl}
                  alt={profileUser.fullName || 'Mon profil'}
                  className="size-full rounded-full object-cover"
                  onError={() => setAvatarError(true)}
                />
              ) : (
                avatarInitials
              )}
            </Link>
          </div>
        </div>

        {/* ===== Colonnes — Figma 1:16559 ===== */}
        <div className="flex w-full flex-col items-center gap-6 overflow-clip lg:flex-row lg:items-start lg:gap-[24px]">
          {/* ---------- Scène du ticket (1:16560) ---------- */}
          {/* Mobile : la scène Figma (500×787) est réduite proportionnellement
              pour tenir dans la largeur de l'écran au lieu d'être coupée. */}
          <div className="relative flex h-[520px] w-full shrink-0 justify-center overflow-hidden min-[400px]:h-[614px] sm:h-[787px] lg:h-[567px] lg:w-[46%] xl:h-[787px] xl:w-[500px]">
            <div className="flex h-[787px] w-[500px] shrink-0 origin-top flex-col items-center justify-center rounded-[32px] p-[16px] scale-[0.66] min-[400px]:scale-[0.78] sm:scale-100 lg:scale-[0.72] xl:scale-100">
            <div className="relative h-[743px] shrink-0 w-[468px]">
                  {/* Sortie du ticket : rogne le ticket (1:16562) */}
                  <div className="absolute left-0 top-[25.2px] h-[717.6px] w-[468px] overflow-clip">
                    {/* Ticket justificatif (1:16563) : toutes les couches partagent ce repère. */}
                    <div
                      className="receipt-ticket-anim absolute left-[60px] top-[13.2px] h-[687.6px] w-[348px]"
                      style={{ '--receipt-ticket-duration': `${TICKET_ANIMATION_DURATION_S}s` } as React.CSSProperties}
                    >
                      {/* Ticket zigzag (vecteur Figma) */}
                      <div className="absolute inset-0">
                        <div className="absolute inset-[-2.09%_-6.9%_-4.89%_-6.9%]">
                          <img src={ImgTicketZigzag} alt="" className="block size-full max-w-none" />
                        </div>
                      </div>

                      {/* Statut */}
                      <div className="absolute left-[79.2px] top-[30px] flex items-center gap-[6px] whitespace-nowrap rounded-[120px] bg-[#DBF0DD] px-[12px] py-[4.8px]">
                        <FigIcon
                          src={ImgStatusTick}
                          size={14.4}
                          inset="27.08% 20.83% 27.09% 20.83%"
                          inner="-13.63% -10.71% -13.64% -10.71%"
                        />
                        <span className="text-[13.2px] font-medium text-[#17664E]">{statusLabel}</span>
                      </div>

                      {/* Produit */}
                      <div className="absolute left-[33.6px] top-[72px] flex w-[280.8px] flex-col items-center gap-[2.4px] text-center">
                        <p className="max-w-full truncate text-[24px] font-bold text-[#17664E]">{productName}</p>
                        <p className="max-w-full truncate text-[13.2px] font-normal text-[rgba(11,44,37,0.71)]">
                          {[shopName, shopDistance].filter(Boolean).join(' · ')}
                        </p>
                      </div>

                      {/* Photo du produit : vraie photo MS2 enrichie sur la réservation */}
                      <div className="absolute left-[33.6px] top-[142.8px] h-[100.8px] w-[280.8px] overflow-hidden rounded-[16.8px] bg-[#D9D9D9]">
                        {reservation.photoUrl && (
                          <img
                            src={reservation.photoUrl}
                            alt={productName}
                            className="h-full w-full object-cover"
                            onError={(event) => {
                              event.currentTarget.style.display = 'none';
                            }}
                          />
                        )}
                      </div>

                      <Dots top={255.6} />
                      <p className="absolute left-[174px] top-[267.6px] w-[280.8px] -translate-x-1/2 text-center text-[13.2px] font-medium text-[#0B2C25]">
                        {retraitLine}
                      </p>
                      <Dots top={300} />

                      {/* Ligne article */}
                      <div className="absolute left-[33.6px] top-[312px] flex w-[280.8px] items-center justify-between gap-[8px]">
                        <div className="flex min-w-px flex-1 flex-col gap-[1.2px]">
                          <p className="truncate text-[14.4px] font-medium text-[#0B2C25]" title={productName}>
                            {productName}
                          </p>
                          <p className="truncate text-[12px] font-normal text-[rgba(11,44,37,0.71)]">{unitsLabel}</p>
                        </div>
                        <p className="shrink-0 whitespace-nowrap text-[19.2px] font-bold text-[#0B2C25]">{price}</p>
                      </div>

                      <Dots top={364.8} />

                      {/* QR code : flouté tant que le commerçant n'a pas confirmé */}
                      <div className="absolute left-[97.2px] top-[376.8px] flex items-center justify-center rounded-[16.8px] border-[1.2px] border-solid border-[#E8EBDF] bg-white p-[9.6px]">
                        <div className="relative size-[132px] shrink-0">
                          <img
                            src={reservation.qrCodeData || ImgTicketQr}
                            alt={isPending ? 'QR du ticket (activé après confirmation)' : `QR ${reservation.pickupCode}`}
                            className={`absolute inset-0 block size-full max-w-none object-contain${isPending ? ' opacity-40 blur-[6px]' : ''}`}
                          />
                        </div>
                        {isPending && (
                          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[16.8px] bg-white/40 p-[12px] text-center">
                            <p className="text-[12px] font-semibold leading-snug text-[#0B2C25]">
                              Activé après confirmation du commerçant
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Code de retrait */}
                      <div className="absolute left-[33.6px] top-[537.6px] flex w-[280.8px] flex-col items-center gap-[2.4px] text-center whitespace-nowrap">
                        <p className="text-[12px] font-normal text-[rgba(11,44,37,0.71)]">CODE DE RETRAIT</p>
                        <p
                          className={
                            isPending
                              ? 'text-[16px] font-semibold text-[#0B2C25]'
                              : 'select-all text-[26.4px] font-bold tracking-[3.168px] text-[#0B2C25]'
                          }
                        >
                          {isPending ? 'En attente de confirmation' : reservation.pickupCode}
                        </p>
                        <p className="text-[12px] font-normal text-[rgba(11,44,37,0.71)]">
                          N° de réservation : {reservationNum}
                        </p>
                      </div>

                      <p className="absolute left-[174px] top-[627.6px] w-[280.8px] -translate-x-1/2 text-center text-[13.2px] font-semibold text-[#17664E]">
                        Merci de lutter contre le gaspillage !
                      </p>

                      {/* Bordure ondulée (vecteur Figma) */}
                      <div className="pointer-events-none absolute left-[7.2px] top-[7.2px] h-[652.8px] w-[333.6px]">
                        <div className="absolute inset-[-0.11%_-0.22%]">
                          <img src={ImgTicketBorder} alt="" className="block size-full max-w-none" />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Fente imprimante + voyant (au-dessus du ticket) */}
                  <div className="absolute left-[36px] top-[9.6px] h-[31.2px] w-[396px] rounded-[15.6px] bg-[#0B2C25] shadow-[0px_4.8px_12px_0px_rgba(0,0,0,0.18)]" />
                  <div className="absolute left-[408px] top-[21.6px] size-[7.2px]">
                    <img src={ImgPrinterLed} alt="" className="absolute inset-0 block size-full max-w-none" />
                  </div>
                </div>
            </div>
          </div>

          {/* ---------- Colonne principale (1:16603) ---------- */}
          <div className="flex w-full min-w-0 flex-1 flex-col gap-3 overflow-clip sm:gap-[24px]">
    {/* Carte retrait à venir (1:16604) */}
    <div className="flex w-full flex-col gap-2 overflow-clip rounded-[20px] bg-[#0B2C25] p-3 sm:gap-3 sm:rounded-[24px] sm:p-[22px]">
      <div className="flex w-full items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 sm:gap-[12px]">
          <div className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-[#41967D] sm:size-[40px]">
            <FigIcon
              src={ImgDarkTick}
              size={16}
              inset="27.08% 20.83% 27.08% 20.84%"
              inner="-8.19% -6.42% -8.18% -6.44%"
            />
          </div>
          <div className="flex min-w-0 flex-col gap-px">
            <p className="truncate text-[13px] font-semibold text-white sm:text-[16px]">{darkTitle}</p>
            <p className="truncate text-[10px] font-normal text-[#DBF0DD] sm:text-[11px]">{darkSubtitle}</p>
          </div>
        </div>
        <div className="hidden flex-col items-end gap-px whitespace-nowrap sm:flex">
          <p className="text-[11px] font-normal text-[#DBF0DD]">N° de réservation</p>
          <p className="text-[14px] font-semibold text-white">{reservationNum}</p>
        </div>
      </div>

      <div className="flex w-full items-end justify-between gap-2 whitespace-nowrap">
        <div className="flex min-w-0 flex-col gap-[1px] sm:gap-[2px]">
          <p className="text-[10px] font-normal text-[#DBF0DD] sm:text-[12px]">À retirer avant</p>
          <p className="text-[24px] font-bold leading-none text-white sm:text-[48px]">{endStr}</p>
          <p className="truncate text-[10px] font-normal text-[#DBF0DD] sm:text-[12px]">
            {slotDayLabel} · créneau {slotStr}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-[1px] text-[#DBF0DD] sm:gap-[2px]">
          <p className="text-[10px] font-normal sm:text-[12px]">À payer sur place</p>
          <p className="text-[17px] font-bold leading-none sm:text-[30px]">{price}</p>
        </div>
      </div>

      <div className="flex w-full flex-col gap-[6px] sm:gap-[8px]">
        <div className="flex w-full items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-[5px] sm:gap-[6px]">
            <FigIcon
              src={ImgDarkClock}
              size={12}
              inset="8.34% 8.32% 8.33% 8.34%"
              inner="-6.43% -6.42% -6.43% -6.44%"
            />
            <p className="truncate text-[10px] font-semibold text-white sm:text-[12px]">{remainingLabel}</p>
          </div>
          <p className="shrink-0 whitespace-nowrap text-[10px] font-normal text-[#DBF0DD] sm:text-[11px]">{startStr}</p>
        </div>
        <div className="relative flex h-[6px] w-full items-start overflow-clip rounded-[3px] bg-[rgba(255,255,255,0.15)] sm:h-[8px] sm:rounded-[4px]">
          <div className="absolute left-0 top-0 h-full bg-[#7BE3AC]" style={{ width: `${progressPct}%` }} />
        </div>
      </div>
    </div>

    {/* Carte suivi (1:16631) */}
    <div className="flex w-full flex-col gap-2.5 overflow-clip rounded-[20px] border-[1.5px] border-solid border-[#DBF0DD] bg-white p-3 sm:gap-3.5 sm:rounded-[24px] sm:p-[20px]">
      <div className="flex w-full items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 sm:gap-[12px]">
          <div className="flex size-[30px] shrink-0 items-center justify-center rounded-full border border-solid border-[#235347] bg-[#EEF7EC] sm:size-[44px]">
            <div className="scale-[0.72] sm:scale-100">
              <FigIcon
                src={ImgTrackCheck}
                size={22}
                inset="8.33% 8.34% 8.33% 8.33%"
                inner="-4.09% -4.1% -4.09% -4.08%"
              />
            </div>
          </div>
          <p className="truncate text-[13px] font-medium text-[#0B2C25] sm:text-[20px]">Suivi de la réservation</p>
        </div>
        <div className="flex shrink-0 items-start rounded-full bg-[#FDF3D8] px-2 py-1 sm:px-[12px] sm:py-[5px]">
          <p className="whitespace-nowrap text-[9px] font-semibold text-[#6B4E00] sm:text-[11px]">{trackingBadge}</p>
        </div>
      </div>

      {/* Suivi : une seule ligne horizontale (icônes + traits + libellés
          centrés), mobile comme desktop */}
      <div className="flex w-full flex-row items-start">
        {trackingSteps.map((s, i) => {
          const done = s.state === 'done';
          const current = s.state === 'current';
          const nextStep = trackingSteps[i + 1];
          const traitGreen = done && !!nextStep && nextStep.state !== 'todo';
          return (
            <div key={s.label} className="flex min-w-px flex-1 flex-col items-center gap-1.5 sm:gap-[10px]">
              <div className="relative flex w-full justify-center">
                {done ? (
                  <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#17664E] sm:size-[34px]">
                    <div className="scale-[0.76] sm:scale-100">
                      <FigIcon src={ImgStepTick} size={18} inset="27.08% 20.83%" inner="-9.09% -7.14%" />
                    </div>
                  </div>
                ) : current ? (
                  <div className="relative size-6 shrink-0 sm:size-[34px]">
                    <img src={ImgStepCurrent} alt="" className="absolute inset-0 block size-full max-w-none" />
                  </div>
                ) : (
                  <div className="flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-solid border-[#DBF0DD] bg-white sm:size-[34px]">
                    <div className="scale-[0.76] sm:scale-100">
                      <FigIcon
                        src={ImgStepStar}
                        size={16}
                        inset="8.33% 8.34% 8.34% 8.33%"
                        inner="-5.62% -5.65% -5.64% -5.63%"
                      />
                    </div>
                  </div>
                )}
                {i < trackingSteps.length - 1 && (
                  <div
                    className={`absolute left-[calc(50%+15px)] right-[calc(-50%+15px)] top-1/2 h-[3px] -translate-y-1/2 rounded-[2px] sm:left-[calc(50%+21px)] sm:right-[calc(-50%+21px)] sm:h-[4px] ${traitGreen ? 'bg-[#17664E]' : 'bg-[#EBEEE1]'}`}
                  />
                )}
              </div>
              <div className="flex min-w-0 flex-col items-center gap-px px-0.5 text-center">
                <p className={`text-[9.5px] font-semibold leading-snug sm:text-[14px] ${current ? 'text-[#17664E]' : 'text-[#0B2C25]'}`}>
                  {s.label}
                </p>
                <p className="text-[8px] font-normal leading-snug text-[rgba(11,44,37,0.71)] sm:text-[11px]">{s.sub}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>

    {/* Rangée basse (1:16671) */}
    <div className="flex w-full flex-wrap content-start items-start gap-3 overflow-clip sm:gap-[24px]">
      {/* Carte commerce */}
      <div className="flex w-full min-w-[240px] flex-1 flex-col gap-2.5 overflow-clip rounded-[20px] border-[1.5px] border-solid border-[#DBF0DD] bg-white p-3 sm:gap-[12px] sm:rounded-[24px] sm:p-[16px]">
        <div className="relative h-[60px] w-full shrink-0 overflow-hidden rounded-[12px] sm:h-[96px] sm:rounded-[16px]">
          <img src={ImgMapBg} alt="" className="absolute inset-0 block h-full w-full object-cover" />
          <div className="absolute inset-0 origin-top-left scale-[0.8] sm:scale-100">
            {/* Repères : photos des produits fournies par le backend (gris en attendant) */}
            <div className="absolute left-[62px] top-[39px] size-[28px] rounded-[14px] bg-white drop-shadow-[0px_3px_4px_rgba(0,0,0,0.18)]">
              <div className="absolute left-[5px] top-[5px] size-[18px] rounded-full bg-[#D9D9D9]" />
            </div>
            <div className="absolute left-[121px] top-[25px] size-[36px] rounded-[18px] border-4 border-solid border-[#17664E] bg-white drop-shadow-[0px_3px_4px_rgba(0,0,0,0.18)]">
              <div className="absolute left-[3px] top-[3px] size-[22px] rounded-full bg-[#D9D9D9]" />
            </div>
            <div className="absolute left-[193px] top-[44px] size-[28px] rounded-[14px] bg-white drop-shadow-[0px_3px_4px_rgba(0,0,0,0.18)]">
              <div className="absolute left-[5px] top-[5px] size-[18px] rounded-full bg-[#D9D9D9]" />
            </div>
          </div>
        </div>
        <div className="flex w-full flex-col gap-[2px]">
          <p className="truncate text-[13px] font-semibold text-[#0B2C25] sm:text-[16px]">{shopName}</p>
          <div className="flex items-center gap-[5px] sm:gap-[6px]">
            <FigIcon
              src={ImgPinLocation}
              size={12}
              inset="8.34% 20.82% 8.33% 20.84%"
              inner="-6.43% -9.17% -6.43% -9.2%"
            />
            <p className="truncate text-[10px] font-normal text-[rgba(11,44,37,0.71)] sm:text-[12px]">{shopDistance}</p>
          </div>
        </div>
        <a
          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(shopName + ' ' + shopDistance)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-[34px] w-full items-center justify-center gap-[6px] rounded-[10px] bg-[#0B2C25] px-[12px] sm:h-[42px] sm:gap-[8px] sm:rounded-[12px] sm:px-[16px]"
        >
          <FigIcon src={ImgNav} size={14} inset="12.5%" inner="-6.25%" />
          <span className="whitespace-nowrap text-[11px] font-semibold text-white sm:text-[13px]">Voir l’itinéraire</span>
        </a>
      </div>

      {/* Carte bon à savoir */}
      <div className="flex w-full min-w-[240px] flex-1 flex-col gap-2 overflow-clip rounded-[20px] border-[1.5px] border-solid border-[#DBF0DD] bg-white p-3 sm:gap-[12px] sm:rounded-[24px] sm:p-[16px]">
        <p className="truncate text-[13px] font-semibold text-[#0B2C25] sm:text-[16px]">Bon à savoir</p>
        {[
          { src: ImgTipQr, inset: '8.33% 8.34% 8.34% 8.33%', inner: '-5.62% -5.63% -5.63% -5.62%', t: 'Montrez ce QR code' },
          { src: ImgTipWallet, inset: '8.33% 12.5%', inner: '-5.64% -6.25% -5.62% -6.25%', t: 'Réglez sur place' },
          { src: ImgTipBag, inset: '8.33% 12.5%', inner: '-5.62% -6.25%', t: 'Apportez votre sac' },
        ].map((row) => (
          <div key={row.t} className="flex w-full items-center gap-2 sm:gap-[10px]">
            <div className="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-[#EBEEE1] sm:size-[32px]">
              <FigIcon src={row.src} size={14} inset={row.inset} inner={row.inner} />
            </div>
            <p className="truncate text-[11px] font-normal text-[#0B2C25] sm:text-[13px]">{row.t}</p>
          </div>
        ))}
        {canCancel && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onCancel!(reservation);
            }}
            className="mt-0.5 flex h-[34px] w-full cursor-pointer items-center justify-center rounded-[10px] border border-solid border-[#78847F] px-[12px] sm:h-[42px] sm:rounded-[12px] sm:px-[16px]"
          >
            <span className="truncate text-[11px] font-semibold text-[#0B2C25] sm:text-[13px]">
              Annuler avant le retrait
            </span>
          </button>
        )}
      </div>
    </div>
        </div>
      </div>
    </div>
  </div>
);
};

export default ReceiptTicketModal;