import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { BackButton } from '../../components/ui';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  History,
  ImagePlus,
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
 * Deux façons de scanner, pensées pour le téléphone :
 * - caméra en direct (BarcodeDetector natif, sinon décodage jsQR) ;
 * - photo du QR code (capture appareil photo ou galerie), décodée par jsQR.
 *   Indispensable sur le réseau local : un navigateur n'autorise la caméra
 *   qu'en HTTPS. Sur `http://192.168.x.x:5173`, `getUserMedia` est bloqué,
 *   mais `<input type="file" capture>` ouvre l'appareil photo et fonctionne.
 * Le code peut aussi être saisi à la main, puis confirmé.
 *
 * Backend: GET /api/reservations/shop, GET /api/reservations/shop/history,
 * POST /api/reservations/pickup { code }.
 */

/** Caméra en direct possible seulement en contexte sécurisé (HTTPS/localhost). */
function canUseLiveCamera(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const secure =
    window.isSecureContext ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  return secure && Boolean(navigator.mediaDevices?.getUserMedia);
}

/** Largeur/hauteur maximale analysée : au-delà, le décodage coûte pour rien. */
const MAX_DECODE_SIDE = 1600;

/**
 * Décodage natif (Chrome/Android) : `BarcodeDetector` lit les QR des photos
 * bien plus fiablement que jsQR, même photographiés de biais ou sur un écran.
 * Indisponible sur iOS/Firefox : on retombe alors sur jsQR.
 */
async function decodeWithBarcodeDetector(file: File): Promise<string | null> {
  const Detector = (window as any).BarcodeDetector;
  if (!Detector || typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const detected = await new Detector({ formats: ['qr_code'] }).detect(bitmap);
    const value = (detected as any[])?.find((code) => code?.rawValue)?.rawValue;
    return value ? String(value) : null;
  } catch {
    return null;
  } finally {
    bitmap?.close?.();
  }
}

