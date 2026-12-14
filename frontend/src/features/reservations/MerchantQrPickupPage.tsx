import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackButton } from '../../components/ui';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  History,
  Loader2,
  Package,
  QrCode,
  RefreshCw,
  ScanLine,
  Wallet,
  X,
} from '../../components/ui/DsIcons';
import { ReservationsApi } from './services/reservationsApi';
import type { Reservation } from './types';

/**
 * Merchant QR pickup page — Figma "QR Code & Codes de retrait" (42:1922).
 *
 * - Scan QR with html5-qrcode (all browsers, plan §3) — BarcodeDetector is
 *   tried first when available for speed — or type the pickup code, then confirm.
 * - Active pickup codes table (ACCEPTED reservations) from the real MS3 API.
 * - Recent pickups table (PICKED_UP history).
 *
 * Backend: GET /api/reservations/shop, GET /api/reservations/shop/history,
 * POST /api/reservations/pickup { code }.
 */
const QR_READER_ID = 'ms3-qr-reader';

export const MerchantQrPickupPage: React.FC = () => {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [history, setHistory] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pickupCode, setPickupCode] = useState('');
  const [pickupBusy, setPickupBusy] = useState(false);
  const [pickupMessage, setPickupMessage] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  // Quelle voie de scan est active : BarcodeDetector natif ou html5-qrcode.
  const [scanMode, setScanMode] = useState<'none' | 'native' | 'html5'>('none');
  const [scanError, setScanError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const scanTimer = useRef<number | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const html5Scanner = useRef<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [shop, hist] = await Promise.all([
        ReservationsApi.getShopReservations(),
        ReservationsApi.getShopHistory(),
      ]);
      setReservations(shop);
      setHistory(hist.filter((r) => r.status === 'PICKED_UP'));
    } catch (e: any) {
      setError(e?.message || 'Impossible de charger les codes de retrait');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
      // html5-qrcode stop() is async; fire-and-forget with catch for cleanup.
      void scanner.stop().catch(() => undefined).finally(() => {
        try { scanner.clear(); } catch { /* already cleared */ }
      });
    }
    setCameraActive(false);
    setScanMode('none');
  }, []);

  useEffect(() => () => stopScan(), [stopScan]);

  const startScan = async () => {
    setScanError(null);

    // Un navigateur n'autorise la caméra qu'en HTTPS ou sur localhost.
    // Sur le lien Wi-Fi (http://192.168.x.x) le téléphone la bloque : on dit
    // clairement pourquoi au lieu d'un message générique "indisponible".
    const isSecureContext =
      typeof window !== 'undefined' &&
      (window.isSecureContext ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1');
    if (!isSecureContext) {
      setScanError(
        'La caméra du téléphone exige une adresse sécurisée (HTTPS). En attendant, saisissez le code de retrait ci-dessous.'
      );
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('Cet appareil ne donne pas accès à la caméra : saisissez le code manuellement.');
      return;
    }

    // Fast path: native BarcodeDetector when the browser provides it.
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
        setScanMode('native');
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
          } catch {
            /* keep scanning */
          }
        }, 500);
        return;
      } catch (e: any) {
        // Fall through to html5-qrcode below.
        stopScan();
        const denied =
          e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
        if (denied) {
          setScanError(
            'Accès caméra refusé. Autorisez la caméra pour ce site (icône cadenas du navigateur), puis réessayez — ou saisissez le code.'
          );
          return;
        }
      }
    }

    // Compatible path (all browsers): html5-qrcode renders its own <video>.
    try {
      // Dépendance optionnelle sur cette branche : html5-qrcode n'est pas encore
      // au package.json partagé — chargement paresseux, saisie manuelle en repli.
      const specifier = 'html5-qrcode';
      const html5Module = await import(/* @vite-ignore */ specifier).catch(() => null);
      if (!html5Module?.Html5Qrcode) {
        setScanError('Scan QR indisponible sur ce navigateur : saisissez le code manuellement.');
        return;
      }
      // Le conteneur existe en permanence dans le DOM (masqué tant que le scan
      // est inactif), sinon la librairie ne peut pas y injecter sa vidéo.
      setScanMode('html5');
      setCameraActive(true);
      await new Promise((resolve) => window.setTimeout(resolve, 60));
      const scanner = new html5Module.Html5Qrcode(QR_READER_ID);
      html5Scanner.current = scanner;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (decodedText: string) => {
          if (decodedText) {
            setPickupCode(decodedText.trim());
            stopScan();
          }
        },
        () => {
          /* scanning errors are frequent; ignore */
        }
      );
    } catch (e: any) {
      stopScan();
      const denied =
        e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
      setScanError(
        denied
          ? 'Accès caméra refusé. Autorisez la caméra pour ce site (icône cadenas), puis réessayez — ou saisissez le code.'
          : e?.message
            ? `Caméra indisponible (${e.message}) : saisissez le code manuellement.`
            : 'Caméra indisponible : saisissez le code manuellement.'
      );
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
      await ReservationsApi.pickupByCode(code);
      setPickupMessage('Retrait confirmé · réservation récupérée');
      setPickupCode('');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Échec du retrait');
    } finally {
      setPickupBusy(false);
    }
  };

  const activeCodes = reservations.filter((r) => r.status === 'ACCEPTED');

  const fmtDate = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-';
  const fmtTime = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '-';

  const cardClass =
    'rounded-[24px] border border-[#DBF0DD] bg-white p-5 shadow-[0_2px_16px_rgba(11,44,37,0.04)] sm:p-6';
  const stepBadge =
    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#17664E] text-[13px] font-bold text-white';

  const fillCodeFromList = (code?: string | null) => {
    if (!code) return;
    setPickupCode(code);
    setPickupMessage(null);
    setError(null);
    codeInputRef.current?.focus();
    codeInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div className="mx-auto w-full max-w-[1120px] font-poppins text-[#0B2C25]">
      <BackButton label="Retour aux réservations" to="/merchant/reservations" className="mb-4" />

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px]">QR Code &amp; codes de retrait</h1>
          <p className="mt-1 max-w-[560px] text-sm leading-relaxed text-[#536159]">
            Scannez le QR code du client ou saisissez son code de retrait pour confirmer la
            récupération de sa commande.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-[42px] shrink-0 items-center gap-2 rounded-[12px] border border-[#DBF0DD] bg-white px-4 text-[13px] font-semibold text-[#17664E] transition hover:border-[#17664E]/40 hover:bg-[#EEF7EC] disabled:opacity-50"
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : undefined} />
          Actualiser
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-[14px] border border-[#A3362B]/30 bg-[#FBE4E1] px-4 py-3 text-sm font-medium text-[#A3362B]"
        >
          <AlertCircle size={17} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {loading && (
        <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#DBF0DD] bg-white px-4 py-2 text-sm font-medium text-[#536159]">
          <Loader2 size={16} className="text-[#17664E]" />
          Chargement des codes de retrait…
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        {/* Scan + manual entry */}
        <section className={cardClass}>
          <div className="mb-4 flex items-start gap-3">
            <span className={stepBadge}>1</span>
            <div className="min-w-0">
              <h2 className="text-[16px] font-semibold leading-snug">Scanner un QR Code</h2>
              <p className="mt-0.5 text-[13px] leading-relaxed text-[#78847F]">
                Cadrez le billet du client : le code se remplit automatiquement dans la saisie ci-dessous.
              </p>
            </div>
          </div>

          <div className="relative overflow-hidden rounded-[18px] border-2 border-dashed border-[#B9D8BE] bg-[#F3F8EE]">
            {/* Coins du viseur (style DS) */}
            <span aria-hidden="true" className="pointer-events-none absolute left-3 top-3 z-10 h-6 w-6 rounded-tl-[8px] border-l-[3px] border-t-[3px] border-[#17664E]" />
            <span aria-hidden="true" className="pointer-events-none absolute right-3 top-3 z-10 h-6 w-6 rounded-tr-[8px] border-r-[3px] border-t-[3px] border-[#17664E]" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-3 left-3 z-10 h-6 w-6 rounded-bl-[8px] border-b-[3px] border-l-[3px] border-[#17664E]" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-3 right-3 z-10 h-6 w-6 rounded-br-[8px] border-b-[3px] border-r-[3px] border-[#17664E]" />
            {/* Native BarcodeDetector path */}
            <video
              ref={videoRef}
              className={
                cameraActive && scanMode === 'native'
                  ? 'mx-auto w-full max-w-[420px]'
                  : 'hidden'
              }
              muted
              playsInline
            />
            {/* html5-qrcode path (all browsers) — renders its own <video> here.
                Le conteneur reste monté en permanence : la librairie a besoin
                de l'élément au moment exact où elle démarre. */}
            <div
              id={QR_READER_ID}
              className={
                cameraActive && scanMode === 'html5'
                  ? 'mx-auto w-full max-w-[420px] [&_video]:w-full [&_video]:rounded-[12px]'
                  : 'hidden'
              }
            />
            {!cameraActive && (
              <div className="flex flex-col items-center px-6 py-12 text-center">
                <QrCode size={46} className="text-[#17664E]/60" />
                <p className="mt-3 text-sm font-semibold text-[#0B2C25]">Placez le QR code devant la caméra</p>
                <p className="mt-1 max-w-[300px] text-[12px] leading-relaxed text-[#78847F]">
                  Le code du billet sera détecté automatiquement dès qu’il entrera dans le viseur.
                </p>
              </div>
            )}
            {cameraActive && (
              <p className="pointer-events-none absolute bottom-4 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#0B2C25]/80 px-4 py-1.5 text-[12px] font-medium text-white backdrop-blur-xs">
                Cadrez le QR code du client
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={cameraActive ? stopScan : startScan}
            className={
              cameraActive
                ? 'mt-4 inline-flex h-[48px] w-full items-center justify-center gap-2 rounded-[14px] border-2 border-[#A3362B] bg-white px-4 text-sm font-semibold text-[#A3362B] transition hover:bg-[#FBE4E1]'
                : 'mt-4 inline-flex h-[48px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#0B2C25] px-4 text-sm font-semibold text-[#FFFAF0] shadow-sm transition hover:bg-[#17664E]'
            }
          >
            {cameraActive ? <X size={17} /> : <ScanLine size={18} />}
            {cameraActive ? 'Arrêter le scan' : 'Scanner le QR'}
          </button>
          {scanError && (
            <p role="alert" className="mt-3 flex items-start gap-2 rounded-[12px] border border-[#A3362B]/25 bg-[#FBE4E1] px-3.5 py-2.5 text-[13px] font-medium text-[#A3362B]">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <span>{scanError}</span>
            </p>
          )}

          <div className="mb-3 mt-7 flex items-start gap-3">
            <span className={stepBadge}>2</span>
            <div className="min-w-0">
              <h3 className="text-[16px] font-semibold leading-snug">Saisie manuelle du code</h3>
              <p className="mt-0.5 text-[13px] leading-relaxed text-[#78847F]">
                Si le scan est impossible, tapez le code imprimé sur le billet du client.
              </p>
            </div>
          </div>
          <form onSubmit={handlePickup} className="flex flex-col gap-2 sm:flex-row">
            <input
              ref={codeInputRef}
              value={pickupCode}
              onChange={(e) => setPickupCode(e.target.value)}
              placeholder="FRS-XXXXXX"
              aria-label="Code de retrait"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              className="h-[48px] flex-1 rounded-[14px] border border-[#78847F] bg-white px-4 text-center font-mono text-[15px] font-semibold uppercase tracking-[0.18em] text-[#0B2C25] placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-[#9AA79F] focus:border-[#17664E] focus:outline-none focus:ring-2 focus:ring-[#17664E]/20"
            />
            <button
              type="submit"
              disabled={pickupBusy || !pickupCode.trim()}
              className="inline-flex h-[48px] shrink-0 items-center justify-center gap-2 rounded-[14px] bg-[#17664E] px-6 text-sm font-semibold text-white shadow-sm transition hover:bg-[#0B2C25] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
            >
              {pickupBusy ? <Loader2 size={16} /> : <Check size={17} />}
              {pickupBusy ? 'Validation…' : 'Valider le retrait'}
            </button>
          </form>
          <p className="mt-3 flex items-center gap-1.5 text-[12px] text-[#78847F]">
            <Wallet size={14} className="shrink-0 text-[#17664E]" />
            Paiement sur place : vérifiez le règlement avec le client, puis confirmez la remise.
          </p>
          {pickupMessage && (
            <p role="status" className="mt-3 flex items-center gap-2 rounded-[12px] border border-[#17664E]/25 bg-[#EEF7EC] px-3.5 py-2.5 text-[13px] font-semibold text-[#17664E]">
              <CheckCircle2 size={16} className="shrink-0" />
              {pickupMessage}
            </p>
          )}
        </section>

        {/* Active codes */}
        <section className={cardClass}>
          <div className="mb-1 flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#EEF7EC] text-[#17664E]">
              <QrCode size={20} />
            </div>
            <h2 className="text-[16px] font-semibold leading-snug">Codes de retrait actifs</h2>
            <span className="inline-flex min-w-[26px] items-center justify-center rounded-full bg-[#0B2C25] px-2 py-0.5 text-[12px] font-bold text-[#FFFAF0]">
              {activeCodes.length}
            </span>
          </div>
          <p className="mb-4 text-[13px] leading-relaxed text-[#78847F]">
            Réservations prêtes au retrait chez vous. Touchez un code pour le recopier dans la saisie manuelle.
          </p>

          {activeCodes.length === 0 ? (
            <div className="flex flex-col items-center rounded-[16px] border border-dashed border-[#DBF0DD] bg-[#F7FAF3] px-6 py-10 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#EEF7EC] text-[#17664E]">
                <Package size={26} />
              </span>
              <p className="mt-3 text-sm font-semibold">Aucun code actif pour le moment</p>
              <p className="mt-1 max-w-[300px] text-[12px] leading-relaxed text-[#78847F]">
                Les codes apparaîtront ici dès qu’une réservation sera acceptée et prête au retrait.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#EEF3E6]">
              {activeCodes.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => fillCodeFromList(r.pickupCode)}
                    title="Recopier ce code dans la saisie manuelle"
                    className="group flex w-full items-center gap-3 rounded-[12px] px-2 py-3 text-left transition hover:bg-[#F7FAF3] focus:outline-none focus:ring-2 focus:ring-[#17664E]/30"
                  >
                    <span className="shrink-0 rounded-[10px] bg-[#0B2C25] px-2.5 py-1.5 font-mono text-[13px] font-bold tracking-wide text-[#FFFAF0]">
                      {r.pickupCode || '—'}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{r.offerTitle || r.offerId}</span>
                      <span className="mt-0.5 block truncate text-[12px] text-[#78847F]">
                        {[r.customerName || r.customerEmail, r.pickupEnd ? `Retrait avant le ${fmtDate(r.pickupEnd)}` : null]
                          .filter(Boolean)
                          .join(' · ') || 'Réservation acceptée'}
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#17664E]/25 bg-[#EEF7EC] px-2.5 py-1 text-[11px] font-semibold text-[#17664E]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#17664E]" />
                      Valide
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Recent pickups */}
      <section className={`${cardClass} mt-6`}>
        <div className="mb-1 flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#EEF7EC] text-[#17664E]">
            <History size={20} />
          </div>
          <h2 className="text-[16px] font-semibold leading-snug">Retraits confirmés</h2>
          <span className="inline-flex min-w-[26px] items-center justify-center rounded-full bg-[#0B2C25] px-2 py-0.5 text-[12px] font-bold text-[#FFFAF0]">
            {history.length}
          </span>
        </div>
        <p className="mb-4 text-[13px] leading-relaxed text-[#78847F]">
          Historique des remises validées dans votre boutique.
        </p>

        {history.length === 0 ? (
          <div className="flex flex-col items-center rounded-[16px] border border-dashed border-[#DBF0DD] bg-[#F7FAF3] px-6 py-10 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#EEF7EC] text-[#17664E]">
              <CheckCircle2 size={26} />
            </span>
            <p className="mt-3 text-sm font-semibold">Aucun retrait confirmé pour le moment</p>
            <p className="mt-1 max-w-[320px] text-[12px] leading-relaxed text-[#78847F]">
              Les remises validées par scan ou par code apparaîtront ici, avec l’heure du retrait.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-[#DBF0DD] text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-[#78847F]">
                  <th className="py-2.5 pr-3 font-semibold">Retrait</th>
                  <th className="py-2.5 pr-3 font-semibold">Code</th>
                  <th className="py-2.5 pr-3 font-semibold">Client</th>
                  <th className="py-2.5 pr-3 font-semibold">Produit</th>
                  <th className="py-2.5 font-semibold">Statut</th>
                </tr>
              </thead>
              <tbody>
                {history.map((r) => (
                  <tr key={r.id} className="border-b border-[#EEF3E6] transition hover:bg-[#F7FAF3]">
                    <td className="py-3 pr-3 whitespace-nowrap">
                      <span className="font-semibold">{fmtTime(r.pickedUpAt)}</span>
                      <span className="block text-[11px] text-[#78847F]">{fmtDate(r.pickedUpAt)}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="inline-block rounded-[8px] bg-[#EEF7EC] px-2 py-1 font-mono text-[12px] font-bold text-[#0B2C25]">
                        {r.pickupCode || '—'}
                      </span>
                    </td>
                    <td className="py-3 pr-3">{r.customerName || r.customerEmail || '—'}</td>
                    <td className="py-3 pr-3 font-medium">{r.offerTitle || r.offerId}</td>
                    <td className="py-3">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#17664E]/25 bg-[#EEF7EC] px-2.5 py-1 text-[11px] font-semibold text-[#17664E]">
                        <Check size={12} strokeWidth={2.4} />
                        Validée
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default MerchantQrPickupPage;
