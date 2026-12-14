import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Banknote,
  Check,
  CheckCircle2,
  History,
  Inbox,
  Loader2,
  Package,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  ShoppingBag,
  X,
} from '../../components/ui/DsIcons';
import { ReservationsApi } from './services/reservationsApi';
import type { Reservation, ReservationStatus } from './types';

// ---------------------------------------------------------------------------
// Présentation FORSA (design system partagé : crème #FFFAF0, blanc,
// bordures #DBF0DD, vert profond #0B2C25 / #17664E, Poppins, arrondis 16-24)
// ---------------------------------------------------------------------------

type MerchantTab = 'pending' | 'accepted' | 'done' | 'all';

/** Conteneur du scanner de repli (html5-qrcode) sur le tableau de bord. */
const MS3_DASH_QR_READER_ID = 'ms3-dash-qr-reader';

const STATUS_META: Record<ReservationStatus, { label: string; dot: string; text: string }> = {
  PENDING: { label: 'En attente', dot: 'bg-[#D9A441]', text: 'text-[#9A6B14]' },
  ACCEPTED: { label: 'À retirer', dot: 'bg-[#17664E]', text: 'text-[#17664E]' },
  REFUSED: { label: 'Refusée', dot: 'bg-[#C0574F]', text: 'text-[#9B2C2C]' },
  PICKED_UP: { label: 'Retirée', dot: 'bg-[#17664E]', text: 'text-[#17664E]' },
  CANCELLED: { label: 'Annulée', dot: 'bg-[#A9B3A5]', text: 'text-[#68756E]' },
  EXPIRED: { label: 'Expirée', dot: 'bg-[#A9B3A5]', text: 'text-[#68756E]' },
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
    <li className="-mx-3 flex gap-4 rounded-[18px] px-3 py-5 transition-colors hover:bg-white/60">
      {/* Photo de l'offre (MS2) ou repli discret */}
      <div className="flex size-[64px] shrink-0 items-center justify-center overflow-hidden rounded-[16px] bg-[#EAF3E4]">
        {r.photoUrl && !photoError ? (
          <img
            src={r.photoUrl}
            alt={r.offerTitle || 'Offre réservée'}
            className="size-full object-cover"
            onError={() => setPhotoError(true)}
          />
        ) : (
          <ShoppingBag size={26} className="text-[#17664E]/50" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 truncate text-[15px] font-semibold leading-snug">
            {r.offerTitle || `Réservation #${r.id.slice(0, 6)}`}
          </p>
          <span className={`flex shrink-0 items-center gap-1.5 pt-0.5 text-[12px] font-semibold ${meta.text}`}>
            <span className={`size-[7px] rounded-full ${meta.dot}`} />
            {meta.label}
          </span>
        </div>

        <p className="mt-1 truncate text-[13px] font-medium text-[#536159]">
          {r.customerName || r.customerEmail}
          <span className="font-normal text-[#0B2C25]/40"> · reçu le {formatDateTime(r.createdAt)}</span>
        </p>

        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[#68756E]">
          <span>{formatSlot(r.pickupStart, r.pickupEnd)}</span>
          <span aria-hidden="true" className="text-[#C9C2A8]">·</span>
          <span>
            Qté {r.quantity}
          </span>
          {(isPending || isAccepted) && r.pickupCode && (
            <>
              <span aria-hidden="true" className="text-[#C9C2A8]">·</span>
              <span>
                Code{' '}
                <span className="rounded-[6px] bg-[#EAF3E4] px-1.5 py-0.5 font-mono text-[11px] font-bold tracking-wide text-[#0B2C25]">
                  {r.pickupCode}
                </span>
              </span>
            </>
          )}
        </p>

        {isPending && (
          <div className="mt-3.5 flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={onAccept}
              className="flex h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#0B2C25] px-4 text-[13px] font-semibold text-white transition hover:bg-[#17664E] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} strokeWidth={2.4} />}
              Accepter
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onRefuse}
              className="flex h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold text-[#9B2C2C] transition hover:bg-[#FDECEA] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X size={15} strokeWidth={2.4} />
              Refuser
            </button>
          </div>
        )}

        {isAccepted && (
          <button
            type="button"
            onClick={onConfirmPickup}
            className="mt-3.5 flex h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#17664E] px-4 text-[13px] font-semibold text-white transition hover:bg-[#0B2C25]"
          >
            <QrCode size={15} />
            Confirmer le retrait
          </button>
        )}

        {r.status === 'REFUSED' && r.refusalReason && (
          <p className="mt-3 text-[13px] text-[#9B2C2C]">
            Motif du refus : {r.refusalReason}
          </p>
        )}
      </div>

      <p className="shrink-0 pt-0.5 text-[15px] font-bold">{formatPrice(r.totalPrice)}</p>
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
  /** Instance html5-qrcode du repli : doit être arrêtée proprement, sinon la caméra reste allumée. */
  const html5Scanner = useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null);
  const pickupInputRef = useRef<HTMLInputElement | null>(null);
  const pickupSectionRef = useRef<HTMLElement | null>(null);
  const listSectionRef = useRef<HTMLDivElement | null>(null);
  const historySectionRef = useRef<HTMLElement | null>(null);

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
    const scanner = html5Scanner.current;
    html5Scanner.current = null;
    if (scanner) {
      scanner.stop().catch(() => {}).then(() => {
        try {
          scanner.clear();
        } catch {}
      });
    }
    const reader = document.getElementById(MS3_DASH_QR_READER_ID);
    if (reader) reader.innerHTML = '';
    setCameraActive(false);
  }, []);

  useEffect(() => () => stopScan(), [stopScan]);

  const startScan = async () => {
    setScanError(null);

    // La caméra n'est autorisée qu'en HTTPS ou sur localhost.
    const isSecureContext =
      typeof window !== 'undefined' &&
      (window.isSecureContext ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1');
    if (!isSecureContext) {
      setScanError(
        'La caméra exige une adresse sécurisée (HTTPS). En attendant, saisissez le code de retrait.'
      );
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('Cet appareil ne donne pas accès à la caméra : saisissez le code manuellement.');
      return;
    }

    const Detector = (window as any).BarcodeDetector;
    if (Detector) {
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
        return;
      } catch (e: any) {
        stopScan();
        if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') {
          setScanError('Accès caméra refusé : autorisez la caméra pour ce site, ou saisissez le code.');
          return;
        }
      }
    }

    // Repli universel : getUserMedia + décodage jsQR dans un canvas.
    // Fonctionne sur iOS/Android (Chrome, Safari, Firefox) dès que la page est en HTTPS.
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
      setCameraActive(true);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      scanTimer.current = window.setInterval(() => {
        if (!ctx || video.readyState < 2 || !video.videoWidth) return;
        canvas.width = Math.min(640, video.videoWidth);
        canvas.height = Math.round((video.videoHeight / video.videoWidth) * canvas.width);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const found = jsQR(image.data, image.width, image.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (found?.data) {
          setPickupCode(found.data.trim());
          stopScan();
        }
      }, 350);
    } catch (e: any) {
      stopScan();
      const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
      setScanError(
        denied
          ? 'Accès caméra refusé : autorisez la caméra pour ce site, ou saisissez le code.'
          : e?.message
            ? `Caméra indisponible (${e.message}) : saisissez le code manuellement.`
            : 'Caméra indisponible : saisissez le code manuellement.'
      );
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
      setActiveTab('accepted');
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
    { label: 'En attente', value: counts.pending, dot: '#D9A441', tab: 'pending' as MerchantTab, history: false },
    { label: 'Prêtes au retrait', value: counts.accepted, dot: '#17664E', tab: 'accepted' as MerchantTab, history: false },
    { label: 'Retraits confirmés', value: pickupHistory.length, dot: '#0B2C25', tab: null as MerchantTab | null, history: true },
  ];

  // Compteurs cliquables : chaque chiffre mène à la liste correspondante.
  const goToStat = (tab: MerchantTab | null, history: boolean) => {
    if (history) {
      historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (tab) {
      setActiveTab(tab);
      listSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const emptyMessage =
    activeTab === 'pending'
      ? 'Aucune réservation en attente. Les nouvelles demandes clients apparaîtront ici.'
      : activeTab === 'accepted'
        ? 'Aucune réservation acceptée en attente de retrait.'
        : activeTab === 'done'
          ? 'Aucune réservation terminée pour le moment.'
          : 'Aucune réservation pour votre boutique pour le moment.';

  return (
    <div className="mx-auto w-full max-w-[1120px] font-poppins text-[#0B2C25]">
      {/* ── En-tête de page ─────────────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-[20px] font-bold leading-tight tracking-tight sm:text-[30px]">
            Réservations de ma boutique
          </h1>
          <p className="mt-1 max-w-[520px] text-[12px] leading-relaxed text-[#68756E] sm:mt-1.5 sm:text-[14px]">
            Confirmez les demandes en attente, puis validez chaque retrait avec le code ou le QR du client.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            loadReservations();
            loadPickupHistory();
          }}
          className="flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[12px] font-semibold text-[#17664E] transition hover:bg-[#EAF3E4] sm:gap-2 sm:px-3.5 sm:text-[13px]"
          aria-label="Actualiser les réservations"
          title="Actualiser"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} />
          <span className="max-[380px]:hidden">Actualiser</span>
        </button>
      </div>

      {/* ── Compteurs : rangée plate, séparée par des filets ────────────── */}
      <div className="mt-4 flex divide-x divide-[#E7E0CC]">
        {stats.map((stat) => (
          <button
            key={stat.label}
            type="button"
            onClick={() => goToStat(stat.tab, stat.history)}
            title={stat.history ? 'Voir l’historique des retraits' : `Voir les réservations « ${stat.label} »`}
            className="group flex-1 cursor-pointer px-2.5 text-left first:pl-0 sm:px-6"
          >
            <p className="flex items-center gap-2 text-[20px] font-bold leading-none transition-colors group-hover:text-[#17664E] sm:text-[26px]">
              {stat.value}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-[10px] font-medium leading-tight text-[#68756E] transition-colors group-hover:text-[#0B2C25] sm:mt-1.5 sm:text-[12px]">
              <span className="size-[7px] shrink-0 rounded-full" style={{ backgroundColor: stat.dot }} />
              {stat.label}
            </p>
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center gap-3 rounded-[16px] border border-[#F5C6C0] bg-[#FDECEA] px-4 py-3 text-[14px] text-[#9B2C2C]"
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

      {/* ── Espace de travail : liste (gauche) + retrait (panneau latéral collant sur grand écran) ── */}
      <div className="mt-5 flex flex-col gap-5 sm:mt-8 sm:gap-8 xl:flex-row xl:items-start xl:gap-10">
      <aside className="order-1 shrink-0 xl:order-2 xl:sticky xl:top-6 xl:w-[350px]">
      {/* ── Confirmation de retrait (code / QR) ─────────────────────────── */}
      <section
        ref={pickupSectionRef}
        className="w-full scroll-mt-24 rounded-[20px] bg-[#0B2C25] p-4 text-[#FFFAF0] shadow-[0_12px_32px_rgba(11,44,37,0.18)] sm:rounded-[22px] sm:p-6 xl:scroll-mt-6"
      >
        <div className="mb-4 flex items-start gap-3.5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-white/10 text-[#FFFAF0]">
            <QrCode size={19} />
          </span>
          <div className="min-w-0">
            <h3 className="text-[16px] font-semibold leading-snug">Confirmer le retrait</h3>
            <p className="mt-0.5 text-[13px] leading-relaxed text-white/55">
              Quand le client se présente, scannez son QR ou saisissez son code de retrait.
            </p>
          </div>
        </div>

        <form onSubmit={handlePickup} className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-2">
            <input
              ref={pickupInputRef}
              value={pickupCode}
              onChange={(e) => setPickupCode(e.target.value)}
              placeholder="Code de retrait"
              autoCapitalize="off"
              autoComplete="off"
              aria-label="Code de retrait"
              className="h-11 w-full rounded-[12px] border border-white/10 bg-white px-3.5 font-mono text-[13px] font-semibold uppercase tracking-wide text-[#0B2C25] outline-none transition placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-[#0B2C25]/35 focus:ring-2 focus:ring-[#8FD0A8]/60 sm:h-[46px] sm:px-4 sm:text-[14px]"
            />
            <div className="flex gap-2">
            <button
              type="button"
              onClick={cameraActive ? stopScan : startScan}
              className={`flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[12px] border px-2.5 text-[11.5px] font-semibold transition sm:h-[46px] sm:gap-2 sm:px-3 sm:text-[13px] ${
                cameraActive
                  ? 'border-[#F0A49E] bg-[#FDECEA] text-[#9B2C2C]'
                  : 'border-white/25 bg-transparent text-[#FFFAF0] hover:bg-white/10'
              }`}
            >
              {cameraActive ? <X size={16} className="shrink-0" /> : <ScanLine size={17} className="shrink-0" />}
              <span className="truncate">{cameraActive ? 'Arrêter' : 'Scanner'}<span className="hidden sm:inline"> le QR</span></span>
            </button>
            <button
              type="submit"
              disabled={pickupBusy || !pickupCode.trim()}
              className="flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[12px] bg-[#FFFAF0] px-2.5 text-[11.5px] font-bold text-[#0B2C25] transition hover:bg-white disabled:cursor-not-allowed disabled:bg-white/15 disabled:text-white/40 sm:h-[46px] sm:gap-2 sm:px-3 sm:text-[13px]"
            >
              {pickupBusy ? <Loader2 size={16} className="shrink-0 animate-spin" /> : <Check size={16} strokeWidth={2.4} className="shrink-0" />}
              <span className="truncate">{pickupBusy ? 'En cours…' : 'Confirmer'}</span>
            </button>
            </div>
          </div>

          {scanError && (
            <p
              role="alert"
              className="flex items-center gap-2 rounded-[12px] border border-white/15 bg-white/10 px-3.5 py-2.5 text-[13px] font-medium text-[#FFD9A8]"
            >
              <AlertTriangle size={16} className="shrink-0" />
              {scanError}
            </p>
          )}

          {/* La vidéo reste montée en permanence (masquée hors scan) : le flux
              caméra doit pouvoir s'y attacher dès le clic sur « Scanner ». */}
          <div className={cameraActive ? 'overflow-hidden rounded-[16px] bg-black ring-1 ring-white/15' : 'hidden'}>
            <video ref={videoRef} className="aspect-video w-full object-cover" muted playsInline />
            {/* Ancien conteneur html5-qrcode conservé pour compatibilité */}
            <div
              id={MS3_DASH_QR_READER_ID}
              className="[&_video]:aspect-video [&_video]:w-full [&_video]:object-cover"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
            <p className="flex items-start gap-1.5 text-[12px] leading-relaxed text-white/50">
              <Banknote size={14} className="mt-0.5 shrink-0 text-white/70" />
              <span>Paiement sur place : vérifiez le règlement, puis confirmez la remise.</span>
            </p>
            {pickupMessage && (
              <p
                role="status"
                className="flex items-center gap-1.5 text-[12px] font-semibold text-[#A8D5BA]"
              >
                <CheckCircle2 size={15} className="shrink-0" />
                {pickupMessage}
              </p>
            )}
          </div>
        </form>
      </section>

      </aside>

      <div ref={listSectionRef} className="order-2 min-w-0 flex-1 scroll-mt-24 xl:scroll-mt-6">
      {/* ── Liste à traiter : onglets soulignés + recherche ─────────────── */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div
          role="tablist"
          aria-label="Filtrer les réservations par statut"
          className="flex min-w-0 flex-1 gap-4 overflow-x-auto border-b border-[#E7E0CC] [scrollbar-width:none] sm:gap-5 [&::-webkit-scrollbar]:hidden"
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
                className={`-mb-px flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 pb-2.5 text-[14px] transition ${
                  isActive
                    ? 'border-[#17664E] font-semibold text-[#0B2C25]'
                    : 'border-transparent font-medium text-[#78847F] hover:text-[#0B2C25]'
                }`}
              >
                {tab.label}
                <span className={`text-[12px] font-semibold ${isActive ? 'text-[#17664E]' : 'text-[#A9B3A5]'}`}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <label className="relative block w-full shrink-0 lg:w-[208px]">
          <Search
            size={16}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#0B2C25]/40"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Client, offre, code…"
            aria-label="Rechercher une réservation"
            className="h-[38px] w-full rounded-full border border-[#E7E0CC] bg-white/70 pl-10 pr-9 text-[13px] text-[#0B2C25] outline-none transition placeholder:text-[#0B2C25]/35 focus:border-[#17664E] focus:bg-white"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Effacer la recherche"
              title="Effacer la recherche"
              className="absolute right-2.5 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-[#EEF0E4] text-[#68756E] transition hover:bg-[#E2E8D8] hover:text-[#0B2C25]"
            >
              <X size={13} strokeWidth={2.4} />
            </button>
          )}
        </label>
      </div>

      {loading ? (
        <div className="divide-y divide-[#EDE6D2]" aria-label="Chargement des réservations">
          {[0, 1, 2].map((index) => (
            <div key={index} className="flex animate-pulse gap-4 py-5">
              <div className="size-[64px] shrink-0 rounded-[16px] bg-[#EDE6D2]" />
              <div className="flex-1 space-y-2.5 py-1">
                <div className="h-3.5 w-1/3 rounded-full bg-[#EDE6D2]" />
                <div className="h-3 w-1/2 rounded-full bg-[#EDE6D2]" />
                <div className="h-3 w-1/4 rounded-full bg-[#EDE6D2]" />
              </div>
            </div>
          ))}
        </div>
      ) : visibleReservations.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-14 text-center">
          <div className="mb-4 flex size-[56px] items-center justify-center rounded-full bg-[#F1ECDB] text-[#68756E]">
            {search.trim() ? <Search size={24} /> : <Inbox size={24} />}
          </div>
          <p className="text-[15px] font-semibold">
            {search.trim() ? 'Aucun résultat pour cette recherche' : 'Rien à traiter ici'}
          </p>
          <p className="mt-1.5 max-w-[400px] text-[13px] leading-relaxed text-[#68756E]">
            {search.trim()
              ? 'Essayez un autre nom de client, un nom d\'offre ou le code de retrait.'
              : emptyMessage}
          </p>
          {search.trim() && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="mt-4 cursor-pointer text-[13px] font-semibold text-[#17664E] underline-offset-4 transition hover:underline"
            >
              Effacer la recherche
            </button>
          )}
        </div>
      ) : (
        <ul key={activeTab} className="forsa-fade-up divide-y divide-[#EDE6D2]">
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

      </div>
      </div>

      {/* ── Historique des retraits confirmés ──────────────────────────── */}
      <section ref={historySectionRef} className="mt-8 scroll-mt-24 sm:mt-12 xl:scroll-mt-6">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="flex items-center gap-2 text-[16px] font-semibold">
            <History size={17} className="text-[#17664E]" />
            Historique des retraits
          </h3>
          <span className="text-[13px] font-medium text-[#A9B3A5]">{pickupHistory.length}</span>
          <p className="text-[12px] text-[#68756E]">Réservations déjà remises à leurs clients</p>
        </div>

        {historyLoading ? (
          <div className="mt-2 divide-y divide-[#EDE6D2]" aria-label="Chargement de l'historique">
            {[0, 1].map((index) => (
              <div key={index} className="flex animate-pulse items-center gap-3.5 py-4">
                <div className="size-[36px] shrink-0 rounded-full bg-[#EDE6D2]" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-1/3 rounded-full bg-[#EDE6D2]" />
                  <div className="h-3 w-1/2 rounded-full bg-[#EDE6D2]" />
                </div>
              </div>
            ))}
          </div>
        ) : pickupHistory.length === 0 ? (
          <div className="flex flex-col items-center px-5 py-10 text-center">
            <div className="mb-3 flex size-[48px] items-center justify-center rounded-full bg-[#F1ECDB] text-[#68756E]">
              <Package size={22} />
            </div>
            <p className="text-[14px] font-semibold">Aucun retrait confirmé pour le moment</p>
            <p className="mt-1 max-w-[360px] text-[13px] leading-relaxed text-[#68756E]">
              Dès que vous confirmerez la remise d'une réservation, elle apparaîtra ici.
            </p>
          </div>
        ) : (
          <ul className="mt-2 divide-y divide-[#EDE6D2]">
            {pickupHistory.map((r) => (
              <li key={r.id} className="flex items-center gap-3.5 py-4">
                <div className="flex size-[36px] shrink-0 items-center justify-center rounded-full bg-[#EAF3E4] text-[#17664E]">
                  <Check size={17} strokeWidth={2.4} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold">
                    {r.offerTitle || `Réservation #${r.id.slice(0, 6)}`}
                  </p>
                  <p className="mt-0.5 truncate text-[12px] text-[#68756E]">
                    {r.customerName || r.customerEmail} · qté {r.quantity} · code {r.pickupCode}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[14px] font-bold">{formatPrice(r.totalPrice)}</p>
                  <p className="mt-0.5 text-[11px] text-[#68756E]">
                    {formatDateTime(r.pickedUpAt)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

    </div>
  );
};
