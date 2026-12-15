// frontend/src/features/reservations/services/reservationsApi.ts
// API layer for MS3 reservations — native fetch, strictly aligned with backend MS3
import type { Reservation, ReservationsApiResponse } from '../types';
import { authFetch } from '../../auth/services/authService';
import { resolveMediaUrl } from '../../../utils/urls';

// Chemins relatifs par défaut : routés par le proxy Vite (dev) et Traefik (prod).
// VITE_MS3_API_BASE_URL ne sert qu'au développement isolé de cette branche.
const API_BASE = (import.meta.env.VITE_MS3_API_BASE_URL ?? '').replace(/\/+$/, '');

/**
 * Unwrap a single-object MS3/MS2 response.
 * Django MS3 wraps payloads in `{ data: {...} }` (MS2 parity) while the
 * Node MS3 returned the bare object — accept both shapes.
 */
function unwrapObject(json: unknown): Record<string, unknown> {
  if (json && typeof json === 'object') {
    const obj = json as Record<string, unknown>;
    const inner = obj.data;
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      return inner as Record<string, unknown>;
    }
    return obj;
  }
  return {};
}

// ---------------------------------------------------------------------------
// MS2 enrichment (best effort)
// MS3 stores only IDs (shopId/offerId). The display fields shown on the
// customer list, detail and receipt (offer title, shop name/address —
// cahier F3.26) come from the public MS2 offer, fetched read-only here.
// ---------------------------------------------------------------------------
const MS2_BASE_CANDIDATES: Array<string | undefined> = [
  import.meta.env.VITE_MS2_API_BASE_URL,
  '',
];

type OfferEnrichment = Partial<Pick<Reservation, 'offerTitle' | 'shopName' | 'shopAddress' | 'shopDistance' | 'photoUrl'>>;
const offerEnrichmentCache = new Map<string, Promise<OfferEnrichment>>();

function fetchOfferEnrichment(offerId: string): Promise<OfferEnrichment> {
  const cached = offerEnrichmentCache.get(offerId);
  if (cached) return cached;

  const promise = (async (): Promise<OfferEnrichment> => {
    for (const base of MS2_BASE_CANDIDATES) {
      if (base === undefined) continue;
      try {
        const timeoutSignal = (AbortSignal as any).timeout?.(2500) as AbortSignal | undefined;
        const res = await fetch(`${base}/api/offers/${encodeURIComponent(offerId)}`, {
          signal: timeoutSignal,
          headers: { 'Content-Type': 'application/json' },
        });
        if (!res.ok) continue;
        const offer = unwrapObject(await res.json()) as Record<string, any>;
        const shop = (offer.shop ?? {}) as Record<string, any>;
        const enrichment: OfferEnrichment = {};
        const title = offer.name || offer.title;
        if (title) enrichment.offerTitle = String(title);
        if (shop.name) enrichment.shopName = String(shop.name);
        if (shop.address) enrichment.shopAddress = String(shop.address);
        const offerPhotos = (offer.photos ?? []) as Array<Record<string, any>>;
        if (offerPhotos[0]?.url) enrichment.photoUrl = String(offerPhotos[0].url);
        if (offer.distance !== undefined && offer.distance !== null) {
          enrichment.shopDistance = String(offer.distance);
        }
        return enrichment;
      } catch {
        /* try the next candidate base */
      }
    }
    return {};
  })();

  offerEnrichmentCache.set(offerId, promise);
  return promise;
}

async function enrichReservations(list: Reservation[]): Promise<Reservation[]> {
  return Promise.all(
    list.map(async (item) => {
      const needsEnrichment = !item.offerTitle || !item.shopName || !item.shopAddress || !item.photoUrl;
      const enrich: OfferEnrichment = needsEnrichment
        ? await fetchOfferEnrichment(item.offerId)
        : {};
      const found = IN_MEMORY_MOCKS.find((m) => m.id === item.id);
      return {
        ...item,
        offerTitle: item.offerTitle || found?.offerTitle || enrich.offerTitle,
        shopName: item.shopName || found?.shopName || enrich.shopName,
        shopAddress: item.shopAddress || found?.shopAddress || enrich.shopAddress,
        shopDistance:
          item.shopDistance || found?.shopDistance || enrich.shopDistance || enrich.shopAddress || '',
        photoUrl: resolveMediaUrl(item.photoUrl) || resolveMediaUrl(enrich.photoUrl),
      };
    })
  );
}