export const MerchantQrPickupPage: React.FC = () => {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [history, setHistory] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pickupCode, setPickupCode] = useState('');
  const [pickupBusy, setPickupBusy] = useState(false);
  const [pickupMessage, setPickupMessage] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  // Quelle voie de scan est active : BarcodeDetector natif ou décodage jsQR.
  const [scanMode, setScanMode] = useState<'none' | 'native' | 'jsqr'>('none');
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanSuccess, setScanSuccess] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [liveCameraAvailable] = useState(canUseLiveCamera);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const scanTimer = useRef<number | null>(null);
  const stream = useRef<MediaStream | null>(null);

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
    setCameraActive(false);
    setScanMode('none');
  }, []);

  useEffect(() => () => stopScan(), [stopScan]);

  const startScan = async () => {
    setScanError(null);
    setScanSuccess(null);

    // Un navigateur n'autorise la caméra qu'en HTTPS ou sur localhost.
    if (!canUseLiveCamera()) {
      setScanError('La caméra en direct exige HTTPS : photographiez le QR code ci-dessous.');
      return;
    }

    // Fast path: native BarcodeDetector when the browser provides it.
    const Detector = (window as any).BarcodeDetector;
    if (Detector) {
      try {
        stream.current = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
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
                applyDetectedCode(rawValue);
                stopScan();
              }
            }
          } catch {
            /* keep scanning */
          }
        }, 500);
        return;
      } catch (e: any) {
        // Fall through to jsQR below.
        stopScan();
        const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
        if (denied) {
          setScanError(
            'Accès caméra refusé. Autorisez la caméra pour ce site (icône cadenas), puis réessayez — ou photographiez le QR code.',
          );
          return;
        }
      }
    }

    // Compatible path (all browsers): getUserMedia + jsQR canvas decoding.
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      const video = videoRef.current;
      if (!video) {
        stream.current?.getTracks().forEach((track) => track.stop());
        stream.current = null;
        return;
      }
      video.srcObject = stream.current;
      await video.play();
      setScanMode('jsqr');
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
          applyDetectedCode(found.data);
          stopScan();
        }
      }, 350);
    } catch (e: any) {
      stopScan();
      const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
      setScanError(
        denied
          ? 'Accès caméra refusé. Autorisez la caméra pour ce site (icône cadenas), puis réessayez — ou photographiez le QR code.'
          : e?.message
            ? `Caméra indisponible (${e.message}) : photographiez le QR code ou saisissez le code.`
            : 'Caméra indisponible : photographiez le QR code ou saisissez le code.',
      );
    }
  };

  /** Code trouvé (caméra ou photo) : on le place dans la saisie et on guide. */
  const applyDetectedCode = (rawCode: string) => {
    const code = String(rawCode || '').trim();
    if (!code) return;
    setPickupCode(code);
    setPickupMessage(null);
    setError(null);
    setScanError(null);
    setScanSuccess('QR code détecté — vérifiez le code puis validez le retrait.');
    requestAnimationFrame(() => {
      codeInputRef.current?.focus();
      codeInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  /**
   * Décode le QR sur une photo (appareil photo du téléphone ou galerie).
   * 1. `BarcodeDetector` natif quand le navigateur le propose (Android).
   * 2. Sinon jsQR sur l'image entière puis sur des recadrages, avec plusieurs
   *    niveaux de contraste : une photo d'écran ou de travers reste lisible.
   */
  const decodePhotoFile = async (file: File | null | undefined) => {
    if (!file) return;
    setScanError(null);
    setScanSuccess(null);

    if (!file.type.startsWith('image/')) {
      setScanError('Ce fichier n’est pas une image. Choisissez une photo du QR code.');
      return;
    }

    setPhotoBusy(true);
    const objectUrl = URL.createObjectURL(file);
    try {
      const nativeCode = await decodeWithBarcodeDetector(file);
      if (nativeCode) {
        applyDetectedCode(nativeCode);
        return;
      }

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('image illisible'));
        element.src = objectUrl;
      });

      const naturalWidth = img.naturalWidth || img.width;
      const naturalHeight = img.naturalHeight || img.height;
      if (!naturalWidth || !naturalHeight) throw new Error('image vide');

      const scale = Math.min(1, MAX_DECODE_SIDE / Math.max(naturalWidth, naturalHeight));
      const width = Math.max(1, Math.round(naturalWidth * scale));
      const height = Math.max(1, Math.round(naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('canvas indisponible');
      ctx.imageSmoothingQuality = 'high';

      // Zones analysées : billet entier, puis cadrages de plus en plus serrés.
      const crops: Array<{ x: number; y: number; w: number; h: number }> = [
        { x: 0, y: 0, w: width, h: height },
        { x: 0.05 * width, y: 0.05 * height, w: 0.9 * width, h: 0.9 * height },
        { x: 0.12 * width, y: 0.12 * height, w: 0.76 * width, h: 0.76 * height },
        { x: 0.2 * width, y: 0.2 * height, w: 0.6 * width, h: 0.6 * height },
        { x: 0.25 * width, y: 0.35 * height, w: 0.5 * width, h: 0.5 * height },
      ];
      // Le grain d'une photo d'écran (moiré) gêne jsQR : on teste aussi des
      // versions grises à contraste renforcé pour retrouver les modules.
      const filters: Array<string | null> = [
        null,
        'grayscale(1) contrast(1.7)',
        'grayscale(1) contrast(2.6)',
      ];

      for (const filter of filters) {
        ctx.filter = filter ?? 'none';
        for (const crop of crops) {
          const w = Math.max(1, Math.round(crop.w));
          const h = Math.max(1, Math.round(crop.h));
          if (w < 80 || h < 80) continue;
          canvas.width = w;
          canvas.height = h;
          ctx.filter = filter ?? 'none';
          ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h);
          const pixels = ctx.getImageData(0, 0, w, h);
          const found = jsQR(pixels.data, w, h, { inversionAttempts: 'attemptBoth' });
          if (found?.data) {
            ctx.filter = 'none';
            applyDetectedCode(found.data);
            return;
          }
        }
      }
      ctx.filter = 'none';

      setScanError(
        'QR code illisible sur cette photo. Rapprochez-vous, évitez les reflets, puis réessayez — ou saisissez le code ci-dessous.',
      );
    } catch (e: any) {
      setScanError(
        e?.message === 'image illisible'
          ? 'Cette photo ne peut pas être lue. Reprenez la photo du QR code, ou saisissez le code ci-dessous.'
          : 'Lecture de la photo impossible : saisissez le code ci-dessous.',
      );
    } finally {
      URL.revokeObjectURL(objectUrl);
      setPhotoBusy(false);
    }
  };

  const onPhotoInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    // Réinitialise pour pouvoir reprendre la même photo après une erreur.
    event.target.value = '';
    void decodePhotoFile(file);
  };

  const handlePickup = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = pickupCode.trim();
    if (!code || pickupBusy) return;
    setPickupBusy(true);
    setError(null);
    setPickupMessage(null);
    setScanSuccess(null);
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
    iso
      ? new Date(iso).toLocaleDateString('fr-FR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
      : '-';
  const fmtTime = (iso?: string | null) =>
    iso
      ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
      : '-';

  const cardClass =
    'min-w-0 rounded-[20px] border border-[#DBF0DD] bg-white p-4 shadow-[0_2px_16px_rgba(11,44,37,0.04)] sm:rounded-[24px] sm:p-6';
  const stepBadge =
    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#17664E] text-[12.5px] font-bold text-white sm:text-[13px]';
  const stepTitle = 'text-[15px] font-semibold leading-snug sm:text-[16px]';
  const stepText = 'mt-0.5 text-[12.5px] leading-relaxed text-[#78847F] sm:text-[13px]';
  const secondaryButton =
    'inline-flex h-10 items-center justify-center gap-1.5 rounded-[12px] border border-[#DBF0DD] bg-white px-3 text-[12.5px] font-semibold text-[#17664E] transition hover:border-[#17664E]/40 hover:bg-[#EEF7EC] disabled:opacity-50';

  const fillCodeFromList = (code?: string | null) => {
    if (!code) return;
    setPickupCode(code);
    setPickupMessage(null);
    setScanSuccess(null);
    setScanError(null);
    setError(null);
    codeInputRef.current?.focus();
    codeInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const primaryScanLabel = cameraActive
    ? 'Arrêter le scan'
    : liveCameraAvailable
      ? 'Scanner le QR'
      : 'Photographier le QR code';
  const primaryScanIcon = cameraActive ? (
    <X size={17} />
  ) : liveCameraAvailable ? (
    <ScanLine size={18} />
  ) : photoBusy ? (
    <Loader2 size={18} className="animate-spin" />
  ) : (
    <Camera size={18} />
  );

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1120px] font-poppins text-[#0B2C25]">
      {/* En-tête : titre + action, empilés sur téléphone */}
      <div className="mb-3 flex flex-col gap-2.5 sm:mb-6 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <BackButton label="Retour aux réservations" to="/merchant/reservations" />
            <h1 className="min-w-0 text-[18px] font-bold leading-tight tracking-tight sm:text-[30px]">
              QR Code &amp; codes de retrait
            </h1>
          </div>
          <p className="mt-1.5 max-w-[560px] text-[12px] leading-relaxed text-[#536159] sm:mt-1 sm:text-sm">
            Scannez le QR code du client ou saisissez son code de retrait pour confirmer la
            récupération de sa commande.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 self-stretch rounded-[10px] border border-[#DBF0DD] bg-white px-3 text-[12px] font-semibold text-[#17664E] transition hover:border-[#17664E]/40 hover:bg-[#EEF7EC] disabled:opacity-50 sm:h-[42px] sm:self-auto sm:gap-2 sm:rounded-[12px] sm:px-4 sm:text-[13px]"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
          Actualiser
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-[14px] border border-[#A3362B]/30 bg-[#FBE4E1] px-4 py-3 text-[13px] font-medium text-[#A3362B] sm:text-sm"
        >
          <AlertCircle size={17} className="mt-0.5 shrink-0" />
          <span className="min-w-0">{error}</span>
        </div>
      )}
      {loading && (
        <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#DBF0DD] bg-white px-4 py-2 text-[13px] font-medium text-[#536159] sm:text-sm">
          <Loader2 size={16} className="text-[#17664E]" />
          Chargement des codes de retrait…
        </p>
      )}

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 sm:gap-6 lg:grid-cols-2">
        {/* Scan + saisie manuelle */}
        <section className={cardClass}>
          <div className="mb-3 flex items-start gap-2.5 sm:mb-4 sm:gap-3">
            <span className={stepBadge}>1</span>
            <div className="min-w-0">
              <h2 className={stepTitle}>Scanner un QR Code</h2>
              <p className={stepText}>
                Cadrez le billet du client : le code se remplit automatiquement dans la saisie
                ci-dessous.
              </p>
            </div>
          </div>

          <div className="relative overflow-hidden rounded-[16px] border-2 border-dashed border-[#B9D8BE] bg-[#F3F8EE] sm:rounded-[18px]">
            {/* Coins du viseur (style DS) */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-2.5 z-10 h-5 w-5 rounded-tl-[8px] border-l-[3px] border-t-[3px] border-[#17664E] sm:left-3 sm:top-3 sm:h-6 sm:w-6"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-2.5 z-10 h-5 w-5 rounded-tr-[8px] border-r-[3px] border-t-[3px] border-[#17664E] sm:right-3 sm:top-3 sm:h-6 sm:w-6"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 h-5 w-5 rounded-bl-[8px] border-b-[3px] border-l-[3px] border-[#17664E] sm:bottom-3 sm:left-3 sm:h-6 sm:w-6"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-2.5 right-2.5 z-10 h-5 w-5 rounded-br-[8px] border-b-[3px] border-r-[3px] border-[#17664E] sm:bottom-3 sm:right-3 sm:h-6 sm:w-6"
            />
            {/* Flux caméra (BarcodeDetector ou jsQR) */}
            <video
              ref={videoRef}
              className={cameraActive ? 'mx-auto w-full max-w-[420px]' : 'hidden'}
              muted
              playsInline
            />
            {!cameraActive && (
              <div className="flex flex-col items-center px-4 py-6 text-center sm:px-6 sm:py-12">
                <QrCode size={38} className="text-[#17664E]/60 sm:size-[46px]" />
                <p className="mt-2.5 text-[13.5px] font-semibold text-[#0B2C25] sm:mt-3 sm:text-sm">
                  {photoBusy
                    ? 'Lecture de la photo…'
                    : liveCameraAvailable
                      ? 'Placez le QR code devant la caméra'
                      : 'Photographiez le QR code du billet'}
                </p>
                <p className="mt-1 max-w-[300px] text-[12px] leading-relaxed text-[#78847F]">
                  {liveCameraAvailable
                    ? 'Le code du billet sera détecté automatiquement dès qu’il entrera dans le viseur.'
                    : 'Prenez la photo du billet : le code est lu automatiquement, sans scanner vidéo.'}
                </p>
              </div>
            )}
            {cameraActive && (
              <p className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#0B2C25]/80 px-3.5 py-1.5 text-[11.5px] font-medium text-white backdrop-blur-xs sm:bottom-4 sm:px-4 sm:text-[12px]">
                Cadrez le QR code du client
              </p>
            )}
          </div>

          {/* Entrées fichiers : appareil photo (capture) + galerie */}
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={onPhotoInputChange}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={onPhotoInputChange}
          />

          <button
            type="button"
            disabled={photoBusy}
            onClick={
              cameraActive
                ? stopScan
                : liveCameraAvailable
                  ? () => void startScan()
                  : () => photoInputRef.current?.click()
            }
            className={
              cameraActive
                ? 'mt-3.5 inline-flex h-[46px] w-full items-center justify-center gap-2 rounded-[14px] border-2 border-[#A3362B] bg-white px-3 text-[13.5px] font-semibold text-[#A3362B] transition hover:bg-[#FBE4E1] sm:mt-4 sm:h-[48px] sm:px-4 sm:text-sm'
                : 'mt-3.5 inline-flex h-[46px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#0B2C25] px-3 text-[13.5px] font-semibold text-[#FFFAF0] shadow-sm transition hover:bg-[#17664E] disabled:opacity-60 sm:mt-4 sm:h-[48px] sm:px-4 sm:text-sm'
            }
          >
            {primaryScanIcon}
            {primaryScanLabel}
          </button>

          {!cameraActive && (
            <button
              type="button"
              disabled={photoBusy}
              onClick={() =>
                (liveCameraAvailable ? galleryInputRef : galleryInputRef).current?.click()
              }
              className={`${secondaryButton} mt-2 w-full`}
            >
              <ImagePlus size={16} className="shrink-0" />
              Choisir une photo du QR code
            </button>
          )}

          {!liveCameraAvailable && !scanError && (
            <p className="mt-3 flex items-start gap-2 rounded-[12px] border border-[#DBF0DD] bg-[#F3F8EE] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#536159] sm:text-[12.5px]">
              <Camera size={15} className="mt-0.5 shrink-0 text-[#17664E]" />
              <span>
                Le scan vidéo en direct nécessite une adresse sécurisée (HTTPS). Ici, la photo du
                QR code est lue automatiquement — la saisie manuelle reste possible.
              </span>
            </p>
          )}
          {scanError && (
            <p
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-[12px] border border-[#A3362B]/25 bg-[#FBE4E1] px-3.5 py-2.5 text-[12.5px] font-medium text-[#A3362B] sm:text-[13px]"
            >
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0">{scanError}</span>
            </p>
          )}
          {scanSuccess && (
            <p
              role="status"
              className="mt-3 flex items-start gap-2 rounded-[12px] border border-[#17664E]/25 bg-[#EEF7EC] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#17664E] sm:text-[13px]"
            >
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0">{scanSuccess}</span>
            </p>
          )}

          <div className="mb-3 mt-6 flex items-start gap-2.5 sm:mt-7 sm:gap-3">
            <span className={stepBadge}>2</span>
            <div className="min-w-0">
              <h3 className={stepTitle}>Saisie manuelle du code</h3>
              <p className={stepText}>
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
              className="h-[46px] w-full min-w-0 flex-1 rounded-[14px] border border-[#78847F] bg-white px-4 text-center font-mono text-[15px] font-semibold uppercase tracking-[0.18em] text-[#0B2C25] placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-[#9AA79F] focus:border-[#17664E] focus:outline-none focus:ring-2 focus:ring-[#17664E]/20 sm:h-[48px]"
            />
            <button
              type="submit"
              disabled={pickupBusy || !pickupCode.trim()}
              className="inline-flex h-[46px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#17664E] px-4 text-[13.5px] font-semibold text-white shadow-sm transition hover:bg-[#0B2C25] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none sm:h-[48px] sm:w-auto sm:shrink-0 sm:px-6 sm:text-sm"
            >
              {pickupBusy ? <Loader2 size={16} className="animate-spin" /> : <Check size={17} />}
              {pickupBusy ? 'Validation…' : 'Valider le retrait'}
            </button>
          </form>
          <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-relaxed text-[#78847F]">
            <Wallet size={14} className="mt-0.5 shrink-0 text-[#17664E]" />
            <span className="min-w-0">
              Paiement sur place : vérifiez le règlement avec le client, puis confirmez la remise.
            </span>
          </p>
          {pickupMessage && (
            <p
              role="status"
              className="mt-3 flex items-start gap-2 rounded-[12px] border border-[#17664E]/25 bg-[#EEF7EC] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#17664E] sm:text-[13px]"
            >
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0">{pickupMessage}</span>
            </p>
          )}
        </section>

        {/* Codes actifs */}
        <section className={cardClass}>
          <div className="mb-1 flex items-center gap-2.5 sm:gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-[#EEF7EC] text-[#17664E] sm:h-10 sm:w-10">
              <QrCode size={19} className="sm:size-[20px]" />
            </div>
            <h2 className={`${stepTitle} min-w-0 flex-1`}>Codes de retrait actifs</h2>
            <span className="inline-flex min-w-[26px] shrink-0 items-center justify-center rounded-full bg-[#0B2C25] px-2 py-0.5 text-[12px] font-bold text-[#FFFAF0]">
              {activeCodes.length}
            </span>
          </div>
          <p className="mb-3.5 text-[12.5px] leading-relaxed text-[#78847F] sm:mb-4 sm:text-[13px]">
            Réservations prêtes au retrait chez vous. Touchez un code pour le recopier dans la
            saisie manuelle.
          </p>

          {activeCodes.length === 0 ? (
            <div className="flex flex-col items-center rounded-[16px] border border-dashed border-[#DBF0DD] bg-[#F7FAF3] px-4 py-8 text-center sm:px-6 sm:py-10">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#EEF7EC] text-[#17664E] sm:h-14 sm:w-14">
                <Package size={24} className="sm:size-[26px]" />
              </span>
              <p className="mt-2.5 text-[13.5px] font-semibold sm:mt-3 sm:text-sm">
                Aucun code actif pour le moment
              </p>
              <p className="mt-1 max-w-[300px] text-[12px] leading-relaxed text-[#78847F]">
                Les codes apparaîtront ici dès qu’une réservation sera acceptée et prête au retrait.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#EEF3E6]">
              {activeCodes.map((r) => (
                <li key={r.id} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => fillCodeFromList(r.pickupCode)}
                    title="Recopier ce code dans la saisie manuelle"
                    className="group flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-[12px] px-1.5 py-3 text-left transition hover:bg-[#F7FAF3] focus:outline-none focus:ring-2 focus:ring-[#17664E]/30 sm:flex-nowrap"
                  >
                    <span className="shrink-0 rounded-[10px] bg-[#0B2C25] px-2.5 py-1.5 font-mono text-[12.5px] font-bold tracking-wide text-[#FFFAF0]">
                      {r.pickupCode || '—'}
                    </span>
                    <span className="min-w-0 flex-1 basis-[120px]">
                      <span className="block break-words text-[13px] font-semibold leading-snug sm:text-sm">
                        {r.offerTitle || r.offerId}
                      </span>
                      <span className="mt-0.5 block break-words text-[11.5px] leading-snug text-[#78847F] sm:text-[12px]">
                        {[r.customerName || r.customerEmail,
                          r.pickupEnd ? `Retrait avant le ${fmtDate(r.pickupEnd)}` : null]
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

      {/* Retraits confirmés */}
      <section className={`${cardClass} mt-4 sm:mt-6`}>
        <div className="mb-1 flex items-center gap-2.5 sm:gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-[#EEF7EC] text-[#17664E] sm:h-10 sm:w-10">
            <History size={19} className="sm:size-[20px]" />
          </div>
          <h2 className={`${stepTitle} min-w-0 flex-1`}>Retraits confirmés</h2>
          <span className="inline-flex min-w-[26px] shrink-0 items-center justify-center rounded-full bg-[#0B2C25] px-2 py-0.5 text-[12px] font-bold text-[#FFFAF0]">
            {history.length}
          </span>
        </div>
        <p className="mb-3.5 text-[12.5px] leading-relaxed text-[#78847F] sm:mb-4 sm:text-[13px]">
          Historique des remises validées dans votre boutique.
        </p>

        {history.length === 0 ? (
          <div className="flex flex-col items-center rounded-[16px] border border-dashed border-[#DBF0DD] bg-[#F7FAF3] px-4 py-8 text-center sm:px-6 sm:py-10">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#EEF7EC] text-[#17664E] sm:h-14 sm:w-14">
              <CheckCircle2 size={24} className="sm:size-[26px]" />
            </span>
            <p className="mt-2.5 text-[13.5px] font-semibold sm:mt-3 sm:text-sm">
              Aucun retrait confirmé pour le moment
            </p>
            <p className="mt-1 max-w-[320px] text-[12px] leading-relaxed text-[#78847F]">
              Les remises validées par scan ou par code apparaîtront ici, avec l’heure du retrait.
            </p>
          </div>
        ) : (
          <>
            {/* Téléphone : liste compacte (pas de tableau à 560px). */}
            <ul className="divide-y divide-[#EEF3E6] sm:hidden">
              {history.map((r) => (
                <li key={r.id} className="py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-[13px] font-semibold leading-snug">
                        {r.offerTitle || r.offerId}
                      </p>
                      <p className="mt-0.5 break-words text-[11.5px] leading-snug text-[#78847F]">
                        {r.customerName || r.customerEmail || '—'}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#17664E]/25 bg-[#EEF7EC] px-2 py-0.5 text-[10.5px] font-semibold text-[#17664E]">
                      <Check size={11} strokeWidth={2.4} />
                      Validée
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[#78847F]">
                    <span className="rounded-[7px] bg-[#EEF7EC] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#0B2C25]">
                      {r.pickupCode || '—'}
                    </span>
                    <span>
                      Retrait le {fmtDate(r.pickedUpAt)} à {fmtTime(r.pickedUpAt)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>

            {/* Tablette / PC : tableau complet. */}
            <div className="hidden overflow-x-auto sm:block">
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
                      <td className="whitespace-nowrap py-3 pr-3">
                        <span className="font-semibold">{fmtTime(r.pickedUpAt)}</span>
                        <span className="block text-[11px] text-[#78847F]">
                          {fmtDate(r.pickedUpAt)}
                        </span>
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
          </>
        )}
      </section>
    </div>
  );
};

export default MerchantQrPickupPage;
