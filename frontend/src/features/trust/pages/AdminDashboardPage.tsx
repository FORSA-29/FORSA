import React, { useEffect, useRef, useState } from 'react';
import {
  ShieldAlert,
  Store,
  FileText,
  ScanText,
  CheckCircle2,
  XCircle,
  Ban,
  RotateCcw,
  Eye,
  History,
  X,
  Users,
  PackageCheck,
  MessageSquareWarning,
  Trash2,
  Star,
  Info,
  ImageOff,
  LogOut,
  MapPin,
  Phone,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { ForsaMark } from '../components/ForsaMark';
import { logoutAdmin } from '../services/adminAuth';
import { TrustApi } from '../services/trustApi';
import { resolveMediaUrl } from '../../../utils/urls';
import {
  AdminDashboardData,
  DateCheckItem,
  ManagedUserItem,
  MerchantDetailsData,
  MerchantDossier,
  ModerationLogItem,
  PaginationMeta,
  ReportItem,
  ReviewItem,
  ShopDocumentItem,
} from '../types';

type AdminTab = 'merchants' | 'offers' | 'users' | 'reports' | 'reviews' | 'ocr' | 'logs';

type ReportStatusFilter = 'all' | 'OPEN' | 'RESOLVED' | 'DISMISSED' | 'ARCHIVED';

const REPORT_PAGE_SIZE = 20;

const REPORT_STATUS_FILTERS: Array<{ id: ReportStatusFilter; label: string }> = [
  { id: 'all', label: 'Tous' },
  { id: 'OPEN', label: 'Ouverts' },
  { id: 'RESOLVED', label: 'Résolus' },
  { id: 'DISMISSED', label: 'Classés' },
  { id: 'ARCHIVED', label: 'Archivés' },
];

const BTN_PRIMARY =
  'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0B2C25] px-3.5 text-[13px] font-semibold text-white transition hover:bg-[#1E332C] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_SOFT =
  'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#0B2C25]/15 bg-white px-3.5 text-[13px] font-semibold text-[#0B2C25] transition hover:bg-[#F6F1E7] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_DANGER_SOFT =
  'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#EFC9BE] bg-[#FDF1ED] px-3.5 text-[13px] font-semibold text-[#94483A] transition hover:bg-[#FAE3DB] disabled:cursor-not-allowed disabled:opacity-60';
const TH_CLASS =
  'px-4 py-3 text-left text-[11px] font-bold uppercase tracking-[0.08em] text-[#78847F]';
const TD_CLASS = 'px-4 py-4 align-top text-sm text-[#0B2C25]';
const TABLE_PANEL_CLASS =
  'mt-4 overflow-hidden rounded-[20px] border border-[#0B2C25]/10 bg-white';

const reportReasonLabel = (reason: string): string => {
  switch (reason) {
    case 'EXPIRED_PRODUCT':
      return 'Produit périmé';
    case 'SPOILED_FOOD':
      return 'Produit avarié';
    case 'WRONG_QUANTITY':
      return 'Quantité incorrecte';
    case 'HYGIENE_ISSUE':
      return 'Problème d’hygiène';
    case 'MISLEADING_OFFER':
      return 'Offre trompeuse';
    case 'SHOP_CLOSED':
      return 'Boutique fermée';
    case 'OTHER':
      return 'Autre motif';
    default:
      return reason;
  }
};

const OcrThumb: React.FC<{ src?: string | null; alt: string }> = ({ src, alt }) => {
  const [failed, setFailed] = useState(false);
  // MS4 proxifie les photos de date MS2 : URL absolue `localhost` à ramener
  // sur l'origine courante pour rester lisible depuis un téléphone.
  const resolvedSrc = resolveMediaUrl(src);
  if (!resolvedSrc || failed) {
    return (
      <div className="flex h-20 w-28 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#0B2C25]/20 bg-[#F8F4EC] text-[#78847F]">
        <ImageOff className="h-5 w-5" />
        <span className="px-2 text-center text-[10px] font-semibold leading-tight">
          Photo illisible
        </span>
      </div>
    );
  }
  return (
    <img
      src={resolvedSrc}
      alt={alt}
      onError={() => setFailed(true)}
      className="h-20 w-28 shrink-0 rounded-xl border border-[#0B2C25]/10 object-cover"
    />
  );
};

type ReportEvidenceState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; url: string };

type ReportDecision = {
  report: ReportItem;
  status: 'RESOLVED' | 'DISMISSED';
};

type ActionConfirmation = {
  key: string;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  tone: 'primary' | 'danger';
  onConfirm: () => void;
};

const actionKeys = {
  merchantApprove: (shopId: string) => `merchant-approve:${shopId}`,
  merchantReject: (shopId: string) => `merchant-reject:${shopId}`,
  merchantSuspend: (shopId: string) => `merchant-suspend:${shopId}`,
  userSuspend: (targetId: string) => `user-suspend:${targetId}`,
  reportResolve: (reportId: string) => `report-resolve:${reportId}`,
  reportDismiss: (reportId: string) => `report-dismiss:${reportId}`,
  reviewDelete: (reviewId: string) => `review-delete:${reviewId}`,
  offerApprove: (offerId: string) => `offer-approve:${offerId}`,
  offerReject: (offerId: string) => `offer-reject:${offerId}`,
  ocrApprove: (checkId: string) => `ocr-approve:${checkId}`,
  ocrReject: (checkId: string) => `ocr-reject:${checkId}`,
};

const actionGroups = {
  merchantDecision: (shopId: string) => `merchant-decision:${shopId}`,
  reportDecision: (reportId: string) => `report-decision:${reportId}`,
  offerDecision: (offerId: string) => `offer-decision:${offerId}`,
  ocrDecision: (checkId: string) => `ocr-decision:${checkId}`,
};

const isMerchantSuspended = (merchant: MerchantDossier) =>
  Boolean(merchant.suspendedAt || merchant.status === 'SUSPENDED');

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const getFocusableElements = (container: HTMLElement | null): HTMLElement[] =>
  container
    ? Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => element.getAttribute('aria-hidden') !== 'true'
      )
    : [];

type SectionLoadState = {
  loading: boolean;
  error: string | null;
};

const AUDIT_PAGE_SIZE = 20;

const AUDIT_ACTION_SUGGESTIONS = [
  'MERCHANT_APPROVED',
  'MERCHANT_REJECTED',
  'MERCHANT_SUSPENDED',
  'MERCHANT_REACTIVATED',
  'REPORT_RESOLVED',
  'REPORT_DISMISSED',
  'REVIEW_REMOVED',
  'OCR_APPROVED',
  'OCR_REJECTED',
  'ACCOUNT_SUSPENDED',
  'ACCOUNT_REACTIVATED',
];

const AUDIT_TARGET_TYPE_SUGGESTIONS = ['SHOP', 'REPORT', 'DATE_CHECK', 'REVIEW', 'ACCOUNT'];

const AUDIT_ACTION_LABELS: Record<string, string> = {
  MERCHANT_APPROVED: 'Commerçant approuvé',
  MERCHANT_REJECTED: 'Commerçant refusé',
  MERCHANT_SUSPENDED: 'Commerçant suspendu',
  MERCHANT_REACTIVATED: 'Commerçant réactivé',
  REPORT_RESOLVED: 'Signalement résolu',
  REPORT_DISMISSED: 'Signalement classé sans suite',
  REVIEW_REMOVED: 'Avis supprimé',
  OCR_APPROVED: 'Vérification OCR validée',
  OCR_REJECTED: 'Vérification OCR refusée',
  ACCOUNT_SUSPENDED: 'Compte suspendu',
  ACCOUNT_REACTIVATED: 'Compte réactivé',
};

type AuditFilterFields = {
  action: string;
  actorId: string;
  targetType: string;
  targetId: string;
  q: string;
  from: string;
  to: string;
};

const EMPTY_AUDIT_FILTERS: AuditFilterFields = {
  action: '',
  actorId: '',
  targetType: '',
  targetId: '',
  q: '',
  from: '',
  to: '',
};

const auditActionLabel = (action: string) => AUDIT_ACTION_LABELS[action] ?? action;

function formatAuditMetadataValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    const serialized = JSON.stringify(value);
    return serialized === undefined ? String(value) : serialized;
  } catch {
    return String(value);
  }
}