/** Normalise backend response: may wrap in { items }, { data }, or return a bare array. */
function extractArray(json: unknown): Reservation[] {
  if (Array.isArray(json)) return json as Reservation[];
  if (json && typeof json === 'object') {
    const obj = json as Record<string, unknown>;
    if (Array.isArray(obj.items)) return obj.items as Reservation[];
    if (Array.isArray(obj.data)) return obj.data as Reservation[];
  }
  return [];
}

/**
 * Traduit une réponse MS3 en erreur compréhensible pour l'utilisateur.
 * Le message renvoyé par le backend (`{ error: { message } }`) est conservé,
 * sauf pour les 404 où un libellé métier stable est préféré (« Erreur serveur
 * MS3 (404) » n'aidait pas l'utilisateur sur la page détail).
 */
async function assertMs3Ok(res: Response): Promise<void> {
  if (res.ok) return;

  const body = (await res.json().catch(() => null)) as {
    error?: { message?: string };
    message?: string;
  } | null;
  const serverMessage = body?.error?.message || body?.message;

  const fallbackByStatus: Record<number, string> = {
    401: 'Votre session a expiré, reconnectez-vous.',
    403: 'Accès refusé à cette ressource.',
    404: 'Réservation introuvable.',
    409: 'Cette réservation a déjà été traitée.',
  };

  const message =
    res.status === 404
      ? 'Réservation introuvable.'
      : serverMessage && serverMessage.trim()
        ? serverMessage
        : fallbackByStatus[res.status] ??
          (res.status >= 500
            ? 'Service des réservations temporairement indisponible.'
            : `Échec de la requête (HTTP ${res.status}).`);
  throw new Error(message);
}

// ---------------------------------------------------------------------------
// Mock data — available for testing/demo when requested via query param ?demo=mock
// ---------------------------------------------------------------------------
export const MOCK_RESERVATIONS: Reservation[] = [
  {
    id: 'res-1',
    customerId: 'cust-1',
    customerEmail: 'client@forsa.dz',
    shopId: 'shop-1',
    offerId: 'offer-1',
    offerTitle: 'Pain complet',
    shopName: 'La Boulangerie',
    shopDistance: '',
    quantity: 2,
    totalPrice: '360.00',
    status: 'ACCEPTED',
    pickupCode: 'FRS-7K29',
    qrCodeData: null,
    pickupStart: new Date(new Date().setHours(16, 0, 0, 0)).toISOString(),
    pickupEnd: new Date(new Date().setHours(20, 0, 0, 0)).toISOString(),
    acceptedAt: new Date().toISOString(),
    refusedAt: null,
    cancelledAt: null,
    pickedUpAt: null,
    expiredAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'res-2',
    customerId: 'cust-1',
    customerEmail: 'client@forsa.dz',
    shopId: 'shop-2',
    offerId: 'offer-2',
    offerTitle: 'Part de gâteau au chocolat',
    shopName: 'Pâtisserie Nour',
    shopDistance: '',
    quantity: 1,
    totalPrice: '180.00',
    status: 'ACCEPTED',
    pickupCode: 'FRS-9M41',
    qrCodeData: null,
    pickupStart: new Date(new Date().setHours(16, 0, 0, 0)).toISOString(),
    pickupEnd: new Date(new Date().setHours(20, 0, 0, 0)).toISOString(),
    acceptedAt: new Date().toISOString(),
    refusedAt: null,
    cancelledAt: null,
    pickedUpAt: null,
    expiredAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'res-3',
    customerId: 'cust-1',
    customerEmail: 'client@forsa.dz',
    shopId: 'shop-3',
    offerId: 'offer-3',
    offerTitle: 'Le panier laitier',
    shopName: 'Laiterie Atlas',
    shopDistance: '',
    quantity: 1,
    totalPrice: '100.00',
    status: 'PICKED_UP',
    pickupCode: 'FRS-3L88',
    qrCodeData: null,
    pickupStart: new Date('2026-10-29T14:00:00').toISOString(),
    pickupEnd: new Date('2026-10-29T18:00:00').toISOString(),
    acceptedAt: new Date('2026-10-29T10:00:00').toISOString(),
    refusedAt: null,
    cancelledAt: null,
    pickedUpAt: new Date('2026-10-29T15:30:00').toISOString(),
    expiredAt: null,
    createdAt: new Date('2026-10-29T08:00:00').toISOString(),
    updatedAt: new Date('2026-10-29T15:30:00').toISOString(),
  },
  {
    id: 'res-4',
    customerId: 'cust-1',
    customerEmail: 'client@forsa.dz',
    shopId: 'shop-4',
    offerId: 'offer-4',
    offerTitle: 'Farine',
    shopName: 'Épicerie El Baraka',
    shopDistance: '',
    quantity: 1,
    totalPrice: '60.00',
    status: 'CANCELLED',
    pickupCode: 'FRS-5P12',
    qrCodeData: null,
    pickupStart: new Date('2026-10-28T10:00:00').toISOString(),
    pickupEnd: new Date('2026-10-28T14:00:00').toISOString(),
    acceptedAt: null,
    refusedAt: null,
    cancelledAt: new Date('2026-10-28T09:00:00').toISOString(),
    pickedUpAt: null,
    expiredAt: null,
    createdAt: new Date('2026-10-28T07:00:00').toISOString(),
    updatedAt: new Date('2026-10-28T09:00:00').toISOString(),
  },
];

