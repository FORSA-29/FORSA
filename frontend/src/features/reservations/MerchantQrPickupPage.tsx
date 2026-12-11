import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackButton } from '../../components/ui';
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
  const [scanError, setScanError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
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
  }, []);

  useEffect(() => () => stopScan(), [stopScan]);

  const startScan = async () => {
    setScanError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('Caméra indisponible : saisir le code manuellement.');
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
        setScanError(e?.message || 'Caméra indisponible : saisir le code manuellement.');
        return;
      }
    }

    // Compatible path (all browsers): html5-qrcode renders its own <video>.
    try {
      // Dépendance optionnelle sur cette branche : html5-qrcode n'est pas encore
      // au package.json partagé — chargement paresseux, saisie manuelle en repli.
      const specifier = 'html5-qrcode';
      const html5Module = await import(/* @vite-ignore */ specifier).catch(() => null);
      if (!html5Module?.Html5Qrcode) {
        setScanError('Scan QR indisponible (installation en attente) : saisir le code manuellement.');
        return;
      }
      const scanner = new html5Module.Html5Qrcode(QR_READER_ID);
      html5Scanner.current = scanner;
      setCameraActive(true);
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
      setScanError(
        e?.message
          ? `Scan indisponible (${e.message}) : saisir le code manuellement.`
          : 'Caméra indisponible : saisir le code manuellement.'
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

  return (
    <div className="font-poppins text-[#0b2c25]">
      <BackButton label="Retour aux réservations" to="/merchant/reservations" className="mb-4" />
      <h1 className="text-2xl font-bold mb-1">QR Code &amp; Codes de retrait</h1>
      <p className="text-sm text-[#78847f] mb-6">
        Scannez le QR code du client ou saisissez son code de retrait pour confirmer la récupération
        de sa commande.
      </p>

      {error && <p className="text-red-600 mb-4 text-sm">{error}</p>}
      {loading && <p className="mb-4 text-sm">Chargement…</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Scan + manual entry */}
        <section className="border border-[#dbf0dd] rounded-[20px] p-5 bg-[#fffaf0]">
          <h2 className="font-semibold mb-3">Scanner un QR Code</h2>
          <div className="rounded-[16px] border border-dashed border-[#b9d8be] bg-[#f3f8ee] p-4 text-center">
            {/* Native BarcodeDetector path */}
            <video
              ref={videoRef}
              className={cameraActive ? 'w-full max-w-[420px] mx-auto rounded-[12px]' : 'hidden'}
              muted
              playsInline
            />
            {/* html5-qrcode path (all browsers) — renders its own <video> here */}
            {cameraActive && <div id={QR_READER_ID} className="w-full max-w-[420px] mx-auto [&_video]:rounded-[12px]" />}
            {!cameraActive && (
              <p className="text-sm text-[#78847f] py-10">
                Placez le QR code du client devant la caméra
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={cameraActive ? stopScan : startScan}
            className="mt-3 w-full px-4 py-2.5 border border-[#78847f] text-[#0b2c25] rounded-[12px] font-medium"
          >
            {cameraActive ? 'Arrêter le scan' : 'Scanner le QR'}
          </button>
          {scanError && <p className="text-red-500 text-sm mt-2">{scanError}</p>}

          <h3 className="font-semibold mt-6 mb-2">Saisie du code de retrait</h3>
          <form onSubmit={handlePickup} className="flex flex-col sm:flex-row gap-2">
            <input
              value={pickupCode}
              onChange={(e) => setPickupCode(e.target.value)}
              placeholder="Entrez le code de retrait…"
              autoCapitalize="off"
              autoComplete="off"
              className="flex-1 px-3 py-2.5 border border-[#78847f] rounded-[12px] bg-white"
            />
            <button
              type="submit"
              disabled={pickupBusy || !pickupCode.trim()}
              className="px-5 py-2.5 bg-[#17664e] text-white rounded-[12px] font-medium disabled:opacity-50"
            >
              Valider
            </button>
          </form>
          <p className="text-xs text-[#78847f] mt-2">
            Paiement sur place · Réglez sur place · Confirmer la remise
          </p>
          {pickupMessage && <p className="text-green-700 text-sm mt-2">{pickupMessage}</p>}
        </section>

        {/* Active codes */}
        <section className="border border-[#dbf0dd] rounded-[20px] p-5 bg-[#fffaf0] overflow-x-auto">
          <h2 className="font-semibold mb-3">Codes de retrait actifs</h2>
          {activeCodes.length === 0 ? (
            <p className="text-sm text-[#78847f]">Aucun code actif pour le moment.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[#78847f] border-b border-[#dbf0dd]">
                  <th className="py-2 pr-2 font-medium">Code</th>
                  <th className="py-2 pr-2 font-medium">Réservation</th>
                  <th className="py-2 pr-2 font-medium">Produit</th>
                  <th className="py-2 pr-2 font-medium">Date</th>
                  <th className="py-2 font-medium">Statut</th>
                </tr>
              </thead>
              <tbody>
                {activeCodes.map((r) => (
                  <tr key={r.id} className="border-b border-[#eef3e6]">
                    <td className="py-2 pr-2 font-mono">#{r.pickupCode}</td>
                    <td className="py-2 pr-2">#{r.id.slice(0, 6)}</td>
                    <td className="py-2 pr-2">{r.offerTitle || r.offerId}</td>
                    <td className="py-2 pr-2">{fmtDate(r.pickupEnd)}</td>
                    <td className="py-2">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
                        Valide
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      {/* Recent pickups */}
      <section className="mt-6 border border-[#dbf0dd] rounded-[20px] p-5 bg-[#fffaf0] overflow-x-auto">
        <h2 className="font-semibold mb-3">Codes de retrait actifs</h2>
        {history.length === 0 ? (
          <p className="text-sm text-[#78847f]">Aucun retrait confirmé pour le moment.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[#78847f] border-b border-[#dbf0dd]">
                <th className="py-2 pr-2 font-medium">Heure</th>
                <th className="py-2 pr-2 font-medium">Code</th>
                <th className="py-2 pr-2 font-medium">Client</th>
                <th className="py-2 pr-2 font-medium">Produit</th>
                <th className="py-2 font-medium">Statut</th>
              </tr>
            </thead>
            <tbody>
              {history.map((r) => (
                <tr key={r.id} className="border-b border-[#eef3e6]">
                  <td className="py-2 pr-2">{fmtTime(r.pickedUpAt)}</td>
                  <td className="py-2 pr-2 font-mono">#{r.pickupCode}</td>
                  <td className="py-2 pr-2">{r.customerName || r.customerEmail}</td>
                  <td className="py-2 pr-2">{r.offerTitle || r.offerId}</td>
                  <td className="py-2">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
                      Validée
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
};

export default MerchantQrPickupPage;
