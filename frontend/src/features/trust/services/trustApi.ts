import {
  AdminAuditLogsData,
  AdminAuditLogsQuery,
  AdminDashboardData,
  DateCheckItem,
  EligibilityState,
  ManagedUserItem,
  MerchantDetailsData,
  MerchantDossier,
  MerchantReviewsData,
  PaginationMeta,
  ReportItem,
  ReportReason,
  ReviewItem,
  ReviewSummary,
  ShopDocumentItem,
} from '../types';
import { authFetch, getAccessToken, hasAuthSession } from './adminAuth';

// Base relative par défaut : les appels passent par le proxy Vite
// (/api/reviews, /api/admin… -> MS4). Un `localhost:3004` codé en dur
// cassait l'usage sur téléphone (localhost = le téléphone lui-même, MS4
// injoignable) alors que le site est ouvert via l'IP du PC sur le Wi-Fi.
const TRUST_API_BASE = (
  import.meta.env.VITE_TRUST_API_URL || ''
).replace(/\/$/, '');

export { hasAuthSession } from './adminAuth';

export function getAuthToken(): string | null {
  return getAccessToken();
}

async function requestJson<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  }

  const res = await authFetch(`${TRUST_API_BASE}${path}`, {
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

export const TrustApi = {
  async getShopReviews(
    shopId: string,
    offerId?: string
  ): Promise<{
    reviews: ReviewItem[];
    summary: ReviewSummary;
  }> {
    // Page article : offerId restreint aux avis de ce produit uniquement
    // (pas les avis des autres articles du même commerçant).
    const params = new URLSearchParams({ shopId });
    if (offerId) params.set('offerId', offerId);
    return requestJson(`/api/reviews?${params.toString()}`);
  },

  async getMyReviews(): Promise<{ reviews: ReviewItem[] }> {
    return requestJson('/api/reviews/mine');
  },

  async getMyReports(): Promise<{ reports: ReportItem[] }> {
    return requestJson('/api/reports/mine');
  },

  async getMerchantReceivedReviews(): Promise<MerchantReviewsData> {
    return requestJson('/api/reviews/merchant/mine');
  },

  async checkEligibility(
    shopId: string,
    reservationId?: string,
    offerId?: string
  ): Promise<EligibilityState> {
    if (!hasAuthSession()) {
      return {
        shopId,
        reservationId,
        offerId,
        hasPickedUp: false,
        canReview: false,
        canReport: false,
        alreadyReported: false,
        eligibleReservationIds: [],
        reviewedReservationIds: [],
      };
    }
    // reservationId/offerId scope l’éligibilité à l’article ouvert : un avis
    // par article pris, pas un avis global pour toute la boutique.
    const params = new URLSearchParams({ shopId });
    if (reservationId) params.set('reservationId', reservationId);
    if (offerId) params.set('offerId', offerId);
    return requestJson(`/api/reviews/eligibility?${params.toString()}`);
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
    return requestJson('/api/admin/dashboard');
  },

  async listAdminLogs(params: AdminAuditLogsQuery = {}): Promise<AdminAuditLogsData> {
    const query = new URLSearchParams();
    query.set('page', String(params.page ?? 1));
    query.set('limit', String(params.limit ?? 20));
    (['action', 'actorId', 'targetType', 'targetId', 'q', 'from', 'to'] as const).forEach(
      (key) => {
        const value = params[key]?.trim();
        if (value) query.set(key, value);
      }
    );
    return requestJson(`/api/admin/logs?${query.toString()}`);
  },

  async listAdminMerchants(status = 'all'): Promise<{ merchants: MerchantDossier[] }> {
    return requestJson(`/api/admin/merchants?status=${encodeURIComponent(status)}`);
  },

  async getMerchantDetails(shopId: string): Promise<MerchantDetailsData> {
    return requestJson(`/api/admin/merchants/${encodeURIComponent(shopId)}`);
  },

  async getMerchantDocuments(shopId: string): Promise<{ documents: ShopDocumentItem[] }> {
    return requestJson(`/api/admin/merchants/${encodeURIComponent(shopId)}/documents`);
  },

  async downloadMerchantDocument(
    shopId: string,
    filename: string
  ): Promise<{ blob: Blob; filename: string }> {
    const res = await authFetch(
      `${TRUST_API_BASE}/api/admin/merchants/${encodeURIComponent(shopId)}/documents/${encodeURIComponent(filename)}`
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
    return requestJson('/api/admin/offers');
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
    return requestJson('/api/admin/users');
  },

  async listAdminReports(
    params: { status?: string; page?: number; limit?: number } = {}
  ): Promise<{ reports: ReportItem[]; pagination: PaginationMeta }> {
    const query = new URLSearchParams();
    query.set('status', params.status ?? 'all');
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    return requestJson(`/api/admin/reports?${query.toString()}`);
  },

  async getReportEvidence(photoUrl: string): Promise<Blob> {
    const url = photoUrl.startsWith('http')
      ? photoUrl
      : `${TRUST_API_BASE}${photoUrl.startsWith('/') ? '' : '/'}${photoUrl}`;
    const res = await authFetch(url);

    if (!res.ok) {
      let errMsg =
        res.status === 403
          ? 'Accès à la preuve refusé.'
          : res.status === 404
            ? 'Preuve introuvable.'
            : `Erreur HTTP ${res.status}`;
      try {
        const payload = await res.json();
        errMsg = payload?.error?.message || errMsg;
      } catch {
        // ignore non-JSON body
      }
      throw new Error(errMsg);
    }

    return res.blob();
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
    return requestJson('/api/admin/reviews');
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
    return requestJson(`/api/admin/date-checks?status=${encodeURIComponent(status)}`);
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
