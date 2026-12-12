import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CalendarCheck2,
  Check,
  CheckCircle2,
  Clock3,
  History,
  Inbox,
  Loader2,
  Package,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  ShoppingBag,
  Wallet,
  X,
} from '../../components/ui/DsIcons';
import { BackButton } from '../../components/ui';
import { ReservationsApi } from './services/reservationsApi';
import type { Reservation, ReservationStatus } from './types';

// ---------------------------------------------------------------------------
// Présentation FORSA (design system partagé : crème #FFFAF0, blanc,
// bordures #DBF0DD, vert profond #0B2C25 / #17664E, Poppins, arrondis 16-24)
// ---------------------------------------------------------------------------

type MerchantTab = 'pending' | 'accepted' | 'done' | 'all';

const STATUS_META: Record<ReservationStatus, { label: string; classes: string }> = {
  PENDING: {
    label: 'En attente',
    classes: 'bg-[#FFF4D6] text-[#8A5A00] border-[#F1D48A]',
  },
  ACCEPTED: {
    label: 'Acceptée · à retirer',
    classes: 'bg-[#DBF0DD] text-[#17664E] border-[#B9E2C0]',
  },
  REFUSED: {
    label: 'Refusée',
    classes: 'bg-[#FDECEA] text-[#9B2C2C] border-[#F5C6C0]',
  },
  PICKED_UP: {
    label: 'Retirée',
    classes: 'bg-[#DBF0DD] text-[#17664E] border-[#B9E2C0]',
  },
  CANCELLED: {
    label: 'Annulée',
    classes: 'bg-[#EBEEE1] text-[#5C6B64] border-[#D8DECE]',
  },
  EXPIRED: {
    label: 'Expirée',
    classes: 'bg-[#EBEEE1] text-[#5C6B64] border-[#D8DECE]',
  },
};

const formatPrice = (value: string) => {
  const amount = Number(value);
  return Number.isFinite(amount)
    ? `${new Intl.NumberFormat('fr-FR').format(amount)} DA`
    : `${value} DA`;
};

const formatSlot = (startStr: string, endStr: string) => {
  try {
    const start = new Date(startStr);
    const end = new Date(endStr);
    if (Number.isNaN(start.getTime())) return 'Horaire à confirmer';
    const startTime = start.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const endTime = end.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const now = new Date();
    const isToday =
      start.getDate() === now.getDate() &&
      start.getMonth() === now.getMonth() &&
      start.getFullYear() === now.getFullYear();
    if (isToday) return `Aujourd'hui · ${startTime} – ${endTime}`;
    const day = String(start.getDate()).padStart(2, '0');
    const month = String(start.getMonth() + 1).padStart(2, '0');
    return `${day}/${month} · ${startTime} – ${endTime}`;
  } catch {
    return 'Horaire à confirmer';
  }
};

const formatDateTime = (value?: string | null) => {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '-'
    : date.toLocaleString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
};

const customerInitials = (r: Reservation) => {
  const name = (r.customerName || r.customerEmail || '?').trim();
  const parts = name.split(/[\s@.]+/).filter(Boolean);
  const initials = (parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '');
  return (initials || '?').toUpperCase();
};

interface MerchantReservationCardProps {
  reservation: Reservation;
  busy: boolean;
  onAccept: () => void;
  onRefuse: () => void;
  onConfirmPickup: () => void;
}

/**
 * Carte réservation commerçant (charte FORSA) : photo de l'offre, client,
 * créneau de retrait, total et code ; actions Accepter/Refuser uniquement
 * pour les demandes en attente, confirmation guidée vers le bloc retrait
 * pour les réservations acceptées.
 */
