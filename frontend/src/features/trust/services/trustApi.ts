import {
  AdminDashboardData,
  DateCheckItem,
  EligibilityState,
  ManagedUserItem,
  MerchantDetailsData,
  MerchantDossier,
  MerchantReviewsData,
  ReportItem,
  ReportReason,
  ReviewItem,
  ReviewSummary,
  ShopDocumentItem,
} from '../types';

const TRUST_API_BASE =
  import.meta.env.VITE_TRUST_API_URL || 'http://localhost:3004';

export function getAuthToken(): string | null {
  return (
    localStorage.getItem('accessToken') ||
    localStorage.getItem('forsa_access_token') ||
    localStorage.getItem('token')
  );
}

async function requestJson<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${TRUST_API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let errMsg = `Erreur HTTP ${res.status}`;
    try {
      const payload = await res.json();
      errMsg = payload?.error?.message || errMsg;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(errMsg);
  }

  return res.json() as Promise<T>;
}

const mockMerchants: MerchantDossier[] = [
  {
    id: 'vr-1',
    shopId: 'shop-pending-1',
    userId: 'merchant-user-1',
    shopName: 'Pâtisserie Fleur d’Oranger',
    address: '18 Rue Ben M’hidi, Boumerdès',
    latitude: 36.7592,
    longitude: 3.4741,
    phone: '+213550112233',
    documentsCount: 3,
    documents: [
      {
        type: 'COMMERCIAL_REGISTER',
        filename: 'rc-fleur.pdf',
        originalName: 'Registre_Commerce_Fleur.pdf',
        fileUrl: '/api/shops/shop-pending-1/documents/rc-fleur.pdf',
      },
      {
        type: 'TAX_ID',
        filename: 'nif-fleur.pdf',
        originalName: 'NIF_Fleur.pdf',
        fileUrl: '/api/shops/shop-pending-1/documents/nif-fleur.pdf',
      },
      {
        type: 'STOREFRONT',
        filename: 'facade-fleur.jpg',
        originalName: 'Devanture_Fleur.jpg',
        fileUrl: '/api/shops/shop-pending-1/documents/facade-fleur.jpg',
      },
    ],
    status: 'PENDING',
    distinctReportsCount: 0,
    suspensionThreshold: 5,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'vr-2',
    shopId: 'shop-demo-threshold',
    userId: 'merchant-demo-threshold',
    shopName: 'Épicerie El Amal (Démo Seuil 5)',
    address: '5 Avenue de l’Indépendance, Boumerdès',
    latitude: 36.761,
    longitude: 3.479,
    phone: '+213559998877',
    documentsCount: 3,
    documents: [],
    status: 'APPROVED',
    distinctReportsCount: 4,
    suspensionThreshold: 5,
    createdAt: new Date().toISOString(),
  },
];

const mockReports: ReportItem[] = [
  {
    id: 'rep-1',
    shopId: 'shop-demo-threshold',
    shopName: 'Épicerie El Amal (Démo Seuil 5)',
    shopStatus: 'APPROVED',
    reporterId: 'cust-1',
    reporterName: 'Karim Benali',
    reason: 'EXPIRED_PRODUCT',
    description: 'Yaourts trouvés avec date dépassée de 2 jours lors du retrait.',
    status: 'OPEN',
    distinctReportsCount: 4,
    suspensionThreshold: 5,
    createdAt: new Date().toISOString(),
  },
];

const mockDateChecks: DateCheckItem[] = [
  {
    id: 'dc-1',
    offerId: 'offer-ocr-manual-1',
    shopId: 's-1',
    title: 'Lot Yaourts Nature x6',
    typedDate: '2026-12-10',
    photoUrl: 'https://images.unsplash.com/photo-1563636619-e9143da7973b?auto=format&fit=crop&w=600&q=80',
    extractedDate: '2026-12-18',
    rawOcrText: 'EXP 1?/12/2026',
    confidence: 0.54,
    result: 'UNCERTAIN',
    status: 'MANUAL_REVIEW',
    createdAt: new Date().toISOString(),
  },
];

const mockReviews: ReviewItem[] = [
  {
    id: 'rev-1',
    reservationId: 'res-s1-seed',
    customerId: 'cust-demo-1',
    customerName: 'Karim Benali',
    shopId: 's-1',
    rating: 5,
    comment: 'Viennoiseries encore tièdes et accueil très chaleureux !',
    createdAt: new Date().toISOString(),
  },
];

