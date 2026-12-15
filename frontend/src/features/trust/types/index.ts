export type VerificationStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export type ReportReason =
  | 'EXPIRED_PRODUCT'
  | 'SPOILED_FOOD'
  | 'SHOP_CLOSED'
  | 'WRONG_QUANTITY'
  | 'HYGIENE_ISSUE'
  | 'MISLEADING_OFFER'
  | 'OTHER';

export type ReportStatus = 'OPEN' | 'RESOLVED' | 'DISMISSED' | 'ARCHIVED';

export type DateCheckResult = 'PENDING' | 'MATCH' | 'MISMATCH' | 'UNCERTAIN' | 'EXPIRED_DATE';
export type DateCheckStatus = 'PENDING' | 'AUTO_DECIDED' | 'MANUAL_REVIEW' | 'APPROVED' | 'REJECTED';

export interface ReviewItem {
  id: string;
  reservationId?: string;
  customerId?: string;
  customerName?: string | null;
  displayName?: string;
  shopId?: string;
  offerId?: string | null;
  rating: number;
  comment?: string | null;
  createdAt: string;
}

export interface ReviewSummary {
  shopId: string;
  /** Présent quand le résumé est limité à un article précis. */
  offerId?: string;
  averageRating: number;
  totalReviews: number;
}

export interface EligibilityState {
  shopId: string;
  /** Présent quand l’éligibilité a été demandée pour un article précis. */
  reservationId?: string;
  /** Présent quand l’éligibilité a été demandée pour un produit précis. */
  offerId?: string;
  hasPickedUp: boolean;
  canReview: boolean;
  canReport: boolean;
  alreadyReported: boolean;
  eligibleReservationIds: string[];
  /** Articles (réservations) de cette boutique déjà commentés. */
  reviewedReservationIds?: string[];
}

export interface ShopDocumentItem {
  id?: string;
  type: 'COMMERCIAL_REGISTER' | 'TAX_ID' | 'STOREFRONT' | string;
  filename?: string;
  originalName?: string;
  mimeType?: string;
  fileUrl: string;
  status?: string;
}

export interface MerchantDossier {
  id: string;
  shopId: string;
  userId: string;
  shopName: string;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string | null;
  documents: ShopDocumentItem[];
  documentsCount: number;
  status: VerificationStatus;
  rejectionReason?: string | null;
  suspendedAt?: string | null;
  suspensionReason?: string | null;
  isSuspended?: boolean;
  distinctReportsCount: number;
  suspensionThreshold: number;
  createdAt: string;
}

export interface SanctionItem {
  id: string;
  targetType: string;
  targetId: string;
  type: string;
  reason: string;
  automatic: boolean;
  reportCount?: number | null;
  issuedBy: string;
  active: boolean;
  createdAt: string;
}

export interface ReportItem {
  id: string;
  shopId: string;
  shopName?: string;
  shopStatus?: string;
  offerId?: string | null;
  reservationId?: string | null;
  reporterId: string;
  reporterName?: string | null;
  reporterEmail?: string | null;
  reason: ReportReason;
  description: string;
  photoUrl?: string | null;
  status: ReportStatus;
  resolutionNote?: string | null;
  resolvedAt?: string | null;
  distinctReportsCount: number;
  suspensionThreshold: number;
  createdAt: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface DateCheckItem {
  id: string;
  offerId: string;
  shopId: string;
  title?: string | null;
  typedDate: string;
  photoUrl: string;
  extractedDate?: string | null;
  rawOcrText?: string | null;
  confidence?: number | null;
  result: DateCheckResult;
  status: DateCheckStatus;
  decisionNote?: string | null;
  createdAt: string;
}

export interface ModerationLogItem {
  id: string;
  actorId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
  metadata?: unknown;
  createdAt: string;
}

export interface AdminAuditLogFilters {
  action?: string;
  actorId?: string;
  targetType?: string;
  targetId?: string;
  q?: string;
  from?: string;
  to?: string;
}

export interface AdminAuditLogsQuery extends AdminAuditLogFilters {
  page?: number;
  limit?: number;
}

export interface AdminAuditLogsData {
  logs: ModerationLogItem[];
  pagination: PaginationMeta;
}

export interface MerchantDetailsData {
  merchant: MerchantDossier;
  rating: ReviewSummary;
  reports: ReportItem[];
  sanctions: SanctionItem[];
  logs: ModerationLogItem[];
}

export interface ManagedUserItem {
  userId: string;
  role: 'CUSTOMER' | 'MERCHANT' | 'ADMIN' | string;
  shopId?: string | null;
  name: string;
  email?: string | null;
  status: string;
  activeSanction?: SanctionItem | null;
}

export interface MerchantReviewsData {
  shopId: string;
  reviews: ReviewItem[];
  summary: ReviewSummary;
  breakdown: Array<{ stars: number; count: number }>;
}

export interface AdminDashboardData {
  kpis: {
    pendingMerchants: number;
    approvedMerchants: number;
    suspendedMerchants: number;
    openReports: number;
    manualDateChecks: number;
    totalReviews: number;
    suspensionThreshold: number;
  };
  shopReportCounts: Array<{ shopId: string; distinctReportsCount: number }>;
  recentLogs: ModerationLogItem[];
}