const MerchantReservationCard: React.FC<MerchantReservationCardProps> = ({
  reservation: r,
  busy,
  onAccept,
  onRefuse,
  onConfirmPickup,
}) => {
  const [photoError, setPhotoError] = useState(false);
  const meta = STATUS_META[r.status];
  const isPending = r.status === 'PENDING';
  const isAccepted = r.status === 'ACCEPTED';

  return (
    <li className="rounded-[20px] border border-[#DBF0DD] bg-white p-4 shadow-[0px_4px_12px_rgba(11,44,37,0.05)] transition hover:shadow-[0px_6px_18px_rgba(11,44,37,0.08)] sm:p-5">
      <div className="flex gap-4">
        {/* Photo de l'offre (MS2) ou repli discret */}
        <div className="flex size-[72px] shrink-0 items-center justify-center overflow-hidden rounded-[16px] bg-[#EEF7EC] sm:size-[84px]">
          {r.photoUrl && !photoError ? (
            <img
              src={r.photoUrl}
              alt={r.offerTitle || 'Offre réservée'}
              className="size-full object-cover"
              onError={() => setPhotoError(true)}
            />
          ) : (
            <ShoppingBag size={28} className="text-[#17664E]/60" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="min-w-0 text-[16px] font-semibold leading-snug">
              {r.offerTitle || `Réservation #${r.id.slice(0, 6)}`}
            </p>
            <span
              className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-bold leading-none ${meta.classes}`}
            >
              {meta.label}
            </span>
          </div>

          <div className="mt-2 flex items-center gap-2.5">
            <span className="flex size-[30px] shrink-0 items-center justify-center rounded-full border border-[#DBF0DD] bg-[#EEF7EC] text-[11px] font-bold text-[#17664E]">
              {customerInitials(r)}
            </span>
            <p className="min-w-0 truncate text-[13px] font-medium text-[#0B2C25]/80">
              {r.customerName || r.customerEmail}
            </p>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-[#0B2C25]/75">
            <span className="flex items-center gap-1.5">
              <Clock3 size={15} className="text-[#17664E]" />
              Retrait : {formatSlot(r.pickupStart, r.pickupEnd)}
            </span>
            <span className="flex items-center gap-1.5">
              <Package size={15} className="text-[#17664E]" />
              Quantité : {r.quantity}
            </span>
            <span className="font-semibold text-[#0B2C25]">{formatPrice(r.totalPrice)}</span>
          </div>

          <p className="mt-1.5 text-[12px] text-[#0B2C25]/55">
            Réservation reçue le {formatDateTime(r.createdAt)}
          </p>
        </div>
      </div>

      {/* Code de retrait à vérifier avec le client */}
      {(isPending || isAccepted) && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-dashed border-[#B9E2C0] bg-[#FFFAF0] px-4 py-2.5">
          <span className="text-[12px] font-semibold text-[#0B2C25]/70">
            Code de retrait du client
          </span>
          <span className="font-mono text-[15px] font-bold tracking-[0.18em] text-[#0B2C25]">
            {r.pickupCode}
          </span>
        </div>
      )}

      {isPending && (
        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
          <button
            type="button"
            disabled={busy}
            onClick={onAccept}
            className="flex h-[46px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#0B2C25] text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#17664E] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} strokeWidth={2.4} />}
            Accepter la réservation
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onRefuse}
            className="flex h-[46px] cursor-pointer items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-[#C9A8A4] bg-white px-6 text-[14px] font-semibold text-[#9B2C2C] transition hover:border-[#9B2C2C] hover:bg-[#FDECEA] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X size={18} strokeWidth={2.4} />
            Refuser
          </button>
        </div>
      )}

      {isAccepted && (
        <button
          type="button"
          onClick={onConfirmPickup}
          className="mt-4 flex h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#17664E] text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0B2C25]"
        >
          <QrCode size={19} />
          Confirmer le retrait avec le code du client
        </button>
      )}

      {r.status === 'REFUSED' && r.refusalReason && (
        <p className="mt-3 rounded-[12px] bg-[#FDECEA] px-3.5 py-2.5 text-[13px] text-[#9B2C2C]">
          Motif du refus : {r.refusalReason}
        </p>
      )}
    </li>
  );
};

interface MerchantDashboardProps {
  onBack: () => void;
  previewMode?: boolean;
  previewReservations?: Reservation[];
  previewHistory?: Reservation[];
}

export const MerchantDashboard: React.FC<MerchantDashboardProps> = ({
  onBack,
  previewMode = false,
  previewReservations,
  previewHistory,
}) => {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pickupCode, setPickupCode] = useState('');
  const [pickupBusy, setPickupBusy] = useState(false);
  const [pickupMessage, setPickupMessage] = useState<string | null>(null);
  const [pickupHistory, setPickupHistory] = useState<Reservation[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [cameraActive, setCameraActive] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanTimer = useRef<number | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const pickupInputRef = useRef<HTMLInputElement | null>(null);
  const pickupSectionRef = useRef<HTMLElement | null>(null);

  // Onglet de traitement + recherche locale (par offre, client ou code)
  const [activeTab, setActiveTab] = useState<MerchantTab>('pending');
  const [search, setSearch] = useState('');

  const counts = useMemo(
    () => ({
      pending: reservations.filter((r) => r.status === 'PENDING').length,
      accepted: reservations.filter((r) => r.status === 'ACCEPTED').length,
      done: reservations.filter(
        (r) =>
          r.status === 'REFUSED' ||
          r.status === 'CANCELLED' ||
          r.status === 'EXPIRED' ||
          r.status === 'PICKED_UP',
      ).length,
      all: reservations.length,
    }),
    [reservations],
  );

  const visibleReservations = useMemo(() => {
    const byTab = reservations.filter((r) => {
      if (activeTab === 'pending') return r.status === 'PENDING';
      if (activeTab === 'accepted') return r.status === 'ACCEPTED';
      if (activeTab === 'done') {
        return (
          r.status === 'REFUSED' ||
          r.status === 'CANCELLED' ||
          r.status === 'EXPIRED' ||
          r.status === 'PICKED_UP'
        );
      }
      return true;
    });
    const query = search.trim().toLowerCase();
    if (!query) return byTab;
    return byTab.filter((r) =>
      [r.offerTitle, r.customerName, r.customerEmail, r.pickupCode]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query)),
    );
  }, [reservations, activeTab, search]);

  const focusPickupConfirm = () => {
    pickupSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => pickupInputRef.current?.focus(), 350);
  };

  const loadReservations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (previewMode) {
        setReservations(previewReservations ?? []);
      } else {
        setReservations(await ReservationsApi.getShopReservations());
      }
    } catch (e: any) {
      setError(e.message || 'Impossible de charger les réservations');
      setReservations([]);
    } finally {
      setLoading(false);
    }
  }, [previewMode, previewReservations]);

  const loadPickupHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      if (previewMode) {
        setPickupHistory((previewHistory ?? []).filter((r) => r.status === 'PICKED_UP'));
      } else {
        const history = await ReservationsApi.getShopHistory();
        setPickupHistory(history.filter((r) => r.status === 'PICKED_UP'));
      }
    } catch (e: any) {
      setError(e.message || 'Impossible de charger l’historique des retraits');
      setPickupHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [previewMode, previewHistory]);

  useEffect(() => {
    loadReservations();
    loadPickupHistory();
  }, [loadReservations, loadPickupHistory]);

  const stopScan = useCallback(() => {
    if (scanTimer.current !== null) {
      window.clearInterval(scanTimer.current);
      scanTimer.current = null;
    }
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }, []);

  useEffect(() => () => stopScan(), [stopScan]);

  const startScan = async () => {
    setScanError(null);
    const Detector = (window as any).BarcodeDetector;
    if (!Detector) {
      setScanError('Scan caméra indisponible : saisir le code manuellement.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('Caméra indisponible : saisir le code manuellement.');
      return;
    }

    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const video = videoRef.current;
      if (!video) {
        stream.current?.getTracks().forEach((track) => track.stop());
        stream.current = null;
        return;
      }
      video.srcObject = stream.current;
      await video.play();
      const detector = new Detector({ formats: ['qr_code'] });
      setCameraActive(true);
      scanTimer.current = window.setInterval(async () => {
        try {
          const barcodes = await detector.detect(video);
          if (barcodes?.length) {
            const rawValue = barcodes[0].rawValue;
            if (rawValue) {
              setPickupCode(rawValue);
              stopScan();
            }
          }
        } catch {}
      }, 500);
    } catch (e: any) {
      stopScan();
      setScanError(e.message || 'Caméra indisponible : saisir le code manuellement.');
    }
  };

  const handleAccept = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      if (!previewMode) {
        await ReservationsApi.acceptReservation(id);
      }
      setReservations((prev) => prev.map((r) => (r.id === id ? { ...r, status: 'ACCEPTED' } : r)));
    } catch (e: any) {
      setError(e.message || "Échec de l'acceptation");
    } finally {
      setBusyId(null);
    }
  };

  const handleRefuse = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      if (!previewMode) {
        await ReservationsApi.refuseReservation(id);
      }
      setReservations((prev) => prev.map((r) => (r.id === id ? { ...r, status: 'REFUSED' } : r)));
    } catch (e: any) {
      setError(e.message || 'Échec du refus');
    } finally {
      setBusyId(null);
    }
  };

  const handlePickup = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = pickupCode.trim();
    if (!code || pickupBusy) return;
    setPickupBusy(true);
    setError(null);
    setPickupMessage(null);
    try {
      if (!previewMode) {
        await ReservationsApi.pickupByCode(code);
      }
      setPickupMessage('Retrait confirmé · réservation récupérée');
      setPickupCode('');
      await loadReservations();
      await loadPickupHistory();
    } catch (err: any) {
      setError(err.message || 'Échec du retrait');
    } finally {
      setPickupBusy(false);
    }
  };

  const tabs: Array<{ id: MerchantTab; label: string; count: number }> = [
    { id: 'pending', label: 'À confirmer', count: counts.pending },
    { id: 'accepted', label: 'À retirer', count: counts.accepted },
    { id: 'done', label: 'Terminées', count: counts.done },
    { id: 'all', label: 'Toutes', count: counts.all },
  ];

  const stats = [
    {
      label: 'En attente de confirmation',
      value: counts.pending,
      icon: <Clock3 size={26} strokeWidth={1.8} />,
      bg: '#FFF4D6',
      color: '#8A5A00',
    },
    {
      label: 'Prêtes au retrait',
      value: counts.accepted,
      icon: <CalendarCheck2 size={26} strokeWidth={1.8} />,
      bg: '#EEF7EC',
      color: '#17664E',
    },
    {
      label: 'Retraits confirmés',
      value: pickupHistory.length,
      icon: <CheckCircle2 size={26} strokeWidth={1.8} />,
      bg: '#EEF7EC',
      color: '#0B2C25',
    },
  ];

  const emptyMessage =
    activeTab === 'pending'
      ? 'Aucune réservation en attente. Les nouvelles demandes clients apparaîtront ici.'
      : activeTab === 'accepted'
        ? 'Aucune réservation acceptée en attente de retrait.'
        : activeTab === 'done'
          ? 'Aucune réservation terminée pour le moment.'
          : 'Aucune réservation pour votre boutique pour le moment.';

  return (
    <div className="font-poppins text-[#0B2C25]">
      {/* ── En-tête de page ─────────────────────────────────────────────── */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-[640px]">
          <h2 className="text-[26px] font-semibold leading-tight sm:text-[32px]">
            Réservations de ma boutique
          </h2>
          <p className="mt-2 text-[14px] leading-relaxed text-[#0B2C25]/70">
            Traitez les demandes dans l'ordre : confirmez d'abord les réservations
            en attente, puis validez chaque retrait avec le code ou le QR du client.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            loadReservations();
            loadPickupHistory();
          }}
          className="flex h-[44px] cursor-pointer items-center gap-2 rounded-[14px] border-[1.5px] border-[#78847F] bg-white px-4 text-[13px] font-semibold text-[#0B2C25] shadow-xs transition hover:border-[#17664E] hover:text-[#17664E]"
          aria-label="Actualiser les réservations"
          title="Actualiser"
        >
          <RefreshCw size={17} />
          Actualiser
        </button>
      </div>

      {/* ── Compteurs de traitement ─────────────────────────────────────── */}
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="flex items-center gap-4 rounded-[20px] border border-[#DBF0DD] bg-white px-5 py-4 shadow-[0px_4px_10px_rgba(11,44,37,0.05)]"
          >
            <div
              className="flex size-[52px] shrink-0 items-center justify-center rounded-[16px]"
              style={{ backgroundColor: stat.bg, color: stat.color }}
            >
              {stat.icon}
            </div>
            <div className="min-w-0">
              <p className="text-[24px] font-semibold leading-none">{stat.value}</p>
              <p className="mt-1.5 text-[12px] leading-snug text-[#0B2C25]/65">{stat.label}</p>
            </div>
          </div>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="mb-6 flex flex-wrap items-center gap-3 rounded-[16px] border border-[#F5C6C0] bg-[#FDECEA] px-4 py-3 text-[14px] text-[#9B2C2C]"
        >
          <AlertTriangle size={19} className="shrink-0" />
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={() => {
              loadReservations();
              loadPickupHistory();
            }}
            className="cursor-pointer rounded-[10px] border border-[#9B2C2C]/40 bg-white px-3 py-1.5 text-[12px] font-semibold text-[#9B2C2C] transition hover:bg-white/80"
          >
            Réessayer
          </button>
        </div>
      )}

      {/* ── Confirmation de retrait (code / QR) ─────────────────────────── */}
      <section
        ref={pickupSectionRef}
        className="mb-8 scroll-mt-6 rounded-[24px] border border-[#DBF0DD] bg-white p-5 shadow-[0px_4px_14px_rgba(11,44,37,0.06)] sm:p-6"
      >
        <div className="mb-4 flex items-start gap-3.5">
          <div className="flex size-[48px] shrink-0 items-center justify-center rounded-full border border-[#235347] bg-[#EEF7EC] text-[#17664E]">
            <QrCode size={23} />
          </div>
          <div className="min-w-0">
            <h3 className="text-[18px] font-semibold leading-snug">Confirmer le retrait</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-[#0B2C25]/65">
              Quand le client se présente, scannez son QR ou saisissez son code de
              retrait, puis confirmez la remise.
            </p>
          </div>
        </div>

        <form onSubmit={handlePickup} className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              ref={pickupInputRef}
              value={pickupCode}
              onChange={(e) => setPickupCode(e.target.value)}
              placeholder="Code de retrait ou contenu du QR"
              autoCapitalize="off"
              autoComplete="off"
              aria-label="Code de retrait"
              className="h-[50px] min-w-0 flex-1 rounded-[14px] border-[1.5px] border-[#78847F] bg-[#FFFAF0] px-4 text-[15px] font-medium tracking-wide text-[#0B2C25] outline-none transition placeholder:text-[#0B2C25]/45 focus:border-[#17664E] focus:bg-white"
            />
            <button
              type="button"
              onClick={cameraActive ? stopScan : startScan}
              className={`flex h-[50px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[14px] border-[1.5px] px-5 text-[14px] font-semibold transition ${
                cameraActive
                  ? 'border-[#9B2C2C] bg-[#FDECEA] text-[#9B2C2C]'
                  : 'border-[#78847F] bg-white text-[#0B2C25] hover:border-[#17664E] hover:text-[#17664E]'
              }`}
            >
              {cameraActive ? <X size={18} /> : <ScanLine size={19} />}
              {cameraActive ? 'Arrêter le scan' : 'Scanner le QR'}
            </button>
          </div>

          {scanError && (
            <p
              role="alert"
              className="flex items-center gap-2 rounded-[12px] border border-[#F1D48A] bg-[#FFF4D6] px-3.5 py-2.5 text-[13px] font-medium text-[#8A5A00]"
            >
              <AlertTriangle size={16} className="shrink-0" />
              {scanError}
            </p>
          )}

          {cameraActive && (
            <div className="overflow-hidden rounded-[16px] border border-[#DBF0DD] bg-black">
              <video ref={videoRef} className="aspect-video w-full object-cover" muted playsInline />
            </div>
          )}

          <p className="flex items-center gap-2 text-[13px] font-medium text-[#0B2C25]/70">
            <Banknote size={17} className="shrink-0 text-[#17664E]" />
            Paiement sur place : vérifiez le règlement avec le client, puis confirmez la remise.
          </p>

          <button
            type="submit"
            disabled={pickupBusy || !pickupCode.trim()}
            className="flex h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-[16px] bg-[#0B2C25] text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#17664E] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:px-8"
          >
            {pickupBusy ? <Loader2 size={19} className="animate-spin" /> : <Wallet size={19} />}
            {pickupBusy ? 'Confirmation en cours…' : 'Confirmer le paiement et la remise'}
          </button>

          {pickupMessage && (
            <p
              role="status"
              className="flex items-center gap-2 rounded-[12px] border border-[#B9E2C0] bg-[#EEF7EC] px-3.5 py-2.5 text-[13px] font-semibold text-[#17664E]"
            >
              <CheckCircle2 size={17} className="shrink-0" />
              {pickupMessage}
            </p>
          )}
        </form>
      </section>

      {/* ── Liste à traiter : onglets par statut + recherche ───────────── */}
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label="Filtrer les réservations par statut"
          className="flex flex-wrap gap-2"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`flex h-[40px] cursor-pointer items-center gap-2 rounded-full px-4 text-[13px] font-semibold transition ${
                  isActive
                    ? 'bg-[#0B2C25] text-white shadow-sm'
                    : 'border-[1.5px] border-[#DBF0DD] bg-white text-[#0B2C25] hover:border-[#17664E] hover:text-[#17664E]'
                }`}
              >
                {tab.label}
                <span
                  className={`flex min-w-[22px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none ${
                    isActive ? 'bg-white/20 text-white' : 'bg-[#EEF7EC] text-[#17664E]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <label className="relative block w-full max-w-[320px]">
          <Search
            size={18}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#0B2C25]/45"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher un client, une offre, un code…"
            aria-label="Rechercher une réservation"
            className="h-[44px] w-full rounded-[14px] border-[1.5px] border-[#78847F] bg-white pl-11 pr-4 text-[14px] text-[#0B2C25] outline-none transition placeholder:text-[#0B2C25]/45 focus:border-[#17664E]"
          />
        </label>
      </div>

      {loading ? (
        <div className="space-y-4" aria-label="Chargement des réservations">
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className="flex animate-pulse gap-4 rounded-[20px] border border-[#DBF0DD] bg-white p-5"
            >
              <div className="size-[72px] shrink-0 rounded-[16px] bg-[#EBEEE1]" />
              <div className="flex-1 space-y-3 py-1">
                <div className="h-4 w-1/2 rounded-full bg-[#EBEEE1]" />
                <div className="h-3 w-2/3 rounded-full bg-[#EBEEE1]" />
                <div className="h-3 w-1/3 rounded-full bg-[#EBEEE1]" />
              </div>
            </div>
          ))}
        </div>
      ) : visibleReservations.length === 0 ? (
        <div className="flex flex-col items-center rounded-[24px] border border-dashed border-[#B9E2C0] bg-white/70 px-6 py-12 text-center">
          <div className="mb-4 flex size-[64px] items-center justify-center rounded-full bg-[#EEF7EC] text-[#17664E]">
            {search.trim() ? <Search size={28} /> : <Inbox size={28} />}
          </div>
          <p className="text-[16px] font-semibold">
            {search.trim() ? 'Aucun résultat pour cette recherche' : 'Rien à traiter ici'}
          </p>
          <p className="mt-1.5 max-w-[420px] text-[13px] leading-relaxed text-[#0B2C25]/65">
            {search.trim()
              ? 'Essayez un autre nom de client, un nom d\'offre ou le code de retrait.'
              : emptyMessage}
          </p>
          {search.trim() && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="mt-4 h-[40px] cursor-pointer rounded-[12px] border-[1.5px] border-[#78847F] bg-white px-4 text-[13px] font-semibold transition hover:border-[#17664E] hover:text-[#17664E]"
            >
              Effacer la recherche
            </button>
          )}
        </div>
      ) : (
        <ul className="space-y-4">
          {visibleReservations.map((r) => (
            <MerchantReservationCard
              key={r.id}
              reservation={r}
              busy={busyId === r.id}
              onAccept={() => handleAccept(r.id)}
              onRefuse={() => handleRefuse(r.id)}
              onConfirmPickup={focusPickupConfirm}
            />
          ))}
        </ul>
      )}

      {/* ── Historique des retraits confirmés ──────────────────────────── */}
      <section className="mt-8 rounded-[24px] border border-[#DBF0DD] bg-white p-5 shadow-[0px_4px_14px_rgba(11,44,37,0.05)] sm:p-6">
        <div className="mb-4 flex items-center gap-3.5">
          <div className="flex size-[48px] shrink-0 items-center justify-center rounded-full border border-[#235347] bg-[#EEF7EC] text-[#17664E]">
            <History size={22} />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-[18px] font-semibold leading-snug">Historique des retraits</h3>
            <p className="mt-0.5 text-[13px] text-[#0B2C25]/65">
              Réservations déjà remises à leurs clients
            </p>
          </div>
          <span className="flex min-w-[28px] items-center justify-center rounded-full bg-[#EEF7EC] px-2 py-1 text-[12px] font-bold text-[#17664E]">
            {pickupHistory.length}
          </span>
        </div>

        {historyLoading ? (
          <div className="space-y-3" aria-label="Chargement de l'historique">
            {[0, 1].map((index) => (
              <div key={index} className="flex animate-pulse items-center gap-3.5 py-2">
                <div className="size-[40px] shrink-0 rounded-full bg-[#EBEEE1]" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-1/3 rounded-full bg-[#EBEEE1]" />
                  <div className="h-3 w-1/2 rounded-full bg-[#EBEEE1]" />
                </div>
              </div>
            ))}
          </div>
        ) : pickupHistory.length === 0 ? (
          <div className="flex flex-col items-center rounded-[16px] bg-[#FFFAF0] px-5 py-8 text-center">
            <div className="mb-3 flex size-[52px] items-center justify-center rounded-full bg-[#EEF7EC] text-[#17664E]">
              <Package size={24} />
            </div>
            <p className="text-[14px] font-semibold">Aucun retrait confirmé pour le moment</p>
            <p className="mt-1 max-w-[380px] text-[13px] leading-relaxed text-[#0B2C25]/65">
              Dès que vous confirmerez la remise d'une réservation, elle apparaîtra ici.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[#EEF3E4]">
            {pickupHistory.map((r) => (
              <li key={r.id} className="flex items-center gap-3.5 py-3.5">
                <div className="flex size-[40px] shrink-0 items-center justify-center rounded-full bg-[#DBF0DD] text-[#17664E]">
                  <Check size={19} strokeWidth={2.4} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold">
                    {r.offerTitle || `Réservation #${r.id.slice(0, 6)}`}
                  </p>
                  <p className="mt-0.5 truncate text-[12px] text-[#0B2C25]/65">
                    {r.customerName || r.customerEmail} · qté {r.quantity} · code {r.pickupCode}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[14px] font-semibold text-[#17664E]">{formatPrice(r.totalPrice)}</p>
                  <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-[#0B2C25]/60">
                    <Clock3 size={12} />
                    {formatDateTime(r.pickedUpAt)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <BackButton label="Retour" onClick={onBack} className="mt-4" />
    </div>
  );
};
