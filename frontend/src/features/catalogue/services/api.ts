// frontend/src/features/catalogue/services/api.ts
import { authFetch } from '../../auth/services/authService';
import { resolveMediaUrl } from '../../../utils/urls';
import {
  Category,
  MerchantDashboardData,
  Offer,
  OfferFilterParams,
  PaginatedResponse,
} from '../types';

/**
 * Réécrit les URL de photos `/media/...` en chemins relatifs à l'origine
 * courante : MS2 renvoie `http://localhost:3002/media/...`, injoignable
 * depuis un téléphone ouvert sur l'IP du réseau local (cf. utils/urls.ts).
 */
function withResolvedPhotos(offer: Offer): Offer {
  return {
    ...offer,
    datePhotoUrl: resolveMediaUrl(offer.datePhotoUrl),
    photos: Array.isArray(offer.photos)
      ? offer.photos.map((photo) => ({
          ...photo,
          url: resolveMediaUrl(photo.url) ?? photo.url,
        }))
      : offer.photos,
  };
}

function withResolvedPhotoPage(
  page: PaginatedResponse<Offer>,
): PaginatedResponse<Offer> {
  return {
    ...page,
    data: Array.isArray(page.data) ? page.data.map(withResolvedPhotos) : page.data,
  };
}

/**
 * Toutes les URL sont relatives : `vite.config.ts` (dev) et Traefik (prod)
 * routent `/api/offers`, `/api/categories` et `/api/merchant` vers MS2.
 * Ne jamais réintroduire `http://localhost:300x`.
 *
 * Les appels marchands passent par `authFetch` (MS1) : injection du Bearer,
 * refresh automatique sur 401, aucun token à transporter dans les signatures.
 */
/**
 * Mocks opt-in uniquement en développement : `VITE_CATALOGUE_MOCKS=true`.
 * Par défaut on laisse remonter les erreurs réelles — aucun repli silencieux
 * ne doit masquer un MS2 indisponible (cf. AUDIT-REPORT.md).
 */
const USE_MOCKS =
  import.meta.env.DEV && import.meta.env.VITE_CATALOGUE_MOCKS === 'true';

const FIELD_LABELS_FR: Record<string, string> = {
  name: 'Nom du produit',
  description: 'Description',
  quantityAvailable: 'Quantité disponible',
  originalPrice: "Prix d'origine",
  discountedPrice: 'Prix réduit',
  expiresAt: 'Échéance de retrait',
  productExpiryDate: 'Date de péremption',
  shopId: 'Boutique',
  categoryId: 'Catégorie',
  productType: 'Type de produit',
  sameDayExpiry: 'Expiration du jour',
};

function translateFieldError(field: string, message: string): string {
  const label = FIELD_LABELS_FR[field] ?? field;
  const atLeast = message.match(/at least (\d+) character/);
  if (atLeast) return `${label} : au moins ${atLeast[1]} caractères`;
  const atMost = message.match(/at most (\d+) character/);
  if (atMost) return `${label} : au plus ${atMost[1]} caractères`;
  if (/positive|greater than 0/i.test(message)) return `${label} : doit être supérieur à 0`;
  if (/integer/i.test(message)) return `${label} : nombre entier requis`;
  if (/required/i.test(message)) return `${label} : requis`;
  return `${label} : ${message}`;
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  // MS2 renvoie les erreurs de champs dans details.issues.fieldErrors :
  // les traduire en messages lisibles plutôt que d'afficher le
  // « Validation failed » générique côté utilisateur.
  const issues = body?.error?.details?.issues;
  const fieldErrors: Record<string, string[]> | undefined = issues?.fieldErrors;
  const formErrors: string[] = Array.isArray(issues?.formErrors) ? issues.formErrors : [];
  const parts: string[] = [];
  if (fieldErrors) {
    for (const [field, messages] of Object.entries(fieldErrors)) {
      for (const message of messages ?? []) {
        parts.push(translateFieldError(field, String(message)));
      }
    }
  }
  parts.push(...formErrors.map(String));
  if (parts.length > 0) {
    return parts.join(' • ');
  }
  const rawMessage = body?.error?.message || body?.message || fallback;
  // Messages métier MS2 (services.py) : les afficher en français.
  const KNOWN_MESSAGES_FR: Record<string, string> = {
    // Token absent/invalide/expiré côté MS2 : message explicite plutôt que
    // l'anglais technique qui ne dit pas quoi faire à l'utilisateur.
    'Authentication token required.':
      'Votre session a expiré. Reconnectez-vous puis réessayez.',
    'Pickup deadline cannot be after the product expiry date.':
      'L’échéance de retrait ne peut pas dépasser la date de péremption du produit.',
    'Pickup deadline cannot be in the past.':
      'L’échéance de retrait ne peut pas être dans le passé.',
    'Product expiry date cannot be in the past.':
      'La date de péremption ne peut pas être dans le passé.',
    'Discounted price must be strictly lower than the original price.':
      'Le prix réduit doit être inférieur au prix d’origine.',
  };
  return KNOWN_MESSAGES_FR[rawMessage] ?? rawMessage;
}