function renderAuditMetadata(metadata: unknown): React.ReactNode {
  if (metadata === null || metadata === undefined) {
    return <p className="text-xs text-[#78847F]">Aucune métadonnée.</p>;
  }
  if (typeof metadata !== 'object' || Array.isArray(metadata)) {
    return (
      <p className="text-xs font-mono text-[#0B2C25]/80 break-words">
        {formatAuditMetadataValue(metadata)}
      </p>
    );
  }
  const entries = Object.entries(metadata as Record<string, unknown>);
  if (entries.length === 0) {
    return <p className="text-xs text-[#78847F]">Aucune métadonnée.</p>;
  }
  return (
    <dl className="grid gap-2 text-xs sm:grid-cols-2">
      {entries.map(([key, value]) => (
        <div key={key} className="min-w-0">
          <dt className="text-[11px] uppercase tracking-wide text-[#78847F] break-words">
            {key}
          </dt>
          <dd className="font-mono text-[#0B2C25] break-words">
            {formatAuditMetadataValue(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

type AuditFilterInputProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
  type?: 'text' | 'date';
  listId?: string;
};

function AuditFilterInput({
  label,
  value,
  onChange,
  placeholder,
  maxLength,
  type = 'text',
  listId,
}: AuditFilterInputProps) {
  return (
    <label className="block text-[11px] font-bold uppercase tracking-wide text-[#0B2C25]/70">
      {label}
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        list={listId}
        className="mt-1.5 h-11 w-full rounded-xl border border-[#0B2C25]/15 bg-[#FFFAF0]/60 px-3.5 text-sm font-normal text-[#0B2C25] placeholder:text-[#78847F]/60 focus:border-[#0B2C25]/50 focus:outline-none"
      />
    </label>
  );
}

const INITIAL_SECTION_STATE: Record<AdminTab, SectionLoadState> = {
  merchants: { loading: true, error: null },
  offers: { loading: true, error: null },
  users: { loading: true, error: null },
  reports: { loading: true, error: null },
  reviews: { loading: true, error: null },
  ocr: { loading: true, error: null },
  logs: { loading: true, error: null },
};

const INITIAL_REQUEST_IDS: Record<AdminTab, number> = {
  merchants: 0,
  offers: 0,
  users: 0,
  reports: 0,
  reviews: 0,
  ocr: 0,
  logs: 0,
};

type SectionRequestHooks = {
  start: (section: AdminTab) => void;
  finish: (section: AdminTab) => void;
  fail: (section: AdminTab, message: string) => void;
  errorMessage: (err: any, fallback: string) => string;
};

async function runSectionRequest<T>(
  requestIds: React.MutableRefObject<Record<AdminTab, number>>,
  hooks: SectionRequestHooks,
  section: AdminTab,
  fallbackMessage: string,
  request: () => Promise<T>,
  onSuccess: (data: T) => void
) {
  const requestId = (requestIds.current[section] ?? 0) + 1;
  requestIds.current[section] = requestId;
  hooks.start(section);

  try {
    const data = await request();
    if (requestIds.current[section] !== requestId) return;
    onSuccess(data);
    hooks.finish(section);
  } catch (err: any) {
    if (requestIds.current[section] !== requestId) return;
    hooks.fail(section, hooks.errorMessage(err, fallbackMessage));
  }
}

const ADMIN_TABS: AdminTab[] = [
  'merchants',
  'offers',
  'users',
  'reports',
  'reviews',
  'ocr',
  'logs',
];

function initialAdminTab(): AdminTab {
  // Lien direct « file OCR » : /admin?tab=ocr ouvre sur la confirmation
  // manuelle des dates (utile quand l'OCR est indisponible).
  try {
    if (window.location.pathname === '/admin/ocr') return 'ocr';
    const requested = new URLSearchParams(window.location.search).get('tab');
    return ADMIN_TABS.includes(requested as AdminTab)
      ? (requested as AdminTab)
      : 'merchants';
  } catch {
    return 'merchants';
  }
}

export const AdminDashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<AdminTab>(initialAdminTab);

  const handleLogout = async () => {
    await logoutAdmin();
    navigate('/admin/login', { replace: true });
  };
  const [dashboard, setDashboard] = useState<AdminDashboardData | null>(null);
  const [merchants, setMerchants] = useState<MerchantDossier[]>([]);
  const [merchantFilter, setMerchantFilter] = useState<string>('all');
  const [offers, setOffers] = useState<DateCheckItem[]>([]);
  const [users, setUsers] = useState<ManagedUserItem[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [reportStatusFilter, setReportStatusFilter] =
    useState<ReportStatusFilter>('all');
  const [reportPage, setReportPage] = useState(1);
  const [reportPagination, setReportPagination] = useState<PaginationMeta | null>(null);
  const [reportEvidence, setReportEvidence] = useState<
    Record<string, ReportEvidenceState>
  >({});
  const [adminReviews, setAdminReviews] = useState<ReviewItem[]>([]);
  const [dateChecks, setDateChecks] = useState<DateCheckItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<ModerationLogItem[]>([]);
  const [auditPagination, setAuditPagination] = useState<PaginationMeta | null>(null);
  const [auditState, setAuditState] = useState<SectionLoadState>({
    loading: true,
    error: null,
  });
  const [auditFilterDraft, setAuditFilterDraft] =
    useState<AuditFilterFields>(EMPTY_AUDIT_FILTERS);
  const [auditPage, setAuditPage] = useState(1);
  const [auditValidationError, setAuditValidationError] = useState<string | null>(null);
  const [auditExpanded, setAuditExpanded] = useState<Record<string, boolean>>({});
  const [sectionState, setSectionState] =
    useState<Record<AdminTab, SectionLoadState>>(INITIAL_SECTION_STATE);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [pendingActions, setPendingActions] = useState<Record<string, boolean>>({});
  const [confirmation, setConfirmation] = useState<ActionConfirmation | null>(null);

  const [docModalShop, setDocModalShop] = useState<MerchantDossier | null>(null);
  const [shopDocs, setShopDocs] = useState<ShopDocumentItem[]>([]);
  const [downloadingDoc, setDownloadingDoc] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);
  const [detailModalData, setDetailModalData] = useState<MerchantDetailsData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [rejectShop, setRejectShop] = useState<MerchantDossier | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [reportDecision, setReportDecision] = useState<ReportDecision | null>(null);
  const [reportResolutionNote, setReportResolutionNote] = useState('');
  const [reportDecisionError, setReportDecisionError] = useState<string | null>(null);

  const sectionRequestIds = useRef<Record<AdminTab, number>>(INITIAL_REQUEST_IDS);
  const merchantFilterRef = useRef(merchantFilter);
  const reportStatusFilterRef = useRef<ReportStatusFilter>('all');
  const reportPageRef = useRef(1);
  const pendingActionsRef = useRef<Record<string, boolean>>({});
  const pendingGroupsRef = useRef<Record<string, boolean>>({});
  const successTimeoutRef = useRef<number | null>(null);
  const confirmationDialogRef = useRef<HTMLDivElement | null>(null);
  const confirmationCancelRef = useRef<HTMLButtonElement | null>(null);
  const confirmationTriggerRef = useRef<HTMLElement | null>(null);
  const rejectDialogRef = useRef<HTMLFormElement | null>(null);
  const rejectTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const rejectTriggerRef = useRef<HTMLElement | null>(null);
  const reportDialogRef = useRef<HTMLFormElement | null>(null);
  const reportNoteRef = useRef<HTMLTextAreaElement | null>(null);
  const reportTriggerRef = useRef<HTMLElement | null>(null);
  const evidenceUrlsRef = useRef<Map<string, string>>(new Map());
  const evidenceInFlightRef = useRef<Record<string, boolean>>({});
  const auditFiltersRef = useRef<AuditFilterFields>(EMPTY_AUDIT_FILTERS);
  const auditPageRef = useRef(1);
  const auditRequestIdRef = useRef(0);
  const auditLoadingRef = useRef(false);

  const startSectionLoading = (section: AdminTab) => {
    setSectionState((prev) => ({
      ...prev,
      [section]: { loading: true, error: null },
    }));
  };

  const finishSectionLoading = (section: AdminTab) => {
    setSectionState((prev) => ({
      ...prev,
      [section]: { loading: false, error: null },
    }));
  };

  const failSectionLoading = (section: AdminTab, message: string) => {
    setSectionState((prev) => ({
      ...prev,
      [section]: { loading: false, error: message },
    }));
  };

  const sectionErrorMessage = (err: any, fallback: string) => {
    const message = typeof err?.message === 'string' ? err.message.trim() : '';
    if (!message || message === 'Failed to fetch' || message === 'NetworkError') {
      return fallback;
    }
    return message;
  };

  const sectionRequestHooks: SectionRequestHooks = {
    start: startSectionLoading,
    finish: finishSectionLoading,
    fail: failSectionLoading,
    errorMessage: sectionErrorMessage,
  };

  const loadDashboard = () =>
    runSectionRequest(
      sectionRequestIds,
      sectionRequestHooks,
      'logs',
      'Impossible de charger les indicateurs et le journal d’audit.',
      () => TrustApi.getAdminDashboard(),
      (data) => setDashboard(data)
    );

  const loadMerchants = (filter: string) =>
    runSectionRequest(
      sectionRequestIds,
      sectionRequestHooks,
      'merchants',
      'Impossible de charger les dossiers commerçants.',
      () => TrustApi.listAdminMerchants(filter),
      (data) => setMerchants(data.merchants)
    );

  const loadOffers = () =>
    runSectionRequest(
      sectionRequestIds,
      sectionRequestHooks,
      'offers',
      'Impossible de charger les contrôles de dates.',
      () => TrustApi.listAdminOffers(),
      (data) => setOffers(data.offers)
    );

  const loadUsers = () =>
    runSectionRequest(
      sectionRequestIds,
      sectionRequestHooks,
      'users',
      'Impossible de charger les utilisateurs.',
      () => TrustApi.listAdminUsers(),
      (data) => setUsers(data.users)
    );

  const loadReports = (
    status: ReportStatusFilter = reportStatusFilterRef.current,
    page: number = reportPageRef.current
  ) =>
    runSectionRequest(
      sectionRequestIds,
      sectionRequestHooks,
      'reports',
      'Impossible de charger les signalements.',
      () => TrustApi.listAdminReports({ status, page, limit: REPORT_PAGE_SIZE }),
      (data) => {
        if (page > data.pagination.totalPages) {
          const lastPage = data.pagination.totalPages;
          reportPageRef.current = lastPage;
          setReportPage(lastPage);
          void loadReports(status, lastPage);
          return;
        }
        setReports(data.reports);
        setReportPagination(data.pagination);
        setReportPage(data.pagination.page);
      }
    );

  const loadReviews = () =>
    runSectionRequest(
      sectionRequestIds,
      sectionRequestHooks,
      'reviews',
      'Impossible de charger les avis.',
      () => TrustApi.listAdminReviews(),
      (data) => setAdminReviews(data.reviews)
    );

  const loadDateChecks = () =>
    runSectionRequest(
      sectionRequestIds,
      sectionRequestHooks,
      'ocr',
      'Impossible de charger la file OCR.',
      () => TrustApi.listDateChecks('manual'),
      (data) => setDateChecks(data.dateChecks)
    );

  const loadAll = async () => {
    await Promise.allSettled([
      loadDashboard(),
      loadMerchants(merchantFilterRef.current),
      loadOffers(),
      loadUsers(),
      loadReports(),
      loadReviews(),
      loadDateChecks(),
    ]);
  };

  const changeReportStatusFilter = (next: ReportStatusFilter) => {
    if (reportStatusFilterRef.current === next) return;
    reportStatusFilterRef.current = next;
    reportPageRef.current = 1;
    setReportStatusFilter(next);
    setReportPage(1);
    void loadReports(next, 1);
  };

  const changeReportPage = (next: number) => {
    const page = Math.max(1, next);
    if (reportPageRef.current === page) return;
    reportPageRef.current = page;
    setReportPage(page);
    void loadReports(reportStatusFilterRef.current, page);
  };

  const loadAuditLogs = (
    filters: AuditFilterFields = auditFiltersRef.current,
    page: number = auditPageRef.current,
    options: { skipIfLoading?: boolean } = {}
  ) => {
    if (options.skipIfLoading && auditLoadingRef.current) return;

    const requestId = auditRequestIdRef.current + 1;
    auditRequestIdRef.current = requestId;
    auditLoadingRef.current = true;
    setAuditState({ loading: true, error: null });

    void (async () => {
      try {
        const data = await TrustApi.listAdminLogs({
          page,
          limit: AUDIT_PAGE_SIZE,
          action: filters.action,
          actorId: filters.actorId,
          targetType: filters.targetType,
          targetId: filters.targetId,
          q: filters.q,
          from: filters.from,
          to: filters.to,
        });
        if (auditRequestIdRef.current !== requestId) return;
        if (page > data.pagination.totalPages) {
          const lastPage = data.pagination.totalPages;
          auditPageRef.current = lastPage;
          setAuditPage(lastPage);
          loadAuditLogs(filters, lastPage);
          return;
        }
        setAuditLogs(data.logs);
        setAuditPagination(data.pagination);
        setAuditPage(data.pagination.page);
        auditPageRef.current = data.pagination.page;
        auditLoadingRef.current = false;
        setAuditState({ loading: false, error: null });
      } catch (err: any) {
        if (auditRequestIdRef.current !== requestId) return;
        auditLoadingRef.current = false;
        setAuditState({
          loading: false,
          error: sectionErrorMessage(err, 'Impossible de charger le journal d’audit.'),
        });
      }
    })();
  };

  const updateAuditFilterDraft = (key: keyof AuditFilterFields, value: string) => {
    setAuditFilterDraft((prev) => ({ ...prev, [key]: value }));
  };

  const applyAuditFilters = () => {
    if (
      auditFilterDraft.from &&
      auditFilterDraft.to &&
      auditFilterDraft.from > auditFilterDraft.to
    ) {
      setAuditValidationError(
        'La date de début doit être antérieure ou égale à la date de fin.'
      );
      return;
    }
    setAuditValidationError(null);
    const applied: AuditFilterFields = {
      action: auditFilterDraft.action.trim(),
      actorId: auditFilterDraft.actorId.trim(),
      targetType: auditFilterDraft.targetType.trim(),
      targetId: auditFilterDraft.targetId.trim(),
      q: auditFilterDraft.q.trim(),
      from: auditFilterDraft.from,
      to: auditFilterDraft.to,
    };
    auditFiltersRef.current = applied;
    auditPageRef.current = 1;
    setAuditPage(1);
    loadAuditLogs(applied, 1);
  };

  const resetAuditFilters = () => {
    setAuditValidationError(null);
    setAuditFilterDraft(EMPTY_AUDIT_FILTERS);
    auditFiltersRef.current = EMPTY_AUDIT_FILTERS;
    auditPageRef.current = 1;
    setAuditPage(1);
    loadAuditLogs(EMPTY_AUDIT_FILTERS, 1);
  };

  const changeAuditPage = (next: number) => {
    const page = Math.max(1, next);
    if (auditPageRef.current === page) return;
    auditPageRef.current = page;
    setAuditPage(page);
    loadAuditLogs(auditFiltersRef.current, page);
  };

  const refreshAuditLogs = () =>
    loadAuditLogs(auditFiltersRef.current, auditPageRef.current);

  const toggleAuditDetails = (logId: string) =>
    setAuditExpanded((prev) => ({ ...prev, [logId]: !prev[logId] }));

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    if (activeTab !== 'logs') return;
    loadAuditLogs(auditFiltersRef.current, auditPageRef.current, {
      skipIfLoading: true,
    });
  }, [activeTab]);

  const renderSectionFeedback = (
    section: AdminTab,
    hasData: boolean,
    loadingLabel: string,
    emptyState: React.ReactNode,
    errorAction?: React.ReactNode
  ): React.ReactNode => {
    const { loading, error } = sectionState[section];

    if (loading && !hasData) {
      return <SectionLoading label={loadingLabel} />;
    }

    return (
      <>
        {error && <SectionError message={error} action={errorAction} />}
        {loading && hasData && <SectionLoading label={loadingLabel} />}
        {!loading && !error && !hasData ? emptyState : null}
      </>
    );
  };

  const isActionPending = (key: string) => Boolean(pendingActions[key]);

  const isMerchantDecisionPending = (shopId: string) =>
    isActionPending(actionKeys.merchantApprove(shopId)) ||
    isActionPending(actionKeys.merchantReject(shopId));

  const isReportDecisionPending = (reportId: string) =>
    isActionPending(actionKeys.reportResolve(reportId)) ||
    isActionPending(actionKeys.reportDismiss(reportId));

  const isOfferDecisionPending = (offerId: string) =>
    isActionPending(actionKeys.offerApprove(offerId)) ||
    isActionPending(actionKeys.offerReject(offerId));

  const isOcrDecisionPending = (checkId: string) =>
    isActionPending(actionKeys.ocrApprove(checkId)) ||
    isActionPending(actionKeys.ocrReject(checkId));

  const clearSuccessTimeout = () => {
    if (successTimeoutRef.current !== null) {
      window.clearTimeout(successTimeoutRef.current);
      successTimeoutRef.current = null;
    }
  };

  const notify = (msg: string) => {
    clearSuccessTimeout();
    setActionErr(null);
    setActionMsg(msg);
    successTimeoutRef.current = window.setTimeout(() => {
      setActionMsg(null);
      successTimeoutRef.current = null;
    }, 4000);
  };

  const showActionError = (message: string) => {
    clearSuccessTimeout();
    setActionMsg(null);
    setActionErr(message);
  };

  const beginAction = (key: string, groupKey: string = key) => {
    if (pendingActionsRef.current[key] || pendingGroupsRef.current[groupKey]) {
      return false;
    }

    pendingActionsRef.current[key] = true;
    pendingGroupsRef.current[groupKey] = true;
    clearSuccessTimeout();
    setActionMsg(null);
    setActionErr(null);
    setPendingActions((prev) => ({ ...prev, [key]: true }));
    return true;
  };

  const finishAction = (key: string, groupKey: string = key) => {
    delete pendingActionsRef.current[key];
    delete pendingGroupsRef.current[groupKey];
    setPendingActions((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  useEffect(() => {
    return () => {
      if (successTimeoutRef.current !== null) {
        window.clearTimeout(successTimeoutRef.current);
      }
    };
  }, []);

  const restoreFocus = (element: HTMLElement | null): boolean => {
    if (!element || !element.isConnected) return false;
    if (element.hasAttribute('disabled')) return false;
    element.focus();
    return document.activeElement === element;
  };

  const handleDialogKeyDown = (
    event: React.KeyboardEvent<HTMLElement>,
    container: HTMLElement | null,
    onEscape: () => void
  ) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onEscape();
      return;
    }

    if (event.key !== 'Tab' || !container) return;

    const focusable = getFocusableElements(container);
    if (focusable.length === 0) {
      event.preventDefault();
      container.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const rejectPending = rejectShop
    ? isActionPending(actionKeys.merchantReject(rejectShop.shopId))
    : false;

  const confirmationPending = confirmation
    ? isActionPending(confirmation.key)
    : false;

  const reportDecisionPending = reportDecision
    ? isReportDecisionPending(reportDecision.report.id)
    : false;

  useEffect(() => {
    if (!confirmation) return;
    confirmationCancelRef.current?.focus();
  }, [confirmation]);

  useEffect(() => {
    if (!rejectShop) return;
    rejectTextareaRef.current?.focus();
  }, [rejectShop]);

  useEffect(() => {
    if (!rejectShop || !rejectPending) return;
    rejectDialogRef.current?.focus();
  }, [rejectPending, rejectShop]);

  useEffect(() => {
    if (!confirmation || !confirmationPending) return;
    confirmationDialogRef.current?.focus();
  }, [confirmation, confirmationPending]);

  useEffect(() => {
    if (!rejectShop || !rejectError || rejectPending) return;
    rejectTextareaRef.current?.focus();
  }, [rejectError, rejectPending, rejectShop]);

  useEffect(() => {
    if (!reportDecision) return;
    reportNoteRef.current?.focus();
  }, [reportDecision]);

  useEffect(() => {
    if (!reportDecision || !reportDecisionPending) return;
    reportDialogRef.current?.focus();
  }, [reportDecision, reportDecisionPending]);

  useEffect(() => {
    if (!reportDecision || !reportDecisionError || reportDecisionPending) return;
    reportNoteRef.current?.focus();
  }, [reportDecision, reportDecisionError, reportDecisionPending]);

  useEffect(() => {
    const urls = evidenceUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (confirmation || rejectShop || reportDecision) return;

    const trigger =
      confirmationTriggerRef.current ??
      rejectTriggerRef.current ??
      reportTriggerRef.current;
    if (!trigger) return;

    if (!trigger.isConnected) {
      confirmationTriggerRef.current = null;
      rejectTriggerRef.current = null;
      reportTriggerRef.current = null;
      return;
    }

    if (!restoreFocus(trigger)) return;

    confirmationTriggerRef.current = null;
    rejectTriggerRef.current = null;
    reportTriggerRef.current = null;
  }, [confirmation, pendingActions, rejectShop, reportDecision]);

  const requestConfirmation = (
    next: ActionConfirmation,
    trigger: HTMLElement | null = null
  ) => {
    if (!confirmation) {
      confirmationTriggerRef.current =
        trigger ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
    setConfirmation(next);
  };

  const closeConfirmation = () => {
    if (!confirmation) return;
    if (pendingActionsRef.current[confirmation.key]) return;

    const trigger = confirmationTriggerRef.current;
    setConfirmation(null);
    restoreFocus(trigger);
  };

  const confirmAction = () => {
    if (!confirmation) return;
    if (pendingActionsRef.current[confirmation.key]) return;

    const action = confirmation.onConfirm;
    closeConfirmation();
    action();
  };

  const openRejectModal = (
    merchant: MerchantDossier,
    trigger: HTMLElement | null = null
  ) => {
    if (!rejectShop) {
      rejectTriggerRef.current =
        trigger ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
    setRejectError(null);
    setRejectShop(merchant);
  };

  const closeRejectModal = (force = false) => {
    if (!rejectShop) return;
    if (!force && rejectPending) return;

    const trigger = rejectTriggerRef.current;
    setRejectShop(null);
    setRejectReason('');
    setRejectError(null);
    restoreFocus(trigger);
  };

  const openReportDecision = (
    report: ReportItem,
    status: 'RESOLVED' | 'DISMISSED',
    trigger: HTMLElement | null = null
  ) => {
    if (!reportDecision) {
      reportTriggerRef.current =
        trigger ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
    setReportDecisionError(null);
    setReportResolutionNote('');
    setReportDecision({ report, status });
  };

  const closeReportDecision = (force = false) => {
    if (!reportDecision) return;
    if (!force && reportDecisionPending) return;

    const trigger = reportTriggerRef.current;
    setReportDecision(null);
    setReportResolutionNote('');
    setReportDecisionError(null);
    restoreFocus(trigger);
  };

  const handleOpenDocs = async (merchant: MerchantDossier) => {
    setDocModalShop(merchant);
    setDocError(null);
    setShopDocs([]);
    setDocsLoading(true);
    try {
      const res = await TrustApi.getMerchantDocuments(merchant.shopId);
      setShopDocs(res.documents);
    } catch (err: any) {
      setDocError(err?.message || 'Impossible de charger les documents du commerçant.');
    } finally {
      setDocsLoading(false);
    }
  };

  const handleDownloadDocument = async (doc: ShopDocumentItem) => {
    if (!docModalShop || !doc.filename) return;
    const key = doc.id || doc.filename;
    setDownloadingDoc(key);
    setDocError(null);
    try {
      const { blob, filename } = await TrustApi.downloadMerchantDocument(
        docModalShop.shopId,
        doc.filename
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename || doc.originalName || doc.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: any) {
      setDocError(err?.message || 'Erreur lors du téléchargement du document.');
    } finally {
      setDownloadingDoc(null);
    }
  };

  const handleLoadReportEvidence = async (report: ReportItem) => {
    if (!report.photoUrl) return;
    if (evidenceInFlightRef.current[report.id]) return;

    evidenceInFlightRef.current[report.id] = true;
    setReportEvidence((prev) => ({ ...prev, [report.id]: { status: 'loading' } }));

    try {
      const blob = await TrustApi.getReportEvidence(report.photoUrl);
      const url = URL.createObjectURL(blob);
      const previous = evidenceUrlsRef.current.get(report.id);
      if (previous) URL.revokeObjectURL(previous);
      evidenceUrlsRef.current.set(report.id, url);
      setReportEvidence((prev) => ({
        ...prev,
        [report.id]: { status: 'loaded', url },
      }));
    } catch (err: any) {
      setReportEvidence((prev) => ({
        ...prev,
        [report.id]: {
          status: 'error',
          message: err?.message || 'Impossible de charger la preuve.',
        },
      }));
    } finally {
      evidenceInFlightRef.current[report.id] = false;
    }
  };

  const handleOpenDetails = async (shopId: string) => {
    setDetailModalData(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const data = await TrustApi.getMerchantDetails(shopId);
      setDetailModalData(data);
    } catch (err: any) {
      setDetailError(err?.message || 'Impossible de charger les détails du commerçant.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleApproveMerchant = async (shopId: string) => {
    const key = actionKeys.merchantApprove(shopId);
    const groupKey = actionGroups.merchantDecision(shopId);
    if (!beginAction(key, groupKey)) return;

    try {
      await TrustApi.approveMerchant(shopId);
      notify('Commerçant approuvé et événement merchant.approved publié.');
      void loadAll();
    } catch (err: any) {
      showActionError(err?.message || 'Erreur lors de l’approbation.');
    } finally {
      finishAction(key, groupKey);
    }
  };

  const handleRejectMerchant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectShop) return;

    const key = actionKeys.merchantReject(rejectShop.shopId);
    const groupKey = actionGroups.merchantDecision(rejectShop.shopId);
    if (!beginAction(key, groupKey)) return;

    setRejectError(null);

    try {
      await TrustApi.rejectMerchant(rejectShop.shopId, rejectReason);
      closeRejectModal(true);
      notify('Dossier commerçant rejeté.');
      void loadAll();
    } catch (err: any) {
      setRejectError(err?.message || 'Erreur lors du rejet.');
    } finally {
      finishAction(key, groupKey);
    }
  };

  const handleSuspendOrReactivate = async (
    targetId: string,
    currentlySuspended: boolean,
    label: string,
    scope: 'merchant' | 'user'
  ) => {
    const key =
      scope === 'merchant'
        ? actionKeys.merchantSuspend(targetId)
        : actionKeys.userSuspend(targetId);
    if (!beginAction(key)) return;

    try {
      if (currentlySuspended) {
        await TrustApi.reactivateAccount(targetId);
        notify(`"${label}" réactivé avec succès.`);
      } else {
        await TrustApi.suspendAccount(targetId, 'ADMIN_MANUAL_SUSPENSION');
        notify(`"${label}" suspendu.`);
      }
      void loadAll();
    } catch (err: any) {
      showActionError(err?.message || 'Action impossible.');
    } finally {
      finishAction(key);
    }
  };

  const handleModerateOffer = async (offerId: string, action: 'APPROVE' | 'REJECT') => {
    const key =
      action === 'APPROVE'
        ? actionKeys.offerApprove(offerId)
        : actionKeys.offerReject(offerId);
    const groupKey = actionGroups.offerDecision(offerId);
    if (!beginAction(key, groupKey)) return;

    try {
      await TrustApi.moderateOffer(
        offerId,
        action,
        action === 'REJECT' ? 'Offre retirée par la modération.' : 'Offre approuvée.'
      );
      notify(
        action === 'APPROVE'
          ? 'Offre approuvée et publiée en ligne.'
          : 'Offre refusée.'
      );
      await loadAll();
    } catch (err: any) {
      showActionError(err?.message || 'Action impossible sur cette offre.');
    } finally {
      finishAction(key, groupKey);
    }
  };

  const handleResolveReport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!reportDecision) return;

    const { report, status } = reportDecision;
    const key =
      status === 'RESOLVED'
        ? actionKeys.reportResolve(report.id)
        : actionKeys.reportDismiss(report.id);
    const groupKey = actionGroups.reportDecision(report.id);
    if (!beginAction(key, groupKey)) return;

    setReportDecisionError(null);

    try {
      const note = reportResolutionNote.trim();
      await TrustApi.resolveReport(report.id, status, note || undefined);
      closeReportDecision(true);
      notify(
        status === 'RESOLVED'
          ? 'Signalement marqué comme résolu.'
          : 'Signalement classé sans suite.'
      );
      void loadAll();
    } catch (err: any) {
      setReportDecisionError(
        err?.message || 'Erreur lors du traitement du signalement.'
      );
    } finally {
      finishAction(key, groupKey);
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    const key = actionKeys.reviewDelete(reviewId);
    if (!beginAction(key)) return;

    try {
      await TrustApi.deleteAdminReview(reviewId, 'Avis supprimé par la modération.');
      notify('Avis modéré et note moyenne recalculée.');
      void loadAll();
    } catch (err: any) {
      showActionError(err?.message || 'Impossible de supprimer cet avis.');
    } finally {
      finishAction(key);
    }
  };

  const handleDecideOcr = async (
    checkId: string,
    decision: 'APPROVE' | 'REJECT'
  ) => {
    const key =
      decision === 'APPROVE'
        ? actionKeys.ocrApprove(checkId)
        : actionKeys.ocrReject(checkId);
    const groupKey = actionGroups.ocrDecision(checkId);
    if (!beginAction(key, groupKey)) return;

    try {
      await TrustApi.decideDateCheck(
        checkId,
        decision,
        decision === 'APPROVE'
          ? 'Date confirmée manuellement par l’administration.'
          : 'Date illisible ou non conforme après vérification.'
      );
      notify(
        decision === 'APPROVE'
          ? 'Date validée — l’article est maintenant publié.'
          : 'Offre refusée — le commerçant en a été informé.'
      );
      await loadAll();
    } catch (err: any) {
      showActionError(err?.message || 'Erreur lors de la décision OCR.');
    } finally {
      finishAction(key, groupKey);
    }
  };

  return (
    <div className="min-h-screen bg-[#FFFAF0] text-[#0B2C25] lg:flex">
      <aside className="relative z-20 flex flex-col bg-[#0B2C25] px-4 pb-4 pt-5 text-white shadow-[10px_11px_72px_rgba(0,0,0,0.18)] lg:sticky lg:top-0 lg:h-screen lg:w-[248px] lg:shrink-0 lg:rounded-r-[32px] lg:px-0 lg:pb-7 lg:pt-8">
        <div className="flex items-center justify-between px-1 lg:px-7">
          <div>
            <ForsaMark className="text-[20px]" />
            <p className="mt-1 hidden text-[10px] font-semibold uppercase tracking-[0.24em] text-white/50 lg:block">
              Administration
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20 lg:hidden"
          >
            <LogOut className="h-3.5 w-3.5" />
            Déconnexion
          </button>
        </div>

        <nav
          className="mt-4 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:mt-9 lg:flex-col lg:gap-[3px] lg:overflow-visible lg:pb-0 lg:pl-[18px]"
          aria-label="Sections administration"
        >
          {[
            { id: 'merchants', label: 'Commerçants', icon: <Store className="h-[18px] w-[18px] shrink-0" />, badge: dashboard?.kpis.pendingMerchants },
            { id: 'offers', label: 'Offres & dates', icon: <PackageCheck className="h-[18px] w-[18px] shrink-0" /> },
            { id: 'users', label: 'Utilisateurs', icon: <Users className="h-[18px] w-[18px] shrink-0" /> },
            { id: 'reports', label: 'Signalements', icon: <ShieldAlert className="h-[18px] w-[18px] shrink-0" />, badge: dashboard?.kpis.openReports },
            { id: 'reviews', label: 'Avis clients', icon: <MessageSquareWarning className="h-[18px] w-[18px] shrink-0" /> },
            { id: 'ocr', label: 'File OCR', icon: <ScanText className="h-[18px] w-[18px] shrink-0" />, badge: dashboard?.kpis.manualDateChecks },
            { id: 'logs', label: "Journal d'audit", icon: <History className="h-[18px] w-[18px] shrink-0" /> },
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <div key={tab.id} className="shrink-0 lg:shrink">
                {tab.id === 'merchants' && (
                  <p className="hidden px-2 pb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-white/40 lg:block">
                    Gestion
                  </p>
                )}
                {tab.id === 'reports' && (
                  <p className="hidden px-2 pb-2 pt-5 text-[10px] font-bold uppercase tracking-[0.22em] text-white/40 lg:block">
                    Confiance & audit
                  </p>
                )}
                <div className="relative">
                {isActive && (
                  <div className="pointer-events-none absolute -top-[23px] right-0 z-20 hidden h-[24px] w-[24px] lg:block">
                    <svg width="24" height="25" viewBox="0 0 24 25" fill="none" className="block size-full">
                      <path d="M24 0V25H0V24C13.2548 24 24 13.2548 24 0Z" fill="#FFFAF0" />
                    </svg>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab(tab.id as AdminTab)}
                  className={`relative flex h-[44px] items-center gap-2.5 whitespace-nowrap rounded-full px-4 text-[13px] font-semibold transition lg:h-[52px] lg:w-full lg:rounded-l-[26px] lg:rounded-r-none lg:pl-5 lg:pr-4 lg:text-[14px] ${
                    isActive
                      ? 'bg-[#FFFAF0] text-[#0B2C25]'
                      : 'text-white/85 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.badge ? (
                    <span
                      className={`ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-extrabold ${
                        isActive ? 'bg-[#0B2C25] text-white' : 'bg-white/15 text-white'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
                {isActive && (
                  <div className="pointer-events-none absolute -bottom-[23px] right-0 z-20 hidden h-[24px] w-[24px] lg:block">
                    <svg width="24" height="25" viewBox="0 0 24 25" fill="none" className="block size-full">
                      <path d="M0 0H24V25C24 11.7452 13.2548 0 0 0Z" fill="#FFFAF0" />
                    </svg>
                  </div>
                )}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="mt-auto hidden px-6 lg:flex lg:flex-col lg:gap-4">
          <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/50">
              Seuil de suspension auto
            </p>
            <p className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-[26px] font-extrabold leading-none text-white">
                {dashboard?.kpis.suspensionThreshold ?? 5}
              </span>
              <span className="text-xs text-white/70">signalements distincts</span>
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-white/50">
              Une boutique est suspendue automatiquement au seuil atteint.
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="flex h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-[#0B2C25] shadow-xs transition hover:bg-[#FFFAF0]"
          >
            <LogOut className="h-4 w-4" />
            Déconnexion
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
      <main className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
        <section className="rounded-[28px] border border-[#0B2C25]/10 bg-white p-5 shadow-[0_2px_16px_rgba(11,44,37,0.05)] lg:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-[24px] font-extrabold tracking-tight sm:text-[30px]">
                Panneau d’administration
              </h1>
              <p className="mt-1 text-sm text-[#78847F]">
                Modération FORSA — marchands, offres, avis, signalements et journal d’audit.
              </p>
            </div>
            <span className="rounded-full bg-[#F3EFE5] px-3 py-1.5 text-[11px] font-bold text-[#0B2C25]/70">
              Administration
            </span>
          </div>

          <div className="mt-4 space-y-3">
            {!dashboard && sectionState.logs.loading && (
              <SectionLoading label="Chargement des indicateurs…" />
            )}
            {!dashboard && sectionState.logs.error && (
              <SectionError
                message={sectionState.logs.error}
                action={<RetryButton onClick={() => void loadDashboard()} />}
              />
            )}
            {dashboard && sectionState.logs.loading && (
              <p role="status" className="text-sm text-[#78847F]">
                Actualisation des indicateurs…
              </p>
            )}
            {dashboard && sectionState.logs.error && (
              <div
                role="alert"
                className="flex flex-col gap-3 rounded-2xl border border-[#F0CFC2] bg-[#FDF1ED] px-4 py-3 text-sm font-medium text-[#94483A] sm:flex-row sm:items-center sm:justify-between"
              >
                <span>
                  Indicateurs non actualisés. Dernières valeurs connues affichées.
                </span>
                <button
                  type="button"
                  onClick={() => void loadDashboard()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#EFC9BE] bg-white px-3 py-1.5 text-xs font-semibold text-[#94483A] transition hover:bg-[#FDF1ED]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Réessayer
                </button>
              </div>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <KpiCard
              label="Commerçants en attente"
              value={dashboard ? dashboard.kpis.pendingMerchants : '—'}
              accent="bg-[#EFE9DC] text-[#6B6353]"
              icon={<Store className="w-5 h-5" />}
            />
            <KpiCard
              label="Signalements ouverts"
              value={dashboard ? dashboard.kpis.openReports : '—'}
              accent="bg-[#FAE9E5] text-[#94483A]"
              icon={<ShieldAlert className="w-5 h-5" />}
            />
            <KpiCard
              label="File OCR manuelle"
              value={dashboard ? dashboard.kpis.manualDateChecks : '—'}
              accent="bg-[#ECEAE4] text-[#0B2C25]"
              icon={<ScanText className="w-5 h-5" />}
            />
            <KpiCard
              label="Boutiques suspendues"
              value={dashboard ? dashboard.kpis.suspendedMerchants : '—'}
              accent="bg-[#FAE9E5] text-[#94483A]"
              icon={<Ban className="w-5 h-5" />}
            />
            <KpiCard
              label="Avis vérifiés"
              value={dashboard ? dashboard.kpis.totalReviews : '—'}
              accent="bg-[#E4F0E8] text-[#2F5D46]"
              icon={<CheckCircle2 className="w-5 h-5" />}
            />
          </div>
        </section>

        {actionMsg && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-[#BCD2C4] bg-[#E9F2EC] px-4 py-3 text-sm font-medium text-[#2F5D46]"
          >
            {actionMsg}
          </div>
        )}
        {actionErr && (
          <div
            role="alert"
            aria-live="assertive"
            className="rounded-2xl border border-[#F0CFC2] bg-[#FDF1ED] px-4 py-3 text-sm font-medium text-[#94483A]"
          >
            {actionErr}
          </div>
        )}

        {/* TAB 1: MERCHANTS LIST + DETAILS + DOCUMENT VIEWER */}
        {activeTab === 'merchants' && (
          <section className="rounded-[24px] border border-[#0B2C25]/10 bg-white p-5 shadow-[0_2px_16px_rgba(11,44,37,0.05)] lg:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[22px] font-extrabold tracking-tight">Commerçants & pièces légales</h2>
                <p className="mt-0.5 text-sm text-[#78847F]">
                  Validez les dossiers d’inscription et consultez les justificatifs.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { id: 'all', label: 'Tous' },
                  { id: 'pending', label: 'En attente' },
                  { id: 'approved', label: 'Approuvées' },
                  { id: 'suspended', label: 'Suspendues' },
                  { id: 'rejected', label: 'Refusées' },
                ].map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      merchantFilterRef.current = st.id;
                      setMerchantFilter(st.id);
                      void loadMerchants(st.id);
                    }}
                    className={`inline-flex h-9 items-center justify-center rounded-full px-3.5 text-[13px] font-semibold transition ${
                      merchantFilter === st.id
                        ? 'bg-[#0B2C25] text-white'
                        : 'border border-[#0B2C25]/15 bg-white text-[#0B2C25]/70 hover:bg-[#F6F1E7]'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {detailLoading && (
              <p role="status" className="mt-4 text-sm text-[#78847F]">
                Chargement des détails du commerçant…
              </p>
            )}

            {renderSectionFeedback(
              'merchants',
              merchants.length > 0,
              'Chargement des dossiers commerçants…',
              <p className="mt-4 rounded-[20px] border border-dashed border-[#0B2C25]/15 bg-[#FAF6EE] p-8 text-center text-[15px] font-medium text-[#78847F]">
                Aucun dossier commerçant pour ce filtre.
              </p>,
              <RetryButton onClick={() => void loadMerchants(merchantFilter)} />
            )}
            {merchants.length > 0 && (
              <div className={TABLE_PANEL_CLASS}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[#0B2C25]/10 bg-[#FAF6EE]">
                        <th scope="col" className={TH_CLASS}>Commerçant</th>
                        <th scope="col" className={TH_CLASS}>Statut & signalements</th>
                        <th scope="col" className={TH_CLASS}>Coordonnées</th>
                        <th scope="col" className={TH_CLASS}>Justificatifs</th>
                        <th scope="col" className={`${TH_CLASS} text-right`}>Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#0B2C25]/10">
                      {merchants.map((m) => {
                        const reportsNearThreshold =
                          m.distinctReportsCount >= m.suspensionThreshold - 1 &&
                          m.distinctReportsCount > 0;
                        const reportsReached =
                          m.distinctReportsCount >= m.suspensionThreshold;
                        return (
                          <tr key={m.shopId} className="transition hover:bg-[#FFFAF0]/70">
                            <td className={TD_CLASS}>
                              <div className="flex items-center gap-3">
                                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#F1EDE3] text-[#0B2C25]">
                                  <Store className="h-5 w-5" />
                                </span>
                                <div className="min-w-0">
                                  <p className="font-bold leading-snug">{m.shopName}</p>
                                  <p className="mt-0.5 break-all font-mono text-[11px] text-[#78847F]">
                                    {m.shopId}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className={TD_CLASS}>
                              <div className="flex flex-col items-start gap-2">
                                <StatusBadge
                                  status={
                                    m.isSuspended || m.suspendedAt ? 'SUSPENDED' : m.status
                                  }
                                />
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                    reportsNearThreshold
                                      ? 'bg-[#FAE9E5] text-[#94483A]'
                                      : 'bg-[#F1EDE3] text-[#0B2C25]/70'
                                  }`}
                                >
                                  Signalements : {m.distinctReportsCount}/{m.suspensionThreshold}
                                </span>
                                <span className="block h-1.5 w-28 overflow-hidden rounded-full bg-[#0B2C25]/10">
                                  <span
                                    className={`block h-full rounded-full ${
                                      reportsReached ? 'bg-[#B0634F]' : 'bg-[#0B2C25]'
                                    }`}
                                    style={{
                                      width: `${Math.min(
                                        100,
                                        (m.distinctReportsCount /
                                          Math.max(1, m.suspensionThreshold)) * 100
                                      )}%`,
                                    }}
                                  />
                                </span>
                              </div>
                            </td>
                            <td className={TD_CLASS}>
                              <div className="space-y-1 text-[13px] text-[#5F6B66]">
                                <p className="flex items-start gap-1.5">
                                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                  <span>{m.address || 'Adresse non renseignée'}</span>
                                </p>
                                <p className="flex items-center gap-1.5">
                                  <Phone className="h-3.5 w-3.5 shrink-0" />
                                  <span>{m.phone || 'Téléphone N/A'}</span>
                                </p>
                              </div>
                            </td>
                            <td className={TD_CLASS}>
                              <span className="font-extrabold">{m.documentsCount}</span>{' '}
                              <span className="text-[13px] text-[#78847F]">document(s)</span>
                            </td>
                            <td className={TD_CLASS}>
                              <div className="flex min-w-[210px] flex-wrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleOpenDetails(m.shopId)}
                                  disabled={detailLoading}
                                  className={BTN_SOFT}
                                >
                                  <Info className="w-3.5 h-3.5" />
                                  Détails
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleOpenDocs(m)}
                                  disabled={docsLoading}
                                  className={BTN_SOFT}
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  Justificatifs ({m.documentsCount})
                                </button>

                                {m.status === 'PENDING' && !m.suspendedAt && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={(event) =>
                                        requestConfirmation(
                                          {
                                            key: actionKeys.merchantApprove(m.shopId),
                                            title: 'Approuver ce commerçant ?',
                                            description: (
                                              <>
                                                Le dossier de <strong>{m.shopName}</strong> sera approuvé.
                                              </>
                                            ),
                                            confirmLabel: 'Approuver',
                                            tone: 'primary',
                                            onConfirm: () => void handleApproveMerchant(m.shopId),
                                          },
                                          event.currentTarget
                                        )
                                      }
                                      disabled={isMerchantDecisionPending(m.shopId)}
                                      aria-busy={isActionPending(actionKeys.merchantApprove(m.shopId))}
                                      className={BTN_PRIMARY}
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      {isActionPending(actionKeys.merchantApprove(m.shopId))
                                        ? 'Approbation…'
                                        : 'Approuver'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(event) => openRejectModal(m, event.currentTarget)}
                                      disabled={isMerchantDecisionPending(m.shopId)}
                                      aria-busy={isActionPending(actionKeys.merchantReject(m.shopId))}
                                      className={BTN_DANGER_SOFT}
                                    >
                                      <XCircle className="w-3.5 h-3.5" />
                                      {isActionPending(actionKeys.merchantReject(m.shopId))
                                        ? 'Rejet…'
                                        : 'Rejeter'}
                                    </button>
                                  </>
                                )}

                                {(m.status === 'APPROVED' || m.suspendedAt || m.status === 'SUSPENDED') && (
                                  <button
                                    type="button"
                                    onClick={(event) =>
                                      requestConfirmation(
                                        {
                                          key: actionKeys.merchantSuspend(m.shopId),
                                          title: isMerchantSuspended(m)
                                            ? 'Réactiver ce commerçant ?'
                                            : 'Suspendre ce commerçant ?',
                                          description: (
                                            <>
                                              Le statut de <strong>{m.shopName}</strong> sera{' '}
                                              {isMerchantSuspended(m) ? 'réactivé.' : 'suspendu.'}
                                            </>
                                          ),
                                          confirmLabel: isMerchantSuspended(m)
                                            ? 'Réactiver'
                                            : 'Suspendre',
                                          tone: isMerchantSuspended(m) ? 'primary' : 'danger',
                                          onConfirm: () =>
                                            void handleSuspendOrReactivate(
                                              m.shopId,
                                              isMerchantSuspended(m),
                                              m.shopName,
                                              'merchant'
                                            ),
                                        },
                                        event.currentTarget
                                      )
                                    }
                                    disabled={isActionPending(actionKeys.merchantSuspend(m.shopId))}
                                    aria-busy={isActionPending(actionKeys.merchantSuspend(m.shopId))}
                                    className={isMerchantSuspended(m) ? BTN_SOFT : BTN_DANGER_SOFT}
                                  >
                                    {isMerchantSuspended(m) ? (
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    ) : (
                                      <Ban className="w-3.5 h-3.5" />
                                    )}
                                    {isActionPending(actionKeys.merchantSuspend(m.shopId))
                                      ? 'Traitement…'
                                      : isMerchantSuspended(m)
                                        ? 'Réactiver'
                                        : 'Suspendre'}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 2: OFFER MODERATION */}
        {activeTab === 'offers' && (
          <section className="rounded-[24px] border border-[#0B2C25]/10 bg-white p-5 shadow-[0_2px_16px_rgba(11,44,37,0.05)] lg:p-6">
            <div>
              <h2 className="text-[22px] font-extrabold tracking-tight">Offres & contrôles de dates</h2>
              <p className="mt-0.5 text-sm text-[#78847F]">
                Vérifiez les dates de péremption signalées par les clients.
              </p>
            </div>
            {renderSectionFeedback(
              'offers',
              offers.length > 0,
              'Chargement des contrôles de dates…',
              <p className="mt-4 rounded-[20px] border border-dashed border-[#0B2C25]/15 bg-[#FAF6EE] p-8 text-center text-[15px] font-medium text-[#78847F]">
                Aucune offre soumise à modération.
              </p>,
              <RetryButton onClick={() => void loadOffers()} />
            )}
            {offers.length > 0 && (
              <div className={TABLE_PANEL_CLASS}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[840px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[#0B2C25]/10 bg-[#FAF6EE]">
                        <th scope="col" className={TH_CLASS}>Offre</th>
                        <th scope="col" className={TH_CLASS}>Boutique</th>
                        <th scope="col" className={TH_CLASS}>Dates</th>
                        <th scope="col" className={TH_CLASS}>Statut</th>
                        <th scope="col" className={`${TH_CLASS} text-right`}>Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#0B2C25]/10">
                      {offers.map((offer) => (
                        <tr key={offer.id} className="transition hover:bg-[#FFFAF0]/70">
                          <td className={TD_CLASS}>
                            <div className="flex items-center gap-3">
                              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#F1EDE3] text-[#0B2C25]">
                                <PackageCheck className="h-5 w-5" />
                              </span>
                              <div className="min-w-0">
                                <p className="font-bold leading-snug">
                                  {offer.title || offer.offerId}
                                </p>
                                <p className="mt-0.5 break-all font-mono text-[11px] text-[#78847F]">
                                  {offer.offerId}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className={TD_CLASS}>
                            <span className="font-semibold">{offer.shopId}</span>
                          </td>
                          <td className={TD_CLASS}>
                            <div className="space-y-1 text-[13px]">
                              <p className="text-[#78847F]">
                                Saisie{' '}
                                <strong className="font-semibold text-[#0B2C25]">
                                  {offer.typedDate}
                                </strong>
                              </p>
                              <p className="text-[#78847F]">
                                Extraite{' '}
                                <strong className="font-semibold text-[#0B2C25]">
                                  {offer.extractedDate || 'Illisible'}
                                </strong>
                              </p>
                            </div>
                          </td>
                          <td className={TD_CLASS}>
                            <StatusBadge status={offer.status} />
                          </td>
                          <td className={TD_CLASS}>
                            {offer.status === 'MANUAL_REVIEW' || offer.status === 'PENDING' ? (
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={(event) =>
                                    requestConfirmation(
                                      {
                                        key: actionKeys.offerApprove(offer.offerId),
                                        title: 'Approuver cette offre ?',
                                        description: (
                                          <>
                                            L’offre <strong>{offer.title || offer.offerId}</strong> sera
                                            approuvée et publiée.
                                          </>
                                        ),
                                        confirmLabel: 'Approuver',
                                        tone: 'primary',
                                        onConfirm: () => void handleModerateOffer(offer.offerId, 'APPROVE'),
                                      },
                                      event.currentTarget
                                    )
                                  }
                                  disabled={isOfferDecisionPending(offer.offerId)}
                                  aria-busy={isActionPending(actionKeys.offerApprove(offer.offerId))}
                                  className={BTN_PRIMARY}
                                >
                                  {isActionPending(actionKeys.offerApprove(offer.offerId))
                                    ? 'Traitement…'
                                    : 'Approuver'}
                                </button>
                                <button
                                  type="button"
                                  onClick={(event) =>
                                    requestConfirmation(
                                      {
                                        key: actionKeys.offerReject(offer.offerId),
                                        title: 'Refuser cette offre ?',
                                        description: (
                                          <>
                                            L’offre <strong>{offer.title || offer.offerId}</strong> sera
                                            retirée par la modération.
                                          </>
                                        ),
                                        confirmLabel: 'Refuser',
                                        tone: 'danger',
                                        onConfirm: () => void handleModerateOffer(offer.offerId, 'REJECT'),
                                      },
                                      event.currentTarget
                                    )
                                  }
                                  disabled={isOfferDecisionPending(offer.offerId)}
                                  aria-busy={isActionPending(actionKeys.offerReject(offer.offerId))}
                                  className={BTN_DANGER_SOFT}
                                >
                                  {isActionPending(actionKeys.offerReject(offer.offerId))
                                    ? 'Traitement…'
                                    : 'Refuser'}
                                </button>
                              </div>
                            ) : (
                              <p className="text-right text-xs font-semibold text-[#78847F]">
                                Traitée
                              </p>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 3: USER MANAGEMENT */}
        {activeTab === 'users' && (
          <section className="rounded-[24px] border border-[#0B2C25]/10 bg-white p-5 shadow-[0_2px_16px_rgba(11,44,37,0.05)] lg:p-6">
            <div>
              <h2 className="text-[22px] font-extrabold tracking-tight">Utilisateurs & sanctions</h2>
              <p className="mt-0.5 text-sm text-[#78847F]">
                Suspendez ou réactivez les comptes clients et marchands.
              </p>
            </div>
            {renderSectionFeedback(
              'users',
              users.length > 0,
              'Chargement des utilisateurs…',
              <p className="mt-4 rounded-[20px] border border-dashed border-[#0B2C25]/15 bg-[#FAF6EE] p-8 text-center text-[15px] font-medium text-[#78847F]">
                Aucun utilisateur synchronisé pour l’instant.
              </p>,
              <RetryButton onClick={() => void loadUsers()} />
            )}
            {users.length > 0 && (
              <div className={TABLE_PANEL_CLASS}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[#0B2C25]/10 bg-[#FAF6EE]">
                        <th scope="col" className={TH_CLASS}>Utilisateur</th>
                        <th scope="col" className={TH_CLASS}>Rôle</th>
                        <th scope="col" className={TH_CLASS}>Statut</th>
                        <th scope="col" className={`${TH_CLASS} text-right`}>Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#0B2C25]/10">
                      {users.map((u) => {
                        const isSuspended = u.status === 'SUSPENDED';
                        const targetId = u.shopId || u.userId;
                        const suspensionPending = isActionPending(actionKeys.userSuspend(targetId));
                        return (
                          <tr key={u.userId} className="transition hover:bg-[#FFFAF0]/70">
                            <td className={TD_CLASS}>
                              <div className="flex items-center gap-3">
                                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0B2C25] text-sm font-extrabold text-white">
                                  {(u.name || 'U').charAt(0).toUpperCase()}
                                </span>
                                <div className="min-w-0">
                                  <p className="font-bold leading-snug">{u.name}</p>
                                  <p className="mt-0.5 break-all text-[12px] text-[#78847F]">
                                    {u.email ? `${u.email} · ` : ''}ID : {u.userId}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className={TD_CLASS}>
                              <span className="rounded-full bg-[#F1EDE3] px-2.5 py-1 text-[11px] font-bold text-[#0B2C25]">
                                {u.role === 'MERCHANT' ? 'Marchand' : u.role === 'CUSTOMER' ? 'Client' : u.role}
                              </span>
                            </td>
                            <td className={TD_CLASS}>
                              <StatusBadge status={u.status} />
                            </td>
                            <td className={TD_CLASS}>
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={(event) =>
                                    requestConfirmation(
                                      {
                                        key: actionKeys.userSuspend(targetId),
                                        title: isSuspended
                                          ? 'Réactiver ce compte ?'
                                          : 'Suspendre ce compte ?',
                                        description: (
                                          <>
                                            Le compte <strong>{u.name}</strong> ({u.role}) sera{' '}
                                            {isSuspended ? 'réactivé' : 'suspendu'}. Cible effective :{' '}
                                            <strong>{targetId}</strong>.
                                          </>
                                        ),
                                        confirmLabel: isSuspended
                                          ? 'Réactiver le compte'
                                          : 'Suspendre le compte',
                                        tone: isSuspended ? 'primary' : 'danger',
                                        onConfirm: () =>
                                          void handleSuspendOrReactivate(
                                            targetId,
                                            isSuspended,
                                            u.name,
                                            'user'
                                          ),
                                      },
                                      event.currentTarget
                                    )
                                  }
                                  disabled={suspensionPending}
                                  aria-busy={suspensionPending}
                                  className={isSuspended ? BTN_SOFT : BTN_DANGER_SOFT}
                                >
                                  {suspensionPending
                                    ? 'Traitement…'
                                    : isSuspended
                                      ? 'Réactiver le compte'
                                      : 'Suspendre le compte'}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 4: REPORTS */}
        {activeTab === 'reports' && (
          <section className="rounded-[24px] border border-[#0B2C25]/10 bg-white p-5 shadow-[0_2px_16px_rgba(11,44,37,0.05)] lg:p-6">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h2 className="text-[22px] font-extrabold tracking-tight">Signalements</h2>
                <p className="mt-0.5 text-sm text-[#78847F]">
                  Suspension automatique du marchand après{' '}
                  {dashboard?.kpis.suspensionThreshold ?? 5} signalements distincts.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {REPORT_STATUS_FILTERS.map((filter) => (
                  <button
                    key={filter.id}
                    type="button"
                    onClick={() => changeReportStatusFilter(filter.id)}
                    className={`inline-flex h-9 items-center justify-center rounded-full px-3.5 text-[13px] font-semibold transition ${
                      reportStatusFilter === filter.id
                        ? 'bg-[#0B2C25] text-white'
                        : 'border border-[#0B2C25]/15 bg-white text-[#0B2C25]/70 hover:bg-[#F6F1E7]'
                    }`}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
            </div>
            {renderSectionFeedback(
              'reports',
              reports.length > 0,
              'Chargement des signalements…',
              <p className="mt-4 rounded-[20px] border border-dashed border-[#0B2C25]/15 bg-[#FAF6EE] p-8 text-center text-[15px] font-medium text-[#78847F]">
                Aucun signalement pour ce filtre.
              </p>,
              <RetryButton onClick={() => void loadReports()} />
            )}
            {reports.length > 0 && (
              <div className={TABLE_PANEL_CLASS}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1000px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[#0B2C25]/10 bg-[#FAF6EE]">
                        <th scope="col" className={TH_CLASS}>Signalement</th>
                        <th scope="col" className={TH_CLASS}>Description & preuve</th>
                        <th scope="col" className={TH_CLASS}>Seuil</th>
                        <th scope="col" className={`${TH_CLASS} text-right`}>Décision</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#0B2C25]/10">
                      {reports.map((rep) => {
                        const pct = Math.min(
                          100,
                          Math.round((rep.distinctReportsCount / rep.suspensionThreshold) * 100)
                        );
                        const evidence = reportEvidence[rep.id];
                        const nearThreshold =
                          rep.distinctReportsCount >= rep.suspensionThreshold - 1;
                        const thresholdReached =
                          rep.distinctReportsCount >= rep.suspensionThreshold;
                        return (
                          <tr key={rep.id} className="transition hover:bg-[#FFFAF0]/70">
                            <td className={TD_CLASS}>
                              <div className="min-w-[190px] space-y-2">
                                <p className="font-bold leading-snug">
                                  {rep.shopName || rep.shopId}
                                </p>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded-full border border-[#E5CDBF] bg-[#FAE9E5] px-2.5 py-1 text-[11px] font-bold text-[#94483A]">
                                    {reportReasonLabel(rep.reason)}
                                  </span>
                                  <StatusBadge status={rep.status} />
                                </div>
                                <p className="text-xs text-[#78847F]">
                                  Par {rep.reporterName || rep.reporterId} ·{' '}
                                  {new Date(rep.createdAt).toLocaleDateString('fr-FR')}
                                </p>
                                <p className="break-all font-mono text-[11px] text-[#78847F]">
                                  {rep.shopId}
                                </p>
                              </div>
                            </td>
                            <td className={TD_CLASS}>
                              <div className="min-w-[320px] space-y-3">
                                <p className="text-[14px] leading-relaxed text-[#0B2C25]/85">
                                  {rep.description}
                                </p>
                                {rep.photoUrl ? (
                                  evidence?.status === 'loaded' ? (
                                    <img
                                      src={evidence.url}
                                      alt={`Preuve du signalement ${rep.id}`}
                                      className="max-h-56 w-auto max-w-full rounded-xl border border-[#0B2C25]/10 bg-black/5 object-contain"
                                    />
                                  ) : evidence?.status === 'loading' ? (
                                    <p role="status" className="text-xs text-[#78847F]">
                                      Chargement de la preuve…
                                    </p>
                                  ) : (
                                    <div className="flex flex-col items-start gap-2">
                                      <button
                                        type="button"
                                        onClick={() => void handleLoadReportEvidence(rep)}
                                        className={BTN_SOFT}
                                      >
                                        <Eye className="w-3.5 h-3.5" />
                                        Voir la preuve
                                      </button>
                                      {evidence?.status === 'error' && (
                                        <p role="alert" className="text-xs font-medium text-[#8A5B4C]">
                                          {evidence.message}
                                        </p>
                                      )}
                                    </div>
                                  )
                                ) : (
                                  <p className="flex items-center gap-1.5 text-xs text-[#78847F]">
                                    <ImageOff className="h-3.5 w-3.5" />
                                    Aucune preuve jointe.
                                  </p>
                                )}
                                {rep.status !== 'OPEN' && (rep.resolutionNote || rep.resolvedAt) && (
                                  <div className="space-y-1 rounded-xl border border-[#0B2C25]/10 bg-[#FAF6EE] px-3 py-2 text-[13px] leading-relaxed">
                                    {rep.resolutionNote && (
                                      <p>
                                        <span className="font-semibold">Note de résolution :</span>{' '}
                                        {rep.resolutionNote}
                                      </p>
                                    )}
                                    {rep.resolvedAt && (
                                      <p className="text-[#78847F]">
                                        Traité le{' '}
                                        {new Date(rep.resolvedAt).toLocaleString('fr-FR')}
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>
                            <td className={TD_CLASS}>
                              <div className="w-44 space-y-1.5">
                                <p className="text-[13px]">
                                  <span
                                    className={
                                      nearThreshold
                                        ? 'font-extrabold text-[#94483A]'
                                        : 'font-extrabold text-[#0B2C25]'
                                    }
                                  >
                                    {rep.distinctReportsCount} / {rep.suspensionThreshold}
                                  </span>{' '}
                                  <span className="text-[#78847F]">clients distincts</span>
                                </p>
                                <div className="h-2 overflow-hidden rounded-full bg-[#0B2C25]/10">
                                  <div
                                    className={`h-full rounded-full transition-all ${
                                      thresholdReached ? 'bg-[#B0634F]' : 'bg-[#0B2C25]'
                                    }`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <p className="text-[11px] text-[#78847F]">
                                  Seuil de suspension automatique
                                </p>
                              </div>
                            </td>
                            <td className={TD_CLASS}>
                              {rep.status === 'OPEN' ? (
                                <div className="flex min-w-[180px] flex-wrap items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={(event) =>
                                      openReportDecision(rep, 'RESOLVED', event.currentTarget)
                                    }
                                    disabled={isReportDecisionPending(rep.id)}
                                    aria-busy={isActionPending(actionKeys.reportResolve(rep.id))}
                                    className={BTN_PRIMARY}
                                  >
                                    {isActionPending(actionKeys.reportResolve(rep.id))
                                      ? 'Traitement…'
                                      : 'Marquer résolu'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(event) =>
                                      openReportDecision(rep, 'DISMISSED', event.currentTarget)
                                    }
                                    disabled={isReportDecisionPending(rep.id)}
                                    aria-busy={isActionPending(actionKeys.reportDismiss(rep.id))}
                                    className={BTN_SOFT}
                                  >
                                    {isActionPending(actionKeys.reportDismiss(rep.id))
                                      ? 'Traitement…'
                                      : 'Classer sans suite'}
                                  </button>
                                </div>
                              ) : (
                                <span className="block text-right text-xs text-[#78847F]">
                                  Aucune action
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {reportPagination && (
              <div className="mt-4 flex flex-col gap-3 border-t border-[#0B2C25]/10 pt-4 text-xs font-medium sm:flex-row sm:items-center sm:justify-between">
                <span className="text-[#78847F]">
                  Page {reportPage} / {reportPagination.totalPages} ·{' '}
                  {reportPagination.total} signalement(s) · {reportPagination.limit} par page
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => changeReportPage(reportPage - 1)}
                    disabled={reportPage <= 1 || sectionState.reports.loading}
                    className={BTN_SOFT}
                  >
                    Précédent
                  </button>
                  <button
                    type="button"
                    onClick={() => changeReportPage(reportPage + 1)}
                    disabled={
                      reportPage >= reportPagination.totalPages ||
                      sectionState.reports.loading
                    }
                    className={BTN_SOFT}
                  >
                    Suivant
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 5: REVIEWS MODERATION */}
        {activeTab === 'reviews' && (
          <section className="rounded-[24px] border border-[#0B2C25]/10 bg-white p-5 shadow-[0_2px_16px_rgba(11,44,37,0.05)] lg:p-6">
            <div>
              <h2 className="text-[22px] font-extrabold tracking-tight">Avis clients</h2>
              <p className="mt-0.5 text-sm text-[#78847F]">
                Modérez les avis vérifiés publiés sur les boutiques.
              </p>
            </div>
            {renderSectionFeedback(
              'reviews',
              adminReviews.length > 0,
              'Chargement des avis…',
              <p className="mt-4 rounded-[20px] border border-dashed border-[#0B2C25]/15 bg-[#FAF6EE] p-8 text-center text-[15px] font-medium text-[#78847F]">
                Aucun avis enregistré.
              </p>,
              <RetryButton onClick={() => void loadReviews()} />
            )}
            {adminReviews.length > 0 && (
              <div className={TABLE_PANEL_CLASS}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[860px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[#0B2C25]/10 bg-[#FAF6EE]">
                        <th scope="col" className={TH_CLASS}>Client</th>
                        <th scope="col" className={TH_CLASS}>Boutique</th>
                        <th scope="col" className={TH_CLASS}>Note</th>
                        <th scope="col" className={TH_CLASS}>Commentaire</th>
                        <th scope="col" className={`${TH_CLASS} text-right`}>Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#0B2C25]/10">
                      {adminReviews.map((rev) => (
                        <tr key={rev.id} className="transition hover:bg-[#FFFAF0]/70">
                          <td className={TD_CLASS}>
                            <div className="flex items-center gap-3">
                              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0B2C25] text-sm font-extrabold text-white">
                                {(rev.customerName || 'C').charAt(0).toUpperCase()}
                              </span>
                              <div className="min-w-0">
                                <p className="font-bold leading-snug">
                                  {rev.customerName || rev.customerId}
                                </p>
                                <p className="mt-0.5 break-all font-mono text-[11px] text-[#78847F]">
                                  {rev.customerId}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className={TD_CLASS}>
                            <span className="inline-flex max-w-[220px] items-center rounded-full bg-[#F1EDE3] px-2.5 py-1 text-[11px] font-semibold text-[#0B2C25]/70">
                              <span className="truncate">{rev.shopId}</span>
                            </span>
                          </td>
                          <td className={TD_CLASS}>
                            <span
                              className="inline-flex items-center gap-0.5 whitespace-nowrap"
                              aria-label={`Note ${rev.rating} sur 5`}
                            >
                              {[1, 2, 3, 4, 5].map((star) => (
                                <Star
                                  key={star}
                                  className={`h-4 w-4 ${
                                    star <= rev.rating
                                      ? 'fill-[#0B2C25] text-[#0B2C25]'
                                      : 'text-[#0B2C25]/20'
                                  }`}
                                />
                              ))}
                              <span className="ml-1 text-xs font-bold text-[#0B2C25]">
                                {rev.rating}/5
                              </span>
                            </span>
                          </td>
                          <td className={TD_CLASS}>
                            <p
                              className={`max-w-[420px] text-[14px] leading-relaxed ${
                                rev.comment ? 'text-[#0B2C25]/85' : 'text-[#78847F]'
                              }`}
                            >
                              {rev.comment || '(Sans commentaire)'}
                            </p>
                          </td>
                          <td className={TD_CLASS}>
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={(event) =>
                                  requestConfirmation(
                                    {
                                      key: actionKeys.reviewDelete(rev.id),
                                      title: 'Supprimer cet avis ?',
                                      description: (
                                        <>
                                          L’avis de{' '}
                                          <strong>{rev.customerName || rev.customerId}</strong> ({rev.rating}/5)
                                          sera supprimé et la note moyenne recalculée. Cette action est
                                          définitive.
                                        </>
                                      ),
                                      confirmLabel: 'Supprimer l’avis',
                                      tone: 'danger',
                                      onConfirm: () => void handleDeleteReview(rev.id),
                                    },
                                    event.currentTarget
                                  )
                                }
                                disabled={isActionPending(actionKeys.reviewDelete(rev.id))}
                                aria-busy={isActionPending(actionKeys.reviewDelete(rev.id))}
                                className={BTN_DANGER_SOFT}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                {isActionPending(actionKeys.reviewDelete(rev.id))
                                  ? 'Suppression…'
                                  : 'Supprimer l’avis'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 6: MANUAL OCR QUEUE */}
        {activeTab === 'ocr' && (
          <section className="rounded-[24px] border border-[#0B2C25]/10 bg-white p-5 shadow-[0_2px_16px_rgba(11,44,37,0.05)] lg:p-6">
            <div>
              <h2 className="text-[22px] font-extrabold tracking-tight">File OCR manuelle</h2>
              <p className="mt-0.5 text-sm text-[#78847F]">
                Dates illisibles, confiance inférieure à 70 %, ou OCR indisponible
                (vérification restée en attente) — validation humaine requise.
                Accès direct : <span className="font-mono">/admin?tab=ocr</span>
              </p>
            </div>
            {renderSectionFeedback(
              'ocr',
              dateChecks.length > 0,
              'Chargement de la file OCR…',
              <p className="mt-4 rounded-[20px] border border-dashed border-[#0B2C25]/15 bg-[#FAF6EE] p-8 text-center text-[15px] font-medium text-[#78847F]">
                Aucune offre en attente de vérification OCR manuelle.
              </p>,
              <RetryButton onClick={() => void loadDateChecks()} />
            )}
            {dateChecks.length > 0 && (
              <div className={TABLE_PANEL_CLASS}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[980px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[#0B2C25]/10 bg-[#FAF6EE]">
                        <th scope="col" className={TH_CLASS}>Offre</th>
                        <th scope="col" className={TH_CLASS}>Photo</th>
                        <th scope="col" className={TH_CLASS}>Dates</th>
                        <th scope="col" className={TH_CLASS}>Confiance</th>
                        <th scope="col" className={`${TH_CLASS} text-right`}>Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#0B2C25]/10">
                      {dateChecks.map((dc) => {
                        const confidencePct = Math.round((dc.confidence ?? 0) * 100);
                        const lowConfidence = (dc.confidence ?? 0) < 0.7;
                        const datesMatch = Boolean(
                          dc.extractedDate && dc.typedDate === dc.extractedDate
                        );
                        return (
                          <tr key={dc.id} className="transition hover:bg-[#FFFAF0]/70">
                            <td className={TD_CLASS}>
                              <div className="flex items-center gap-3">
                                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#F1EDE3] text-[#0B2C25]">
                                  <ScanText className="h-5 w-5" />
                                </span>
                                <div className="min-w-0">
                                  <p className="font-bold leading-snug">
                                    {dc.title || `Offre ${dc.offerId}`}
                                  </p>
                                  <p className="mt-0.5 text-[12px] text-[#78847F]">
                                    Boutique : {dc.shopId}
                                  </p>
                                  <p className="mt-0.5 break-all font-mono text-[11px] text-[#78847F]">
                                    {dc.offerId}
                                  </p>
                                  {dc.status === 'PENDING' && (
                                    <p className="mt-1 inline-flex rounded-full bg-[#FBF3DE] px-2 py-0.5 text-[10px] font-bold text-[#9A6B14]">
                                      OCR non effectué — à confirmer manuellement
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className={TD_CLASS}>
                              <OcrThumb src={dc.photoUrl} alt="Date de péremption" />
                            </td>
                            <td className={TD_CLASS}>
                              <div className="min-w-[240px] space-y-2">
                                <div className="rounded-2xl border border-[#0B2C25]/10 bg-[#FAF6EE] p-3">
                                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#78847F]">
                                    Date saisie commerçant
                                  </p>
                                  <p className="mt-0.5 font-extrabold">{dc.typedDate}</p>
                                  <p className="mt-2 text-[11px] font-bold uppercase tracking-wide text-[#78847F]">
                                    Date extraite OCR
                                  </p>
                                  <p className="mt-0.5 font-extrabold">
                                    {dc.extractedDate || 'Illisible'}
                                  </p>
                                </div>
                                {dc.extractedDate &&
                                  (datesMatch ? (
                                    <p className="inline-flex items-center gap-1.5 rounded-full bg-[#E4F0E8] px-2.5 py-1 text-[11px] font-bold text-[#2F5D46]">
                                      <CheckCircle2 className="h-3.5 w-3.5" /> Dates concordantes
                                    </p>
                                  ) : (
                                    <p className="inline-flex items-center gap-1.5 rounded-full bg-[#EFE9DC] px-2.5 py-1 text-[11px] font-bold text-[#6B6353]">
                                      <Info className="h-3.5 w-3.5" /> Écart entre la date saisie et l’OCR
                                    </p>
                                  ))}
                                {dc.rawOcrText && (
                                  <p className="max-w-[300px] break-words rounded-xl bg-[#FAF6EE] p-2.5 font-mono text-[11px] leading-relaxed text-[#0B2C25]/70">
                                    Texte brut : {dc.rawOcrText}
                                  </p>
                                )}
                              </div>
                            </td>
                            <td className={TD_CLASS}>
                              <div className="w-36 space-y-1.5">
                                <p className="text-[20px] font-extrabold leading-none">
                                  {confidencePct}
                                  <span className="text-sm font-bold text-[#78847F]"> %</span>
                                </p>
                                <div className="h-2 overflow-hidden rounded-full bg-[#E9E2D6]">
                                  <div
                                    className={`h-full rounded-full transition-all ${
                                      lowConfidence ? 'bg-[#B0634F]' : 'bg-[#0B2C25]'
                                    }`}
                                    style={{ width: `${confidencePct}%` }}
                                  />
                                </div>
                                <p className="text-[11px] font-semibold text-[#78847F]">
                                  {lowConfidence
                                    ? 'À vérifier manuellement'
                                    : 'Lecture lisible'}
                                </p>
                              </div>
                            </td>
                            <td className={TD_CLASS}>
                              <div className="flex min-w-[230px] flex-wrap items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={(event) =>
                                    requestConfirmation(
                                      {
                                        key: actionKeys.ocrApprove(dc.id),
                                        title: 'Valider cette date ?',
                                        description: (
                                          <>
                                            La date saisie <strong>{dc.typedDate}</strong> et la date OCR{' '}
                                            <strong>{dc.extractedDate || 'illisible'}</strong> seront validées
                                            et publiées.
                                          </>
                                        ),
                                        confirmLabel: 'Valider la date',
                                        tone: 'primary',
                                        onConfirm: () => void handleDecideOcr(dc.id, 'APPROVE'),
                                      },
                                      event.currentTarget
                                    )
                                  }
                                  disabled={isOcrDecisionPending(dc.id)}
                                  aria-busy={isActionPending(actionKeys.ocrApprove(dc.id))}
                                  className={BTN_PRIMARY}
                                >
                                  {isActionPending(actionKeys.ocrApprove(dc.id))
                                    ? 'Traitement…'
                                    : 'Valider la date (Publier)'}
                                </button>
                                <button
                                  type="button"
                                  onClick={(event) =>
                                    requestConfirmation(
                                      {
                                        key: actionKeys.ocrReject(dc.id),
                                        title: 'Refuser cette offre ?',
                                        description: (
                                          <>
                                            L’offre liée à cette vérification OCR sera refusée.
                                          </>
                                        ),
                                        confirmLabel: 'Refuser l’offre',
                                        tone: 'danger',
                                        onConfirm: () => void handleDecideOcr(dc.id, 'REJECT'),
                                      },
                                      event.currentTarget
                                    )
                                  }
                                  disabled={isOcrDecisionPending(dc.id)}
                                  aria-busy={isActionPending(actionKeys.ocrReject(dc.id))}
                                  className={BTN_DANGER_SOFT}
                                >
                                  {isActionPending(actionKeys.ocrReject(dc.id))
                                    ? 'Traitement…'
                                    : 'Refuser l’offre'}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 7: MODERATION LOGS */}
        {activeTab === 'logs' && (
          <section className="rounded-[24px] border border-[#0B2C25]/10 bg-white p-5 shadow-[0_2px_16px_rgba(11,44,37,0.05)] lg:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[22px] font-extrabold tracking-tight">Journal d’audit</h2>
                <p className="mt-0.5 text-sm text-[#78847F]">
                  Retrouvez chaque action de modération, son auteur et sa cible.
                </p>
              </div>
              <button
                type="button"
                onClick={refreshAuditLogs}
                disabled={auditState.loading}
                className={BTN_SOFT}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Actualiser
              </button>
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                applyAuditFilters();
              }}
              className="mt-5 rounded-[20px] border border-[#0B2C25]/10 bg-[#FAF6EE] p-4"
            >
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <AuditFilterInput
                  label="Action"
                  value={auditFilterDraft.action}
                  onChange={(value) => updateAuditFilterDraft('action', value)}
                  placeholder="MERCHANT_APPROVED"
                  maxLength={100}
                  listId="audit-action-options"
                />
                <AuditFilterInput
                  label="Acteur"
                  value={auditFilterDraft.actorId}
                  onChange={(value) => updateAuditFilterDraft('actorId', value)}
                  placeholder="ID admin ou SYSTEM"
                  maxLength={100}
                />
                <AuditFilterInput
                  label="Type de cible"
                  value={auditFilterDraft.targetType}
                  onChange={(value) => updateAuditFilterDraft('targetType', value)}
                  placeholder="SHOP"
                  maxLength={100}
                  listId="audit-target-type-options"
                />
                <AuditFilterInput
                  label="ID de cible"
                  value={auditFilterDraft.targetId}
                  onChange={(value) => updateAuditFilterDraft('targetId', value)}
                  placeholder="Boutique, signalement…"
                  maxLength={100}
                />
                <AuditFilterInput
                  label="Recherche"
                  value={auditFilterDraft.q}
                  onChange={(value) => updateAuditFilterDraft('q', value)}
                  placeholder="Motif, action, type ou ID"
                  maxLength={200}
                />
                <AuditFilterInput
                  label="Du (UTC)"
                  value={auditFilterDraft.from}
                  onChange={(value) => updateAuditFilterDraft('from', value)}
                  type="date"
                />
                <AuditFilterInput
                  label="Au (UTC)"
                  value={auditFilterDraft.to}
                  onChange={(value) => updateAuditFilterDraft('to', value)}
                  type="date"
                />
              </div>
              <datalist id="audit-action-options">
                {AUDIT_ACTION_SUGGESTIONS.map((action) => (
                  <option key={action} value={action} />
                ))}
              </datalist>
              <datalist id="audit-target-type-options">
                {AUDIT_TARGET_TYPE_SUGGESTIONS.map((targetType) => (
                  <option key={targetType} value={targetType} />
                ))}
              </datalist>
              {auditValidationError && (
                <p role="alert" className="mt-3 text-xs font-medium text-[#8A5B4C]">
                  {auditValidationError}
                </p>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button type="submit" disabled={auditState.loading} className={BTN_PRIMARY}>
                  Filtrer
                </button>
                <button
                  type="button"
                  onClick={resetAuditFilters}
                  disabled={auditState.loading}
                  className={BTN_SOFT}
                >
                  Réinitialiser
                </button>
                <span className="text-[11px] text-[#78847F]">
                  Une date seule couvre la journée concernée en UTC · {AUDIT_PAGE_SIZE} entrées par page.
                </span>
              </div>
            </form>

            {auditState.loading && auditLogs.length === 0 && (
              <div className="mt-4">
                <SectionLoading label="Chargement du journal d’audit…" />
              </div>
            )}
            {auditState.error && (
              <div className="mt-4">
                <SectionError
                  message={auditState.error}
                  action={<RetryButton onClick={refreshAuditLogs} />}
                />
              </div>
            )}
            {auditState.loading && auditLogs.length > 0 && (
              <p role="status" className="mt-3 text-xs font-medium text-[#78847F]">
                Actualisation du journal d’audit…
              </p>
            )}
            {!auditState.loading && !auditState.error && auditLogs.length === 0 && (
              <div className="mt-4 rounded-[20px] border border-dashed border-[#0B2C25]/15 bg-[#FAF6EE] p-8">
                <p className="text-center text-[15px] font-medium text-[#78847F]">
                  Aucune action journalisée pour ces critères.
                </p>
              </div>
            )}

            {auditLogs.length > 0 && (
              <div className={TABLE_PANEL_CLASS}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[#0B2C25]/10 bg-[#FAF6EE]">
                        <th scope="col" className={TH_CLASS}>Action</th>
                        <th scope="col" className={TH_CLASS}>Cible</th>
                        <th scope="col" className={TH_CLASS}>Acteur</th>
                        <th scope="col" className={TH_CLASS}>Date</th>
                        <th scope="col" className={`${TH_CLASS} text-right`}>Détails</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#0B2C25]/10">
                      {auditLogs.map((log) => {
                        const expanded = Boolean(auditExpanded[log.id]);
                        const label = auditActionLabel(log.action);
                        return (
                          <React.Fragment key={log.id}>
                            <tr className="transition hover:bg-[#FFFAF0]/70">
                              <td className={TD_CLASS}>
                                <p className="font-bold leading-snug">{label}</p>
                                {label !== log.action && (
                                  <p className="mt-0.5 break-all font-mono text-[11px] text-[#78847F]">
                                    {log.action}
                                  </p>
                                )}
                              </td>
                              <td className={TD_CLASS}>
                                <p className="break-all text-[13px] font-medium">
                                  {log.targetType} · {log.targetId}
                                </p>
                                {log.reason && (
                                  <p className="mt-1 break-words text-xs text-[#78847F]">
                                    Motif : {log.reason}
                                  </p>
                                )}
                              </td>
                              <td className={TD_CLASS}>
                                <p className="break-all text-[13px]">
                                  {log.actorRole} · {log.actorId}
                                </p>
                              </td>
                              <td className={TD_CLASS}>
                                <span className="whitespace-nowrap text-[13px] text-[#5F6B66]">
                                  {new Date(log.createdAt).toLocaleString('fr-FR')}
                                </span>
                              </td>
                              <td className={TD_CLASS}>
                                <div className="flex justify-end">
                                  <button
                                    type="button"
                                    onClick={() => toggleAuditDetails(log.id)}
                                    aria-expanded={expanded}
                                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#0B2C25]/15 bg-white px-3 text-xs font-semibold text-[#0B2C25] transition hover:bg-[#F6F1E7]"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                    {expanded ? 'Masquer' : 'Voir'}
                                  </button>
                                </div>
                              </td>
                            </tr>
                            {expanded && (
                              <tr className="bg-[#FFFAF0]/70">
                                <td colSpan={5} className="px-4 py-4">
                                  <div className="space-y-3 rounded-2xl border border-[#0B2C25]/10 bg-white p-4">
                                    <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
                                      <div className="min-w-0">
                                        <dt className="text-[11px] font-bold uppercase tracking-wide text-[#78847F]">
                                          ID du log
                                        </dt>
                                        <dd className="mt-0.5 break-all font-mono text-[#0B2C25]">
                                          {log.id}
                                        </dd>
                                      </div>
                                      <div className="min-w-0">
                                        <dt className="text-[11px] font-bold uppercase tracking-wide text-[#78847F]">
                                          Action (code)
                                        </dt>
                                        <dd className="mt-0.5 break-all font-mono text-[#0B2C25]">
                                          {log.action}
                                        </dd>
                                      </div>
                                      <div className="min-w-0">
                                        <dt className="text-[11px] font-bold uppercase tracking-wide text-[#78847F]">
                                          Acteur
                                        </dt>
                                        <dd className="mt-0.5 break-all text-[#0B2C25]">
                                          {log.actorRole} · {log.actorId}
                                        </dd>
                                      </div>
                                      <div className="min-w-0">
                                        <dt className="text-[11px] font-bold uppercase tracking-wide text-[#78847F]">
                                          Cible
                                        </dt>
                                        <dd className="mt-0.5 break-all text-[#0B2C25]">
                                          {log.targetType} · {log.targetId}
                                        </dd>
                                      </div>
                                      <div className="min-w-0">
                                        <dt className="text-[11px] font-bold uppercase tracking-wide text-[#78847F]">
                                          Motif
                                        </dt>
                                        <dd className="mt-0.5 break-words text-[#0B2C25]">
                                          {log.reason || 'Non renseigné'}
                                        </dd>
                                      </div>
                                      <div className="min-w-0">
                                        <dt className="text-[11px] font-bold uppercase tracking-wide text-[#78847F]">
                                          Horodatage (UTC)
                                        </dt>
                                        <dd className="mt-0.5 break-all font-mono text-[#0B2C25]">
                                          {log.createdAt}
                                        </dd>
                                      </div>
                                    </dl>
                                    <div>
                                      <h4 className="mb-1 text-[11px] font-bold uppercase tracking-wider text-[#78847F]">
                                        Métadonnées
                                      </h4>
                                      {renderAuditMetadata(log.metadata)}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {auditPagination && (
              <div className="mt-4 flex flex-col gap-3 border-t border-[#0B2C25]/10 pt-4 text-xs font-medium sm:flex-row sm:items-center sm:justify-between">
                <span className="text-[#78847F]">
                  Page {auditPage} / {auditPagination.totalPages} ·{' '}
                  {auditPagination.total} entrée(s) · {auditPagination.limit} par page
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => changeAuditPage(auditPage - 1)}
                    disabled={auditPage <= 1 || auditState.loading}
                    className={BTN_SOFT}
                  >
                    Précédent
                  </button>
                  <button
                    type="button"
                    onClick={() => changeAuditPage(auditPage + 1)}
                    disabled={auditPage >= auditPagination.totalPages || auditState.loading}
                    className={BTN_SOFT}
                  >
                    Suivant
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

      </main>
      </div>

      {/* MODAL: MERCHANT DETAILS ERROR */}
      {detailError && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            role="alert"
            className="w-full max-w-md rounded-3xl bg-[#FFFAF0] p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-lg font-bold">Détails indisponibles</h3>
            <p className="text-sm text-[#8A5B4C]">{detailError}</p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setDetailError(null)}
                className="px-4 py-2 rounded-xl bg-[#0B2C25] text-white text-xs font-semibold"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: MERCHANT DETAILS */}
      {detailModalData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-3xl bg-[#FFFAF0] p-6 shadow-2xl space-y-4 relative max-h-[90vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setDetailModalData(null)}
              className="absolute right-5 top-5 p-1 rounded-full hover:bg-black/5"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-3">
              <Store className="w-5 h-5 text-[#0B2C25]" />
              <h3 className="text-lg font-bold">{detailModalData.merchant.shopName}</h3>
              <StatusBadge status={detailModalData.merchant.status} />
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs bg-white p-4 rounded-2xl border border-[#0B2C25]/10">
              <p><strong>Shop ID :</strong> {detailModalData.merchant.shopId}</p>
              <p><strong>User ID :</strong> {detailModalData.merchant.userId}</p>
              <p><strong>Adresse :</strong> {detailModalData.merchant.address || 'N/A'}</p>
              <p><strong>Téléphone :</strong> {detailModalData.merchant.phone || 'N/A'}</p>
              <p>
                <strong>Note moyenne :</strong> {detailModalData.rating.averageRating.toFixed(1)} ★ (
                {detailModalData.rating.totalReviews} avis)
              </p>
              <p>
                <strong>Signalements :</strong> {detailModalData.merchant.distinctReportsCount}/
                {detailModalData.merchant.suspensionThreshold}
              </p>
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#78847F] mb-2">
                Historique des sanctions ({detailModalData.sanctions.length})
              </h4>
              {detailModalData.sanctions.length === 0 ? (
                <p className="text-xs text-[#78847F]">Aucune sanction enregistrée.</p>
              ) : (
                <div className="space-y-2">
                  {detailModalData.sanctions.map((s) => (
                    <div key={s.id} className="text-xs bg-white p-3 rounded-xl border border-[#0B2C25]/10">
                      <strong>{s.type}</strong> · {s.reason} ({s.automatic ? 'Auto' : 'Manuel'})
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: 3 DOCUMENTS */}
      {docModalShop && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-xl rounded-3xl bg-[#FFFAF0] p-6 shadow-2xl space-y-4 relative">
            <button
              type="button"
              onClick={() => {
                setDocModalShop(null);
                setDocError(null);
                setShopDocs([]);
              }}
              className="absolute right-5 top-5 p-1 rounded-full hover:bg-black/5"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2.5">
              <FileText className="w-5 h-5 text-[#0B2C25]" />
              <h3 className="text-lg font-bold">
                Pièces justificatives — {docModalShop.shopName}
              </h3>
            </div>
            {docError && (
              <p role="alert" className="text-xs font-medium text-[#8A5B4C]">{docError}</p>
            )}
            {docsLoading ? (
              <p role="status" className="text-sm text-[#78847F]">
                Chargement des documents…
              </p>
            ) : docError ? null : shopDocs.length === 0 ? (
              <p className="text-sm text-[#78847F]">
                Aucun document téléversé pour le moment.
              </p>
            ) : (
              <div className="space-y-3">
                {shopDocs.map((doc, idx) => (
                  <div
                    key={doc.id || idx}
                    className="flex items-center justify-between rounded-2xl bg-white border border-[#0B2C25]/10 p-4"
                  >
                    <div>
                      <p className="text-xs font-bold text-[#0B2C25]">{doc.type}</p>
                      <p className="text-sm font-medium text-[#0B2C25]">
                        {doc.originalName || doc.filename || doc.fileUrl}
                      </p>
                    </div>
                    {doc.filename && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadDocument(doc)}
                        disabled={downloadingDoc === (doc.id || doc.filename)}
                        className="px-3 py-1.5 rounded-xl bg-[#0B2C25] text-white text-xs font-semibold disabled:opacity-60 disabled:cursor-wait"
                      >
                        {downloadingDoc === (doc.id || doc.filename)
                          ? 'Chargement…'
                          : 'Télécharger'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: REJECT REASON */}
      {rejectShop && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            ref={rejectDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="reject-merchant-title"
            aria-busy={rejectPending}
            tabIndex={-1}
            onKeyDown={(event) =>
              handleDialogKeyDown(event, rejectDialogRef.current, () => closeRejectModal())
            }
            onSubmit={handleRejectMerchant}
            className="w-full max-w-md rounded-3xl bg-[#FFFAF0] p-6 shadow-2xl space-y-4"
          >
            <h3 id="reject-merchant-title" className="text-lg font-bold">
              Rejeter {rejectShop.shopName}
            </h3>
            <label
              htmlFor="reject-merchant-reason"
              className="block text-xs font-semibold text-[#0B2C25]/75"
            >
              Motif du rejet
            </label>
            <textarea
              id="reject-merchant-reason"
              ref={rejectTextareaRef}
              rows={3}
              required
              minLength={5}
              disabled={rejectPending}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              aria-invalid={Boolean(rejectError)}
              aria-describedby={rejectError ? 'reject-merchant-error' : undefined}
              placeholder="Indiquez le motif de refus (ex: Registre du commerce illisible)..."
              className="w-full rounded-2xl bg-white border border-[#0B2C25]/15 p-3 text-sm disabled:opacity-60"
            />
            {rejectError && (
              <p
                id="reject-merchant-error"
                role="alert"
                className="rounded-xl border border-[#F0CFC2] bg-[#FDF1ED] px-3 py-2 text-xs font-medium text-[#94483A]"
              >
                {rejectError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => closeRejectModal()}
                disabled={rejectPending}
                className="px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={rejectPending}
                aria-busy={rejectPending}
                className="inline-flex h-10 items-center justify-center rounded-xl bg-[#B0634F] px-4 text-sm font-semibold text-white transition hover:bg-[#96503F] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {rejectPending ? 'Rejet en cours…' : 'Confirmer le rejet'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: REPORT RESOLUTION NOTE */}
      {reportDecision && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            ref={reportDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-decision-title"
            aria-describedby="report-decision-description"
            aria-busy={reportDecisionPending}
            tabIndex={-1}
            onKeyDown={(event) =>
              handleDialogKeyDown(event, reportDialogRef.current, () =>
                closeReportDecision()
              )
            }
            onSubmit={handleResolveReport}
            className="w-full max-w-md rounded-3xl bg-[#FFFAF0] p-6 shadow-2xl space-y-4"
          >
            <h3 id="report-decision-title" className="text-lg font-bold">
              {reportDecision.status === 'RESOLVED'
                ? 'Marquer ce signalement comme résolu ?'
                : 'Classer ce signalement sans suite ?'}
            </h3>
            <p id="report-decision-description" className="text-sm text-[#0B2C25]/80">
              Le signalement de{' '}
              <strong>
                {reportDecision.report.shopName || reportDecision.report.shopId}
              </strong>{' '}
              ({reportDecision.report.reason}) sera{' '}
              {reportDecision.status === 'RESOLVED'
                ? 'marqué comme résolu.'
                : 'clôturé sans résolution.'}
            </p>
            <label
              htmlFor="report-resolution-note"
              className="block text-xs font-semibold text-[#0B2C25]/75"
            >
              Note de résolution (optionnel)
            </label>
            <textarea
              id="report-resolution-note"
              ref={reportNoteRef}
              rows={3}
              maxLength={1000}
              disabled={reportDecisionPending}
              value={reportResolutionNote}
              onChange={(e) => setReportResolutionNote(e.target.value)}
              aria-invalid={Boolean(reportDecisionError)}
              aria-describedby={reportDecisionError ? 'report-decision-error' : undefined}
              placeholder="Ex: preuve insuffisante, boutique contactée…"
              className="w-full rounded-2xl bg-white border border-[#0B2C25]/15 p-3 text-sm disabled:opacity-60"
            />
            {reportDecisionError && (
              <p
                id="report-decision-error"
                role="alert"
                className="rounded-xl border border-[#F0CFC2] bg-[#FDF1ED] px-3 py-2 text-xs font-medium text-[#94483A]"
              >
                {reportDecisionError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => closeReportDecision()}
                disabled={reportDecisionPending}
                className="px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={reportDecisionPending}
                aria-busy={reportDecisionPending}
                className={`px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed ${
                  reportDecision.status === 'RESOLVED'
                    ? 'bg-[#0B2C25] hover:bg-[#1E332C]'
                    : 'bg-[#B0634F] hover:bg-[#96503F]'
                }`}
              >
                {reportDecisionPending
                  ? 'Traitement…'
                  : reportDecision.status === 'RESOLVED'
                    ? 'Confirmer la résolution'
                    : 'Confirmer le classement'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: ACTION CONFIRMATION */}
      {confirmation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            ref={confirmationDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="action-confirmation-title"
            aria-describedby="action-confirmation-description"
            tabIndex={-1}
            onKeyDown={(event) =>
              handleDialogKeyDown(event, confirmationDialogRef.current, closeConfirmation)
            }
            className="w-full max-w-md rounded-3xl bg-[#FFFAF0] p-6 shadow-2xl space-y-4"
          >
            <h3 id="action-confirmation-title" className="text-lg font-bold">
              {confirmation.title}
            </h3>
            <div
              id="action-confirmation-description"
              className="text-sm text-[#0B2C25]/80 space-y-2"
            >
              {confirmation.description}
            </div>
            <div className="flex justify-end gap-2">
              <button
                ref={confirmationCancelRef}
                type="button"
                onClick={closeConfirmation}
                disabled={confirmationPending}
                className="px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={confirmAction}
                disabled={confirmationPending}
                className={`px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-60 disabled:cursor-not-allowed ${
                  confirmation.tone === 'danger'
                    ? 'bg-[#B0634F] hover:bg-[#96503F]'
                    : 'bg-[#0B2C25] hover:bg-[#1E332C]'
                }`}
              >
                {confirmation.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const SectionLoading: React.FC<{ label: string }> = ({ label }) => (
  <p role="status" className="rounded-[20px] border border-dashed border-[#0B2C25]/15 bg-white/70 px-5 py-6 text-sm font-medium text-[#78847F]">
    {label}
  </p>
);

const SectionError: React.FC<{
  message: string;
  action?: React.ReactNode;
}> = ({ message, action }) => (
  <div
    role="alert"
    className="flex flex-col gap-3 rounded-[20px] border border-[#F0CFC2] bg-[#FDF1ED] px-5 py-4 text-sm font-medium text-[#94483A] sm:flex-row sm:items-center sm:justify-between"
  >
    <span>{message}</span>
    {action}
  </div>
);

const RetryButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#EFC9BE] bg-white px-4 text-sm font-semibold text-[#94483A] transition hover:bg-[#FDF1ED]"
  >
    <RotateCcw className="h-3.5 w-3.5" />
    Réessayer
  </button>
);

const KpiCard: React.FC<{
  label: string;
  value: React.ReactNode;
  accent: string;
  icon: React.ReactNode;
  dark?: boolean;
}> = ({ label, value, accent, icon, dark }) => (
  <div
    className={`flex items-center gap-3.5 rounded-2xl p-4 ${
      dark ? 'bg-[#0B2C25]' : 'bg-[#F8F4EC]'
    }`}
  >
    <div
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
        dark ? 'bg-white/10 text-white' : accent
      }`}
    >
      {icon}
    </div>
    <div className="min-w-0">
      <p
        className={`text-[26px] font-extrabold leading-none ${
          dark ? 'text-white' : 'text-[#0B2C25]'
        }`}
      >
        {value}
      </p>
      <p
        className={`mt-1.5 text-[11px] font-semibold uppercase tracking-wide ${
          dark ? 'text-white/60' : 'text-[#78847F]'
        }`}
      >
        {label}
      </p>
    </div>
  </div>
);

const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const styles: Record<string, string> = {
    PENDING: 'bg-[#EFE9DC] text-[#6B6353]',
    MANUAL_REVIEW: 'bg-[#EFE9DC] text-[#6B6353]',
    APPROVED: 'bg-[#E4F0E8] text-[#2F5D46]',
    ACTIVE: 'bg-[#E4F0E8] text-[#2F5D46]',
    REJECTED: 'bg-[#FAE9E5] text-[#94483A]',
    SUSPENDED: 'bg-[#FAE9E5] text-[#94483A]',
    OPEN: 'bg-[#EFE9DC] text-[#6B6353]',
    RESOLVED: 'bg-[#E4F0E8] text-[#2F5D46]',
    DISMISSED: 'bg-[#F1EDE3] text-[#5F6B66]',
    ARCHIVED: 'bg-[#F1EDE3] text-[#5F6B66]',
  };
  const labels: Record<string, string> = {
    PENDING: 'En attente',
    MANUAL_REVIEW: 'Vérification manuelle',
    APPROVED: 'Approuvée',
    ACTIVE: 'Actif',
    REJECTED: 'Refusée',
    SUSPENDED: 'Suspendue',
    OPEN: 'Ouvert',
    RESOLVED: 'Résolu',
    DISMISSED: 'Classé',
    ARCHIVED: 'Archivé',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold ${
        styles[status] || 'bg-[#F1EDE3] text-[#5F6B66]'
      }`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {labels[status] || status}
    </span>
  );
};
export default AdminDashboardPage;