export const MOCK_EXPIRED_RESERVATIONS: Reservation[] = [
  {
    id: 'res-expired-1',
    customerId: 'cust-1',
    customerEmail: 'client@forsa.dz',
    shopId: 'shop-1',
    offerId: 'offer-1',
    offerTitle: 'Pain complet',
    shopName: 'La Boulangerie',
    shopDistance: '',
    quantity: 2,
    totalPrice: '360.00',
    status: 'EXPIRED',
    pickupCode: 'FRS-1X99',
    qrCodeData: null,
    pickupStart: new Date(new Date().setHours(16, 0, 0, 0)).toISOString(),
    pickupEnd: new Date(new Date().setHours(20, 0, 0, 0)).toISOString(),
    acceptedAt: new Date(new Date().setHours(10, 0, 0, 0)).toISOString(),
    refusedAt: null,
    cancelledAt: null,
    pickedUpAt: null,
    expiredAt: new Date(new Date().setHours(20, 0, 0, 0)).toISOString(),
    createdAt: new Date(new Date().setHours(8, 0, 0, 0)).toISOString(),
    updatedAt: new Date().toISOString(),
  },
  ...MOCK_RESERVATIONS.slice(1),
];

let IN_MEMORY_MOCKS: Reservation[] = [...MOCK_RESERVATIONS];

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
export const ReservationsApi = {
  /**
   * GET /api/reservations/mine
   * Queries the MS3 backend. If the backend responds with a real list (even []),
   * that list is returned. If the fetch fails, returns an error metadata so that
   * the UI can display the Figma error state.
   */
  async getMyReservationsDetailed(): Promise<ReservationsApiResponse> {
    // Prévisualisations démo explicites, uniquement en développement :
    // en production/build normal, aucune donnée fictive n'est jamais servie.
    if (import.meta.env.DEV && typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const demo = params.get('demo') || params.get('state');
      if (demo === 'empty') {
        return { data: [], isFallback: false };
      }
      if (demo === 'expired') {
        return { data: [...MOCK_EXPIRED_RESERVATIONS], isFallback: true };
      }
      if (demo === 'mock') {
        return { data: [...IN_MEMORY_MOCKS], isFallback: true };
      }
      if (demo === 'error') {
        return { data: [], isFallback: false, error: 'Impossible de charger vos réservations' };
      }
    }

    try {
      const res = await authFetch(`${API_BASE}/api/reservations/mine`, {
        headers: { 'Content-Type': 'application/json' },
      });

      await assertMs3Ok(res);

      const json = await res.json();
      const list = extractArray(json);
      const enrichedList = await enrichReservations(list);
      return { data: enrichedList, isFallback: false };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Connexion impossible au back-end';
      console.warn('[MS3 ReservationsApi] Échec de la récupération des réservations :', message);
      // Return error with empty data so ReservationList displays the Figma error state
      return { data: [], isFallback: false, error: message };
    }
  },

  /** GET /api/reservations/mine — returns list directly */
  async getMyReservations(): Promise<Reservation[]> {
    const res = await this.getMyReservationsDetailed();
    return res.data;
  },

  /** GET /api/reservations/:id — returns one reservation */
  async getReservationById(id: string): Promise<Reservation> {
    const res = await authFetch(`${API_BASE}/api/reservations/${encodeURIComponent(id)}`, {
      headers: { 'Content-Type': 'application/json' },
    });

    await assertMs3Ok(res);

    const reservation = unwrapObject(await res.json()) as unknown as Reservation;
    const [enriched] = await enrichReservations([reservation]);
    return enriched ?? reservation;
  },

  /** GET /api/reservations/shop — merchant reservations */
  async getShopReservations(): Promise<Reservation[]> {
    const res = await authFetch(`${API_BASE}/api/reservations/shop`, {
      headers: { 'Content-Type': 'application/json' },
    });

    await assertMs3Ok(res);

    // Données réelles enrichies depuis MS2 (titre d'offre, boutique, photo) :
    // jamais de repli sur un identifiant ou une valeur codée en dur.
    return enrichReservations(extractArray(await res.json()));
  },

  /** POST /api/reservations/:id/accept */
  async acceptReservation(id: string): Promise<void> {
    const res = await authFetch(`${API_BASE}/api/reservations/${encodeURIComponent(id)}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const msg =
        (errJson as { error?: { message?: string }; message?: string })?.error?.message ||
        (errJson as { message?: string })?.message ||
        `Échec de l'acceptation (HTTP ${res.status})`;
      throw new Error(msg);
    }
  },

  /** GET /api/reservations/shop/history — merchant reservation history */
  async getShopHistory(): Promise<Reservation[]> {
    const res = await authFetch(`${API_BASE}/api/reservations/shop/history`, {
      headers: { 'Content-Type': 'application/json' },
    });

    await assertMs3Ok(res);

    return enrichReservations(extractArray(await res.json()));
  },

  /** POST /api/reservations/pickup — confirm pickup by QR/pickup code */
  async pickupByCode(code: string): Promise<void> {
    const res = await authFetch(`${API_BASE}/api/reservations/pickup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pickupCode: code, code }),
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const msg =
        (errJson as { error?: { message?: string }; message?: string })?.error?.message ||
        (errJson as { message?: string })?.message ||
        `Échec du retrait (HTTP ${res.status})`;
      throw new Error(msg);
    }
  },

  /** POST /api/reservations/:id/refuse */
  async refuseReservation(id: string, reason?: string): Promise<void> {
    const res = await authFetch(`${API_BASE}/api/reservations/${encodeURIComponent(id)}/refuse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reason ? { reason } : {}),
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const msg =
        (errJson as { error?: { message?: string }; message?: string })?.error?.message ||
        (errJson as { message?: string })?.message ||
        `Échec du refus (HTTP ${res.status})`;
      throw new Error(msg);
    }
  },

  /**
   * POST /api/reservations/:id/cancel
   * Calls the MS3 endpoint to cancel a PENDING or ACCEPTED reservation.
   * Returns isForbidden: true if HTTP 403 occurs (already picked up or expired).
   */
  async cancelReservation(id: string): Promise<{ success: boolean; error?: string; isForbidden?: boolean }> {
    try {
      const res = await authFetch(`${API_BASE}/api/reservations/${id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        const msg =
          (errJson as { error?: { message?: string }; message?: string })?.error?.message ||
          (errJson as { message?: string })?.message ||
          (res.status === 403
            ? 'Cette réservation ne peut plus être annulée.'
            : `Échec de l'annulation (HTTP ${res.status})`);
        return { success: false, error: msg, isForbidden: res.status === 403 };
      }

      // Update in-memory mock if present
      IN_MEMORY_MOCKS = IN_MEMORY_MOCKS.map((r) =>
        r.id === id ? { ...r, status: 'CANCELLED', cancelledAt: new Date().toISOString() } : r
      );

      return { success: true };
    } catch (err: unknown) {
      // If mock reservation exists, simulate cancel
      const isMock = IN_MEMORY_MOCKS.some((r) => r.id === id);
      if (isMock) {
        IN_MEMORY_MOCKS = IN_MEMORY_MOCKS.map((r) =>
          r.id === id ? { ...r, status: 'CANCELLED', cancelledAt: new Date().toISOString() } : r
        );
        return { success: true };
      }
      const msg = err instanceof Error ? err.message : "Erreur lors de l'annulation";
      return { success: false, error: msg };
    }
  },

  /**
   * POST /api/reservations
   * Calls the MS3 endpoint to create a reservation.
   * Body: { shopId, offerId, quantity, unitPrice }
   */
  async createReservation(params: {
    shopId: string;
    offerId: string;
    quantity: number;
    unitPrice?: number;
    offerTitle?: string;
    shopName?: string;
    shopAddress?: string;
    shopDistance?: string;
    photoUrl?: string;
    pickupStart?: string;
    pickupEnd?: string;
  }): Promise<{ success: boolean; data?: Reservation; error?: string }> {
    try {
      const res = await authFetch(`${API_BASE}/api/reservations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopId: params.shopId,
          offerId: params.offerId,
          quantity: params.quantity,
          unitPrice: params.unitPrice,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        const msg =
          (errJson as { error?: { message?: string }; message?: string })?.error?.message ||
          (errJson as { message?: string })?.message ||
          `Échec de la réservation (${res.status})`;
        return { success: false, error: msg };
      }

      const created = unwrapObject(await res.json()) as unknown as Reservation;
      const enriched: Reservation = {
        ...created,
        offerTitle: created.offerTitle || params.offerTitle,
        shopName: created.shopName || params.shopName,
        shopAddress: created.shopAddress || params.shopAddress,
        shopDistance: created.shopDistance || params.shopDistance,
        photoUrl: resolveMediaUrl(created.photoUrl || params.photoUrl),
        pickupStart: created.pickupStart,
        pickupEnd: created.pickupEnd,
      };
      IN_MEMORY_MOCKS.unshift(enriched);
      return { success: true, data: enriched };
    } catch (err: unknown) {
      // Demo-only fallback. In normal mode a network failure must surface as an
      // error, never as a fake successful reservation.
      const demo =
        import.meta.env.DEV &&
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('demo') === 'mock';

      if (!demo) {
        const message = err instanceof Error ? err.message : 'Connexion impossible au back-end';
        console.warn('[MS3 ReservationsApi] Création échouée :', message);
        return { success: false, error: `Réservation impossible : ${message}` };
      }

      // Offline fallback: simulate creation in in-memory list
      const newMock: Reservation = {
        id: `res-${Date.now()}`,
        customerId: 'cust-1',
        customerEmail: 'client@forsa.dz',
        shopId: params.shopId,
        offerId: params.offerId,
        offerTitle: params.offerTitle || 'Offre réservée (démo)',
        shopName: params.shopName || 'Boutique (démo)',
        shopAddress: params.shopAddress,
        shopDistance: params.shopDistance || params.shopAddress || '',
        photoUrl: params.photoUrl,
        quantity: params.quantity,
        totalPrice: `${((params.unitPrice || 0) * params.quantity).toFixed(2)}`,
        status: 'PENDING',
        pickupCode: `FRS-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
        qrCodeData: null,
        pickupStart: params.pickupStart || new Date().toISOString(),
        pickupEnd:
          params.pickupEnd || new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
        acceptedAt: null,
        refusedAt: null,
        cancelledAt: null,
        pickedUpAt: null,
        expiredAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      IN_MEMORY_MOCKS.unshift(newMock);
      return { success: true, data: newMock };
    }
  },
};