/**
 * Lève une erreur portant le statut HTTP : les pages (ex. publication
 * d'offre) distinguent un 401 « session expirée » des erreurs de validation
 * au lieu d'afficher un message générique.
 */
async function throwHttpError(res: Response, fallback: string): Promise<never> {
  const err: any = new Error(await errorMessage(res, fallback));
  err.status = res.status;
  throw err;
}

async function getJson<T>(url: string, fallback: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    await throwHttpError(res, fallback);
  }
  return (await res.json()) as T;
}

// In-memory mock fallback data for UI preview if backend is not currently running.
// Uniquement en développement : en production/CI, les erreurs remontent.
const MOCK_CATEGORIES: Category[] = [
  { id: '1', slug: 'bakeries', nameFr: 'Boulangeries', nameAr: 'مخابز', icon: '🥖', sortOrder: 1 },
  { id: '2', slug: 'restaurants', nameFr: 'Restaurants', nameAr: 'مطاعم', icon: '🍽️', sortOrder: 2 },
  { id: '3', slug: 'fruits-vegetables', nameFr: 'Fruits et légumes', nameAr: 'فواكه وخضروات', icon: '🥦', sortOrder: 3 },
  { id: '4', slug: 'groceries', nameFr: 'Épicerie et conserves', nameAr: 'بقالة ومعلبات', icon: '🛒', sortOrder: 4 },
  { id: '5', slug: 'near-expiry', nameFr: 'Proche DLUO', nameAr: 'قرب انتهاء الصلاحية', icon: '⏰', sortOrder: 5 },
  { id: '6', slug: 'supermarkets', nameFr: 'Supermarchés', nameAr: 'سوبرماركت', icon: '🏪', sortOrder: 6 },
  { id: '7', slug: 'clothing', nameFr: 'Vêtements', nameAr: 'ملابس', icon: '👕', sortOrder: 7 },
  { id: '8', slug: 'shoes', nameFr: 'Chaussures', nameAr: 'أحذية', icon: '👟', sortOrder: 8 },
  { id: '9', slug: 'other', nameFr: 'Autre', nameAr: 'أخرى', icon: '📦', sortOrder: 9 },
];