export const TrustApi = {
  async getShopReviews(shopId: string): Promise<{
    reviews: ReviewItem[];
    summary: ReviewSummary;
  }> {
    try {
      return await requestJson(`/api/reviews?shopId=${encodeURIComponent(shopId)}`);
    } catch {
      const filtered = mockReviews.filter((r) => r.shopId === shopId || shopId === 's-1');
      const avg =
        filtered.length > 0
          ? Number((filtered.reduce((a, b) => a + b.rating, 0) / filtered.length).toFixed(2))
          : 0;
      return {
        reviews: filtered,
        summary: { shopId, averageRating: avg, totalReviews: filtered.length },
      };
    }
  },

  async getMyReviews(): Promise<{ reviews: ReviewItem[] }> {
    try {
      return await requestJson('/api/reviews/mine');
    } catch {
      return { reviews: mockReviews };
    }
  },

  async getMyReports(): Promise<{ reports: ReportItem[] }> {
    try {
      return await requestJson('/api/reports/mine');
    } catch {
      return { reports: mockReports };
    }
  },

  async getMerchantReceivedReviews(): Promise<MerchantReviewsData> {
    try {
      return await requestJson('/api/reviews/merchant/mine');
    } catch {
      const avg =
        mockReviews.length > 0
          ? Number((mockReviews.reduce((a, b) => a + b.rating, 0) / mockReviews.length).toFixed(2))
          : 0;
      return {
        shopId: 's-1',
        reviews: mockReviews,
        summary: { shopId: 's-1', averageRating: avg, totalReviews: mockReviews.length },
        breakdown: [5, 4, 3, 2, 1].map((stars) => ({
          stars,
          count: mockReviews.filter((r) => r.rating === stars).length,
        })),
      };
    }
  },

  async checkEligibility(shopId: string): Promise<EligibilityState> {
    if (!getAuthToken()) {
      return {
        shopId,
        hasPickedUp: false,
        canReview: false,
        canReport: false,
        alreadyReported: false,
        eligibleReservationIds: [],
      };
    }
    try {
      return await requestJson(
        `/api/reviews/eligibility?shopId=${encodeURIComponent(shopId)}`
      );
    } catch {
      return {
        shopId,
        hasPickedUp: false,
        canReview: false,
        canReport: false,
        alreadyReported: false,
        eligibleReservationIds: [],
      };
    }
  },

  async createReview(payload: {
    shopId: string;
    offerId?: string;
    reservationId?: string;
    rating: number;
    comment?: string;
  }): Promise<{ review: ReviewItem; summary: ReviewSummary }> {
    return requestJson('/api/reviews', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async createReport(payload: {
    shopId: string;
    offerId?: string;
    reservationId?: string;
    reason: ReportReason;
    description: string;
    photo?: File | null;
  }): Promise<{
    report: ReportItem;
    distinctReportsCount: number;
    merchantAutoSuspended: boolean;
  }> {
    const formData = new FormData();
    formData.append('shopId', payload.shopId);
    if (payload.offerId) formData.append('offerId', payload.offerId);
    if (payload.reservationId) formData.append('reservationId', payload.reservationId);
    formData.append('reason', payload.reason);
    formData.append('description', payload.description);
    if (payload.photo) formData.append('photo', payload.photo);

    return requestJson('/api/reports', {
      method: 'POST',
      body: formData,
    });
  },

  async getAdminDashboard(): Promise<AdminDashboardData> {
    try {
      return await requestJson('/api/admin/dashboard');
    } catch {
      return {
        kpis: {
          pendingMerchants: mockMerchants.filter((m) => m.status === 'PENDING').length,
          approvedMerchants: mockMerchants.filter((m) => m.status === 'APPROVED').length,
          suspendedMerchants: mockMerchants.filter((m) => m.status === 'SUSPENDED').length,
          openReports: mockReports.filter((r) => r.status === 'OPEN').length,
          manualDateChecks: mockDateChecks.filter((d) => d.status === 'MANUAL_REVIEW').length,
          totalReviews: mockReviews.length,
          suspensionThreshold: 5,
        },
        shopReportCounts: [{ shopId: 'shop-demo-threshold', distinctReportsCount: 4 }],
        recentLogs: [],
      };
    }
  },

  async listAdminMerchants(status = 'all'): Promise<{ merchants: MerchantDossier[] }> {
    try {
      return await requestJson(`/api/admin/merchants?status=${encodeURIComponent(status)}`);
    } catch {
      const normalized = status.toUpperCase();
      return {
        merchants:
          normalized === 'ALL'
            ? mockMerchants
            : mockMerchants.filter((m) => m.status === normalized),
      };
    }
  },

  async getMerchantDetails(shopId: string): Promise<MerchantDetailsData> {
    try {
      return await requestJson(`/api/admin/merchants/${encodeURIComponent(shopId)}`);
    } catch {
      const merchant = mockMerchants.find((m) => m.shopId === shopId) || mockMerchants[0];
      return {
        merchant,
        rating: { shopId: merchant.shopId, averageRating: 4.5, totalReviews: 1 },
        reports: mockReports.filter((r) => r.shopId === merchant.shopId),
        sanctions: [],
        logs: [],
      };
    }
  },

  async getMerchantDocuments(shopId: string): Promise<{ documents: ShopDocumentItem[] }> {
    try {
      return await requestJson(`/api/admin/merchants/${encodeURIComponent(shopId)}/documents`);
    } catch {
      const m = mockMerchants.find((item) => item.shopId === shopId);
      return { documents: m?.documents ?? [] };
    }
  },

  async downloadMerchantDocument(
    shopId: string,
    filename: string
  ): Promise<{ blob: Blob; filename: string }> {
    const token = getAuthToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(
      `${TRUST_API_BASE}/api/admin/merchants/${encodeURIComponent(shopId)}/documents/${encodeURIComponent(filename)}`,
      { headers }
    );

    if (!res.ok) {
      let errMsg = `Erreur HTTP ${res.status}`;
      try {
        const payload = await res.json();
        errMsg = payload?.error?.message || errMsg;
      } catch {
        // ignore non-JSON body
      }
      throw new Error(errMsg);
    }

    const disposition = res.headers.get('Content-Disposition') || '';
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
    let resolvedName = filename;
    if (match?.[1]) {
      try {
        resolvedName = decodeURIComponent(match[1]);
      } catch {
        resolvedName = match[1];
      }
    }

    return { blob: await res.blob(), filename: resolvedName };
  },

  async approveMerchant(shopId: string): Promise<{ merchant: MerchantDossier }> {
    return requestJson(`/api/admin/merchants/${encodeURIComponent(shopId)}/approve`, {
      method: 'POST',
    });
  },

  async rejectMerchant(shopId: string, reason: string): Promise<{ merchant: MerchantDossier }> {
    return requestJson(`/api/admin/merchants/${encodeURIComponent(shopId)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async listAdminOffers(): Promise<{ offers: DateCheckItem[] }> {
    try {
      return await requestJson('/api/admin/offers');
    } catch {
      return { offers: mockDateChecks };
    }
  },

  async moderateOffer(
    offerId: string,
    action: 'APPROVE' | 'REJECT',
    reason?: string
  ): Promise<void> {
    await requestJson(`/api/admin/offers/${encodeURIComponent(offerId)}/moderate`, {
      method: 'POST',
      body: JSON.stringify({ action, reason }),
    });
  },

  async listAdminUsers(): Promise<{ users: ManagedUserItem[] }> {
    try {
      return await requestJson('/api/admin/users');
    } catch {
      return {
        users: mockMerchants.map((m) => ({
          userId: m.userId,
          role: 'MERCHANT',
          shopId: m.shopId,
          name: m.shopName,
          status: m.status,
          activeSanction: null,
        })),
      };
    }
  },

  async listAdminReports(status = 'all'): Promise<{ reports: ReportItem[] }> {
    try {
      return await requestJson(`/api/admin/reports?status=${encodeURIComponent(status)}`);
    } catch {
      return { reports: mockReports };
    }
  },

  async resolveReport(
    reportId: string,
    status: 'RESOLVED' | 'DISMISSED',
    resolutionNote?: string
  ): Promise<{ report: ReportItem }> {
    return requestJson(`/api/admin/reports/${encodeURIComponent(reportId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ status, resolutionNote }),
    });
  },

  async listAdminReviews(): Promise<{ reviews: ReviewItem[] }> {
    try {
      return await requestJson('/api/admin/reviews');
    } catch {
      return { reviews: mockReviews };
    }
  },

  async deleteAdminReview(reviewId: string, reason?: string): Promise<void> {
    await requestJson(`/api/admin/reviews/${encodeURIComponent(reviewId)}`, {
      method: 'DELETE',
      body: JSON.stringify({ reason }),
    });
  },

  async suspendAccount(id: string, reason: string): Promise<void> {
    await requestJson(`/api/admin/accounts/${encodeURIComponent(id)}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async reactivateAccount(id: string): Promise<void> {
    await requestJson(`/api/admin/accounts/${encodeURIComponent(id)}/reactivate`, {
      method: 'POST',
    });
  },

  async listDateChecks(status = 'manual'): Promise<{ dateChecks: DateCheckItem[] }> {
    try {
      return await requestJson(`/api/admin/date-checks?status=${encodeURIComponent(status)}`);
    } catch {
      return { dateChecks: mockDateChecks };
    }
  },

  async decideDateCheck(
    id: string,
    decision: 'APPROVE' | 'REJECT',
    note?: string
  ): Promise<{ dateCheck: DateCheckItem }> {
    return requestJson(`/api/admin/date-checks/${encodeURIComponent(id)}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, note }),
    });
  },
};