const MOCK_OFFERS: Offer[] = [
  {
    id: 'offer-1',
    merchantId: 'm-1',
    shopId: 's-1',
    categoryId: '1',
    name: 'Panier Surprise Viennoiseries du Soir',
    description: 'Assortiment de 6 à 8 viennoiseries artisanales fraîches du jour (croissants, pains au chocolat, brioches dorées). À récupérer avant la fermeture.',
    originalPrice: 800,
    discountedPrice: 320,
    discountPercent: 60,
    quantityAvailable: 4,
    quantityInitial: 8,
    expiresAt: new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
    photos: [
      { id: 'p1', url: 'https://images.unsplash.com/photo-1555507036-ab1f4038808a?auto=format&fit=crop&w=800&q=80', sortOrder: 0 }
    ],
    category: MOCK_CATEGORIES[0],
    shop: {
      id: 's-1',
      name: 'Boulangerie Artisanale Le Blé d’Or',
      address: '24 Rue Didouche Mourad, Alger Centre',
      latitude: 36.7725,
      longitude: 3.0588,
      averageRating: 4.8,
      salesCount: 142,
    }
  },
  {
    id: 'offer-2',
    merchantId: 'm-2',
    shopId: 's-2',
    categoryId: '3',
    name: 'Caisse Fruits & Légumes de Saison (4kg)',
    description: 'Caisse variée contenant des pommes, oranges, carottes et tomates mûres. Parfait pour soupes, jus ou cuisine immédiate.',
    originalPrice: 1200,
    discountedPrice: 480,
    discountPercent: 60,
    quantityAvailable: 7,
    quantityInitial: 12,
    expiresAt: new Date(Date.now() + 8 * 3600 * 1000).toISOString(),
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
    photos: [
      { id: 'p2', url: 'https://images.unsplash.com/photo-1610832958506-aa56368176cf?auto=format&fit=crop&w=800&q=80', sortOrder: 0 }
    ],
    category: MOCK_CATEGORIES[2],
    shop: {
      id: 's-2',
      name: 'Primeur El Fellah',
      address: '15 Boulevard Zighoud Youcef, Alger',
      latitude: 36.7760,
      longitude: 3.0610,
      averageRating: 4.6,
      salesCount: 89,
    }
  },
  {
    id: 'offer-3',
    merchantId: 'm-3',
    shopId: 's-3',
    categoryId: '2',
    name: 'Formule Déjeuner Gourmet Invendu',
    description: 'Plat cuisiné du chef avec accompagnement et dessert. Préparé avec des ingrédients frais du jour.',
    originalPrice: 1500,
    discountedPrice: 650,
    discountPercent: 57,
    quantityAvailable: 3,
    quantityInitial: 6,
    expiresAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
    photos: [
      { id: 'p3', url: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80', sortOrder: 0 }
    ],
    category: MOCK_CATEGORIES[1],
    shop: {
      id: 's-3',
      name: 'Bistrot La Casbah',
      address: '8 Rue Larbi Ben M\'hidi, Alger',
      latitude: 36.7740,
      longitude: 3.0560,
      averageRating: 4.9,
      salesCount: 230,
    }
  },
  {
    id: 'offer-4',
    merchantId: 'm-4',
    shopId: 's-4',
    categoryId: '4',
    name: 'Pack Épicerie & Produits Laitiers',
    description: 'Yaourts de qualité, fromage frais et biscuits proches de la date recommandée. Parfaitement sains à consommer.',
    originalPrice: 950,
    discountedPrice: 380,
    discountPercent: 60,
    quantityAvailable: 5,
    quantityInitial: 10,
    expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    productExpiryDate: new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString(),
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
    photos: [
      { id: 'p4', url: 'https://images.unsplash.com/photo-1578916171728-46686eac8d58?auto=format&fit=crop&w=800&q=80', sortOrder: 0 }
    ],
    category: MOCK_CATEGORIES[3],
    shop: {
      id: 's-4',
      name: 'Superette El Amel',
      address: '42 Avenue Colonel Amirouche, Alger',
      latitude: 36.7690,
      longitude: 3.0540,
      averageRating: 4.4,
      salesCount: 65,
    }
  }
];

export const CatalogueApi = {
  // GET /api/categories
  async getCategories(): Promise<Category[]> {
    try {
      const json = await getJson<{ data: Category[] }>(
        '/api/categories',
        'Impossible de charger les catégories.',
      );
      return json.data;
    } catch (error) {
      if (USE_MOCKS) return MOCK_CATEGORIES;
      throw error;
    }
  },

  // GET /api/offers
  async getOffers(params: OfferFilterParams = {}): Promise<PaginatedResponse<Offer>> {
    try {
      const query = new URLSearchParams();
      if (params.q) query.append('q', params.q);
      if (params.category) query.append('category', params.category);
      if (params.minPrice) query.append('minPrice', params.minPrice.toString());
      if (params.maxPrice) query.append('maxPrice', params.maxPrice.toString());
      if (params.minDiscount) query.append('minDiscount', params.minDiscount.toString());
      if (params.available !== undefined) query.append('available', params.available.toString());
      if (params.lat) query.append('lat', params.lat.toString());
      if (params.lng) query.append('lng', params.lng.toString());
      if (params.radius) query.append('radius', params.radius.toString());
      if (params.sort) query.append('sort', params.sort);
      if (params.page) query.append('page', params.page.toString());
      if (params.limit) query.append('limit', params.limit.toString());

      return withResolvedPhotoPage(
        await getJson<PaginatedResponse<Offer>>(
          `/api/offers?${query.toString()}`,
          'Impossible de charger les offres.',
        ),
      );
    } catch (error) {
      if (!USE_MOCKS) throw error;

      // Mock filter in memory
      let filtered = [...MOCK_OFFERS];
      if (params.q) {
        const q = params.q.toLowerCase();
        filtered = filtered.filter(o => o.name.toLowerCase().includes(q) || o.description.toLowerCase().includes(q));
      }
      if (params.category) {
        filtered = filtered.filter(o => o.category.slug === params.category);
      }
      if (params.minPrice) {
        filtered = filtered.filter(o => o.discountedPrice >= params.minPrice!);
      }
      if (params.maxPrice) {
        filtered = filtered.filter(o => o.discountedPrice <= params.maxPrice!);
      }
      if (params.minDiscount) {
        filtered = filtered.filter(o => o.discountPercent >= params.minDiscount!);
      }
      return {
        data: filtered,
        pagination: {
          page: params.page || 1,
          limit: params.limit || 20,
          total: filtered.length,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        }
      };
    }
  },

  // GET /api/offers/:id
  async getOfferById(id: string): Promise<Offer | null> {
    try {
      const res = await fetch(`/api/offers/${encodeURIComponent(id)}`);
      if (res.status === 404) return null;
      if (!res.ok) {
        await throwHttpError(res, 'Impossible de charger cette offre.');
      }
      const json = await res.json();
      return withResolvedPhotos(json.data as Offer);
    } catch (error) {
      if (!USE_MOCKS) throw error;
      return MOCK_OFFERS.find(o => o.id === id) ?? null;
    }
  },

  // GET /api/offers/mine
  async getMyOffers(): Promise<PaginatedResponse<Offer>> {
    const res = await authFetch('/api/offers/mine');
    if (!res.ok) {
      await throwHttpError(res, 'Impossible de charger vos offres.');
    }
    return withResolvedPhotoPage(
      (await res.json()) as PaginatedResponse<Offer>,
    );
  },

  /**
   * GET /api/offers/mine à travers toutes les pages (max 100/page).
   * Utilisé par la page d'édition : contrairement au détail public, cette
   * route marchande renvoie aussi les offres DRAFT/PENDING/HIDDEN.
   */
  async getMyOfferById(id: string): Promise<Offer | null> {
    const limit = 100;
    let page = 1;
    let hasNext = true;

    while (hasNext && page <= 100) {
      const res = await authFetch(`/api/offers/mine?limit=${limit}&page=${page}`);
      if (!res.ok) {
        await throwHttpError(res, 'Impossible de charger vos offres.');
      }
      const json = (await res.json()) as PaginatedResponse<Offer>;
      const found = json.data.find((offer) => offer.id === id);
      if (found) return withResolvedPhotos(found);

      hasNext = Boolean(json.pagination?.hasNext);
      page += 1;
    }

    return null;
  },

  // POST /api/offers
  async createOffer(data: any): Promise<Offer> {
    const res = await authFetch('/api/offers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      await throwHttpError(res, 'Impossible de créer l’offre.');
    }
    const json = await res.json();
    return withResolvedPhotos(json.data);
  },

  // PATCH /api/offers/:id
  async updateOffer(id: string, data: any): Promise<Offer> {
    const res = await authFetch(`/api/offers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      await throwHttpError(res, 'Impossible de mettre à jour l’offre.');
    }
    const json = await res.json();
    return withResolvedPhotos(json.data);
  },

  // DELETE /api/offers/:id
  async deleteOffer(id: string): Promise<void> {
    const res = await authFetch(`/api/offers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      await throwHttpError(res, 'Impossible de supprimer l’offre.');
    }
  },

  // POST /api/offers/:id/photos
  async uploadPhotos(id: string, files: File[]): Promise<any> {
    const formData = new FormData();
    files.forEach(f => formData.append('photos', f));
    const res = await authFetch(`/api/offers/${encodeURIComponent(id)}/photos`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      await throwHttpError(res, 'Impossible d’envoyer les photos.');
    }
    return await res.json();
  },

  // GET /api/merchant/dashboard
  async getMerchantDashboard(): Promise<MerchantDashboardData> {
    const res = await authFetch('/api/merchant/dashboard');
    if (!res.ok) {
      await throwHttpError(res, 'Impossible de charger le tableau de bord.');
    }
    const json = await res.json();
    const dashboard = json.data as MerchantDashboardData;
    return {
      ...dashboard,
      recentOffers: (dashboard?.recentOffers ?? []).map((offer) => ({
        ...offer,
        thumbnailUrl: resolveMediaUrl(offer.thumbnailUrl) ?? null,
      })),
    };
  },

  // POST /api/offers/:id/date-photo
  async uploadDatePhoto(id: string, file: File): Promise<{ datePhotoUrl: string }> {
    const formData = new FormData();
    formData.append('photo', file);
    const res = await authFetch(`/api/offers/${encodeURIComponent(id)}/date-photo`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      await throwHttpError(res, 'Impossible d’envoyer la photo de date.');
    }
    const json = await res.json();
    return {
      ...json.data,
      datePhotoUrl: resolveMediaUrl(json.data?.datePhotoUrl) ?? json.data?.datePhotoUrl,
    };
  },

  // POST /api/offers/:id/submit
  async submitOffer(id: string): Promise<Offer> {
    const res = await authFetch(`/api/offers/${encodeURIComponent(id)}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!res.ok) {
      await throwHttpError(res, 'Impossible de soumettre l’offre.');
    }
    const json = await res.json();
    return withResolvedPhotos(json.data);
  },

  // POST /api/offers/:id/withdraw
  async withdrawOffer(id: string): Promise<Offer> {
    const res = await authFetch(`/api/offers/${encodeURIComponent(id)}/withdraw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!res.ok) {
      await throwHttpError(res, 'Impossible de retirer l’offre.');
    }
    const json = await res.json();
    return withResolvedPhotos(json.data);
  },

  // POST /api/offers/:id/stock-adjustment
  async adjustStock(
    id: string,
    payload: { quantityDelta?: number; newQuantity?: number; reason?: string },
  ): Promise<Offer> {
    const res = await authFetch(`/api/offers/${encodeURIComponent(id)}/stock-adjustment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      await throwHttpError(res, 'Impossible d’ajuster le stock.');
    }
    const json = await res.json();
    return withResolvedPhotos(json.data);
  }
};
