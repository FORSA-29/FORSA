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
} from 'lucide-react';
import { TrustApi } from '../services/trustApi';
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
  { id: 'OPEN', label: 'OPEN' },
  { id: 'RESOLVED', label: 'RESOLVED' },
  { id: 'DISMISSED', label: 'DISMISSED' },
  { id: 'ARCHIVED', label: 'ARCHIVED' },
];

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
    <label className="text-xs font-semibold text-[#0B2C25]">
      {label}
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        list={listId}
        className="mt-1 w-full rounded-xl border border-[#0B2C25]/15 bg-white px-3 py-2 text-sm font-normal text-[#0B2C25] placeholder:text-[#78847F]/70 focus:outline-none focus:ring-2 focus:ring-[#17664E]/30"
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

export const AdminDashboardPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AdminTab>('merchants');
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
      notify(action === 'APPROVE' ? 'Offre approuvée.' : 'Offre refusée.');
      void loadAll();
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
          ? 'Date validée (offer.date_verified publié).'
          : 'Offre refusée (offer.date_verified.rejected publié).'
      );
      void loadAll();
    } catch (err: any) {
      showActionError(err?.message || 'Erreur lors de la décision OCR.');
    } finally {
      finishAction(key, groupKey);
    }
  };

  return (
    <div className="min-h-screen bg-[#FFFAF0] text-[#0B2C25]">
      <header className="bg-[#0B2C25] text-white px-6 py-5 shadow-md">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-widest text-[#84B140] font-semibold">
              FORSA · MS4 Trust & Moderation
            </p>
            <h1 className="text-2xl font-bold mt-0.5">
              Panneau d’Administration & Modération
            </h1>
          </div>
          <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 text-xs font-medium">
            Seuil de suspension auto :{' '}
            <strong>{dashboard?.kpis.suspensionThreshold ?? 5} signalements distincts</strong>
          </span>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        <section className="space-y-3">
          {!dashboard && sectionState.logs.loading && (
            <SectionLoading label="Chargement des indicateurs…" />
          )}
          {!dashboard && sectionState.logs.error && (
            <SectionError
              message={sectionState.logs.error}
              action={
                <RetryButton onClick={() => void loadDashboard()} />
              }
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
              className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800 sm:flex-row sm:items-center sm:justify-between"
            >
              <span>
                Indicateurs non actualisés. Dernières valeurs connues affichées.
              </span>
              <button
                type="button"
                onClick={() => void loadDashboard()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Réessayer
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <KpiCard
              label="Commerçants en attente"
              value={dashboard ? dashboard.kpis.pendingMerchants : '—'}
              accent="bg-amber-50 text-amber-700"
              icon={<Store className="w-5 h-5" />}
            />
            <KpiCard
              label="Signalements ouverts"
              value={dashboard ? dashboard.kpis.openReports : '—'}
              accent="bg-red-50 text-red-700"
              icon={<ShieldAlert className="w-5 h-5" />}
            />
            <KpiCard
              label="File OCR manuelle"
              value={dashboard ? dashboard.kpis.manualDateChecks : '—'}
              accent="bg-blue-50 text-blue-700"
              icon={<ScanText className="w-5 h-5" />}
            />
            <KpiCard
              label="Boutiques suspendues"
              value={dashboard ? dashboard.kpis.suspendedMerchants : '—'}
              accent="bg-rose-50 text-rose-700"
              icon={<Ban className="w-5 h-5" />}
            />
            <KpiCard
              label="Avis vérifiés"
              value={dashboard ? dashboard.kpis.totalReviews : '—'}
              accent="bg-emerald-50 text-[#17664E]"
              icon={<CheckCircle2 className="w-5 h-5" />}
            />
          </div>
        </section>

        {actionMsg && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl bg-emerald-50 border border-[#17664E]/30 px-4 py-3 text-sm font-medium text-[#17664E]"
          >
            {actionMsg}
          </div>
        )}
        {actionErr && (
          <div
            role="alert"
            aria-live="assertive"
            className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-medium text-red-700"
          >
            {actionErr}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#0B2C25]/10 pb-3">
          {[
            { id: 'merchants', label: 'Commerçants', icon: <Store className="w-4 h-4" /> },
            { id: 'offers', label: 'Modération Offres', icon: <PackageCheck className="w-4 h-4" /> },
            { id: 'users', label: 'Utilisateurs', icon: <Users className="w-4 h-4" /> },
            { id: 'reports', label: 'Signalements', icon: <ShieldAlert className="w-4 h-4" /> },
            { id: 'reviews', label: 'Modération Avis', icon: <MessageSquareWarning className="w-4 h-4" /> },
            { id: 'ocr', label: 'File OCR', icon: <ScanText className="w-4 h-4" /> },
            { id: 'logs', label: 'Journal d’Audit', icon: <History className="w-4 h-4" /> },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as AdminTab)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition ${
                activeTab === tab.id
                  ? 'bg-[#0B2C25] text-white shadow-sm'
                  : 'bg-white text-[#0B2C25]/75 hover:bg-white/90 border border-[#0B2C25]/10'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        {/* TAB 1: MERCHANTS LIST + DETAILS + DOCUMENT VIEWER */}
        {activeTab === 'merchants' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-bold">Dossiers Commerçants & Pièces Légales</h2>
              <div className="flex items-center gap-2">
                {['all', 'pending', 'approved', 'suspended', 'rejected'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      merchantFilterRef.current = st;
                      setMerchantFilter(st);
                      void loadMerchants(st);
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize ${
                      merchantFilter === st
                        ? 'bg-[#17664E] text-white'
                        : 'bg-white border border-[#0B2C25]/15 text-[#0B2C25]/70'
                    }`}
                  >
                    {st === 'all' ? 'Tous' : st}
                  </button>
                ))}
              </div>
            </div>

            {detailLoading && (
              <p role="status" className="text-sm text-[#78847F]">
                Chargement des détails du commerçant…
              </p>
            )}

            {renderSectionFeedback(
              'merchants',
              merchants.length > 0,
              'Chargement des dossiers commerçants…',
              <p className="text-sm text-[#78847F] bg-white rounded-2xl p-6 text-center">
                Aucun dossier commerçant pour ce filtre.
              </p>,
              <RetryButton onClick={() => void loadMerchants(merchantFilter)} />
            )}
            {merchants.length > 0 && (
              <div className="grid gap-4">
                {merchants.map((m) => (
                  <div
                    key={m.shopId}
                    className="rounded-2xl bg-white border border-[#0B2C25]/10 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="text-base font-bold text-[#0B2C25]">
                          {m.shopName}
                        </h3>
                        <StatusBadge
                          status={
                            m.isSuspended || m.suspendedAt ? 'SUSPENDED' : m.status
                          }
                        />
                        <span className="text-xs px-2.5 py-0.5 rounded-full bg-gray-100 text-[#0B2C25]/75">
                          Signalements : {m.distinctReportsCount}/{m.suspensionThreshold}
                        </span>
                      </div>
                      <p className="text-xs text-[#78847F]">
                        {m.address || 'Adresse non renseignée'} · {m.phone || 'Téléphone N/A'} ·{' '}
                        {m.documentsCount} justificatif(s)
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleOpenDetails(m.shopId)}
                        disabled={detailLoading}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#0B2C25]/20 text-xs font-semibold hover:bg-gray-50 disabled:opacity-60 disabled:cursor-wait"
                      >
                        <Info className="w-3.5 h-3.5" />
                        Détails
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleOpenDocs(m)}
                        disabled={docsLoading}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#0B2C25]/20 text-xs font-semibold hover:bg-gray-50 disabled:opacity-60 disabled:cursor-wait"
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
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#17664E] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed"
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
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed"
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
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed ${
                            isMerchantSuspended(m)
                              ? 'bg-[#84B140] text-white'
                              : 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
                          }`}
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
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 2: OFFER MODERATION */}
        {activeTab === 'offers' && (
          <section className="space-y-4">
            <h2 className="text-lg font-bold">Modération des Offres & Contrôles de Dates</h2>
            {renderSectionFeedback(
              'offers',
              offers.length > 0,
              'Chargement des contrôles de dates…',
              <p className="text-sm text-[#78847F] bg-white rounded-2xl p-6 text-center">
                Aucune offre soumise à modération.
              </p>,
              <RetryButton onClick={() => void loadOffers()} />
            )}
            {offers.length > 0 && (
              <div className="grid gap-4">
                {offers.map((offer) => (
                  <div
                    key={offer.id}
                    className="rounded-2xl bg-white border border-[#0B2C25]/10 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm">
                          {offer.title || offer.offerId}
                        </span>
                        <StatusBadge status={offer.status} />
                        <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100">
                          {offer.result}
                        </span>
                      </div>
                      <p className="text-xs text-[#78847F]">
                        Boutique : {offer.shopId} · Date saisie : {offer.typedDate} · Extraite :{' '}
                        {offer.extractedDate || 'N/A'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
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
                                  approuvée.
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
                        className="px-3.5 py-2 rounded-xl bg-[#17664E] text-white text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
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
                        className="px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {isActionPending(actionKeys.offerReject(offer.offerId))
                          ? 'Traitement…'
                          : 'Refuser'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 3: USER MANAGEMENT */}
        {activeTab === 'users' && (
          <section className="space-y-4">
            <h2 className="text-lg font-bold">Gestion des Utilisateurs & Sanctions</h2>
            {renderSectionFeedback(
              'users',
              users.length > 0,
              'Chargement des utilisateurs…',
              <p className="text-sm text-[#78847F] bg-white rounded-2xl p-6 text-center">
                Aucun utilisateur synchronisé pour l’instant.
              </p>,
              <RetryButton onClick={() => void loadUsers()} />
            )}
            {users.length > 0 && (
              <div className="grid gap-3">
                {users.map((u) => {
                  const isSuspended = u.status === 'SUSPENDED';
                  const targetId = u.shopId || u.userId;
                  const suspensionPending = isActionPending(actionKeys.userSuspend(targetId));
                  return (
                    <div
                      key={u.userId}
                      className="rounded-2xl bg-white border border-[#0B2C25]/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm">{u.name}</span>
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#0B2C25]/10">
                            {u.role}
                          </span>
                          <StatusBadge status={u.status} />
                        </div>
                        <p className="text-xs text-[#78847F] mt-0.5">
                          ID : {u.userId} {u.email ? `· ${u.email}` : ''}
                        </p>
                      </div>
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
                        className={`px-3.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed ${
                          isSuspended
                            ? 'bg-[#84B140] text-white'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {suspensionPending
                          ? 'Traitement…'
                          : isSuspended
                            ? 'Réactiver le compte'
                            : 'Suspendre le compte'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TAB 4: REPORTS */}
        {activeTab === 'reports' && (
          <section className="space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <h2 className="text-lg font-bold">
                Signalements Clients & Suivi du Seuil Automatique (
                {dashboard?.kpis.suspensionThreshold ?? '—'})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {REPORT_STATUS_FILTERS.map((filter) => (
                  <button
                    key={filter.id}
                    type="button"
                    onClick={() => changeReportStatusFilter(filter.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold ${
                      reportStatusFilter === filter.id
                        ? 'bg-[#17664E] text-white'
                        : 'bg-white border border-[#0B2C25]/15 text-[#0B2C25]/70'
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
              <p className="text-sm text-[#78847F] bg-white rounded-2xl p-6 text-center">
                Aucun signalement pour ce filtre.
              </p>,
              <RetryButton onClick={() => void loadReports()} />
            )}
            {reports.length > 0 && (
              <div className="grid gap-4">
                {reports.map((rep) => {
                  const pct = Math.min(
                    100,
                    Math.round((rep.distinctReportsCount / rep.suspensionThreshold) * 100)
                  );
                  const evidence = reportEvidence[rep.id];
                  return (
                    <div
                      key={rep.id}
                      className="rounded-2xl bg-white border border-[#0B2C25]/10 p-5 space-y-3 shadow-xs"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-[#0B2C25]">
                            {rep.shopName || rep.shopId}
                          </span>
                          <span className="text-xs px-2.5 py-0.5 rounded-full bg-red-50 text-red-700 font-semibold">
                            {rep.reason}
                          </span>
                          <StatusBadge status={rep.status} />
                        </div>
                        <span className="text-xs text-[#78847F]">
                          Par {rep.reporterName || rep.reporterId} ·{' '}
                          {new Date(rep.createdAt).toLocaleDateString('fr-FR')}
                        </span>
                      </div>

                      <p className="text-sm text-[#0B2C25]/85">{rep.description}</p>

                      <div className="space-y-2">
                        {rep.photoUrl ? (
                          evidence?.status === 'loaded' ? (
                            <img
                              src={evidence.url}
                              alt={`Preuve du signalement ${rep.id}`}
                              className="max-h-64 w-auto max-w-full rounded-xl border border-[#0B2C25]/10 bg-black/5 object-contain"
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
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#0B2C25]/20 text-xs font-semibold"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Voir la preuve
                              </button>
                              {evidence?.status === 'error' && (
                                <p role="alert" className="text-xs font-medium text-red-700">
                                  {evidence.message}
                                </p>
                              )}
                            </div>
                          )
                        ) : (
                          <p className="text-xs text-[#78847F]">Aucune preuve jointe.</p>
                        )}
                      </div>

                      {rep.status !== 'OPEN' && (rep.resolutionNote || rep.resolvedAt) && (
                        <div className="space-y-1 rounded-xl border border-[#0B2C25]/10 bg-[#FFFAF0] px-3 py-2 text-xs">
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

                      <div className="space-y-1">
                        <div className="flex justify-between text-xs font-medium">
                          <span>Seuil de suspension automatique</span>
                          <span
                            className={
                              rep.distinctReportsCount >= rep.suspensionThreshold - 1
                                ? 'text-red-600 font-bold'
                                : 'text-[#0B2C25]'
                            }
                          >
                            {rep.distinctReportsCount} / {rep.suspensionThreshold} clients distincts
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              rep.distinctReportsCount >= rep.suspensionThreshold
                                ? 'bg-red-600'
                                : rep.distinctReportsCount >= rep.suspensionThreshold - 1
                                  ? 'bg-amber-500'
                                  : 'bg-[#17664E]'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      {rep.status === 'OPEN' && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={(event) =>
                              openReportDecision(rep, 'RESOLVED', event.currentTarget)
                            }
                            disabled={isReportDecisionPending(rep.id)}
                            aria-busy={isActionPending(actionKeys.reportResolve(rep.id))}
                            className="px-3.5 py-1.5 rounded-xl bg-[#17664E] text-white text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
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
                            className="px-3.5 py-1.5 rounded-xl border border-[#0B2C25]/20 text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            {isActionPending(actionKeys.reportDismiss(rep.id))
                              ? 'Traitement…'
                              : 'Classer sans suite'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {reportPagination && (
              <div className="flex flex-col gap-3 rounded-2xl border border-[#0B2C25]/10 bg-white px-4 py-3 text-xs font-medium sm:flex-row sm:items-center sm:justify-between">
                <span className="text-[#78847F]">
                  Page {reportPage} / {reportPagination.totalPages} ·{' '}
                  {reportPagination.total} signalement(s) · {reportPagination.limit} par page
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => changeReportPage(reportPage - 1)}
                    disabled={reportPage <= 1 || sectionState.reports.loading}
                    className="px-3 py-1.5 rounded-xl border border-[#0B2C25]/20 font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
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
                    className="px-3 py-1.5 rounded-xl border border-[#0B2C25]/20 font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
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
          <section className="space-y-4">
            <h2 className="text-lg font-bold">Modération des Avis Clients</h2>
            {renderSectionFeedback(
              'reviews',
              adminReviews.length > 0,
              'Chargement des avis…',
              <p className="text-sm text-[#78847F] bg-white rounded-2xl p-6 text-center">
                Aucun avis enregistré.
              </p>,
              <RetryButton onClick={() => void loadReviews()} />
            )}
            {adminReviews.length > 0 && (
              <div className="grid gap-3">
                {adminReviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="rounded-2xl bg-white border border-[#0B2C25]/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm">
                          {rev.customerName || rev.customerId}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-600">
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                          {rev.rating}/5
                        </span>
                        <span className="text-xs text-[#78847F]">Boutique : {rev.shopId}</span>
                      </div>
                      <p className="text-sm text-[#0B2C25]/80">
                        {rev.comment || '(Sans commentaire)'}
                      </p>
                    </div>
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
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold hover:bg-rose-100 disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {isActionPending(actionKeys.reviewDelete(rev.id))
                        ? 'Suppression…'
                        : 'Supprimer l’avis'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 6: MANUAL OCR QUEUE */}
        {activeTab === 'ocr' && (
          <section className="space-y-4">
            <h2 className="text-lg font-bold">
              File de Vérification Manuelle OCR (Confiance &lt; 70% ou illisible)
            </h2>
            {renderSectionFeedback(
              'ocr',
              dateChecks.length > 0,
              'Chargement de la file OCR…',
              <p className="text-sm text-[#78847F] bg-white rounded-2xl p-6 text-center">
                Aucune offre en attente de vérification OCR manuelle.
              </p>,
              <RetryButton onClick={() => void loadDateChecks()} />
            )}
            {dateChecks.length > 0 && (
              <div className="grid md:grid-cols-2 gap-5">
                {dateChecks.map((dc) => (
                  <div
                    key={dc.id}
                    className="rounded-2xl bg-white border border-[#0B2C25]/10 p-5 space-y-4 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-bold text-base text-[#0B2C25]">
                          {dc.title || `Offre ${dc.offerId}`}
                        </h3>
                        <p className="text-xs text-[#78847F]">
                          Boutique : {dc.shopId}
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
                        Confiance : {Math.round((dc.confidence ?? 0) * 100)}%
                      </span>
                    </div>

                    {dc.photoUrl && (
                      <img
                        src={dc.photoUrl}
                        alt="Date de péremption"
                        className="w-full h-44 object-cover rounded-xl border border-gray-200"
                      />
                    )}

                    <div className="grid grid-cols-2 gap-3 text-xs bg-[#FFFAF0] p-3.5 rounded-xl border border-[#0B2C25]/10">
                      <div>
                        <span className="text-[#78847F] block">Date saisie commerçant</span>
                        <strong className="text-sm text-[#0B2C25]">{dc.typedDate}</strong>
                      </div>
                      <div>
                        <span className="text-[#78847F] block">Date extraite OCR</span>
                        <strong className="text-sm text-[#0B2C25]">
                          {dc.extractedDate || 'Illisible'}
                        </strong>
                      </div>
                    </div>

                    {dc.rawOcrText && (
                      <p className="text-[11px] font-mono bg-gray-50 p-2.5 rounded-lg text-gray-600">
                        Texte brut : {dc.rawOcrText}
                      </p>
                    )}

                    <div className="flex items-center gap-2.5">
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
                        className="flex-1 py-2.5 rounded-xl bg-[#17664E] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed"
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
                        className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {isActionPending(actionKeys.ocrReject(dc.id))
                          ? 'Traitement…'
                          : 'Refuser l’offre'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 7: MODERATION LOGS */}
        {activeTab === 'logs' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">Journal d’Audit de Modération</h2>
                <p className="mt-1 text-xs text-[#78847F]">
                  Filtres exacts (action, acteur, cible), recherche libre et plage de dates.
                  Une date seule couvre la journée concernée en UTC.
                </p>
              </div>
              <button
                type="button"
                onClick={refreshAuditLogs}
                disabled={auditState.loading}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#0B2C25]/20 bg-white px-3 py-1.5 text-xs font-semibold text-[#0B2C25] hover:bg-[#0B2C25]/5 disabled:opacity-50 disabled:cursor-not-allowed"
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
              className="rounded-2xl border border-[#0B2C25]/10 bg-white p-4 space-y-3"
            >
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <AuditFilterInput
                  label="Action (valeur exacte)"
                  value={auditFilterDraft.action}
                  onChange={(value) => updateAuditFilterDraft('action', value)}
                  placeholder="MERCHANT_APPROVED"
                  maxLength={100}
                  listId="audit-action-options"
                />
                <AuditFilterInput
                  label="Acteur (ID exact)"
                  value={auditFilterDraft.actorId}
                  onChange={(value) => updateAuditFilterDraft('actorId', value)}
                  placeholder="ID administrateur ou SYSTEM"
                  maxLength={100}
                />
                <AuditFilterInput
                  label="Type de cible (exact)"
                  value={auditFilterDraft.targetType}
                  onChange={(value) => updateAuditFilterDraft('targetType', value)}
                  placeholder="SHOP"
                  maxLength={100}
                  listId="audit-target-type-options"
                />
                <AuditFilterInput
                  label="ID de cible (exact)"
                  value={auditFilterDraft.targetId}
                  onChange={(value) => updateAuditFilterDraft('targetId', value)}
                  placeholder="ID de la boutique, du signalement…"
                  maxLength={100}
                />
                <AuditFilterInput
                  label="Recherche libre"
                  value={auditFilterDraft.q}
                  onChange={(value) => updateAuditFilterDraft('q', value)}
                  placeholder="Motif, action, type ou ID de cible"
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
                <p role="alert" className="text-xs font-medium text-red-700">
                  {auditValidationError}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={auditState.loading}
                  className="px-3.5 py-1.5 rounded-xl bg-[#17664E] text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Filtrer
                </button>
                <button
                  type="button"
                  onClick={resetAuditFilters}
                  disabled={auditState.loading}
                  className="px-3.5 py-1.5 rounded-xl border border-[#0B2C25]/20 text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Réinitialiser
                </button>
                <span className="text-[11px] text-[#78847F]">
                  Dates seules interprétées en UTC · {AUDIT_PAGE_SIZE} entrées par page.
                </span>
              </div>
            </form>

            {auditState.loading && auditLogs.length === 0 && (
              <SectionLoading label="Chargement du journal d’audit…" />
            )}
            {auditState.error && (
              <SectionError
                message={auditState.error}
                action={<RetryButton onClick={refreshAuditLogs} />}
              />
            )}
            {auditState.loading && auditLogs.length > 0 && (
              <p role="status" className="text-xs font-medium text-[#78847F]">
                Actualisation du journal d’audit…
              </p>
            )}
            {!auditState.loading && !auditState.error && auditLogs.length === 0 && (
              <div className="rounded-2xl border border-[#0B2C25]/10 bg-white">
                <p className="p-6 text-center text-sm text-[#78847F]">
                  Aucune action journalisée pour ces critères.
                </p>
              </div>
            )}

            {auditLogs.length > 0 && (
              <div className="rounded-2xl border border-[#0B2C25]/10 bg-white overflow-hidden">
                <div className="divide-y divide-gray-100">
                  {auditLogs.map((log) => {
                    const expanded = Boolean(auditExpanded[log.id]);
                    const label = auditActionLabel(log.action);
                    return (
                      <div key={log.id} className="text-sm">
                        <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0">
                            <p className="font-bold text-[#0B2C25] break-words">{label}</p>
                            {label !== log.action && (
                              <p className="text-[11px] font-mono text-[#78847F] break-all">
                                {log.action}
                              </p>
                            )}
                            <p className="mt-1 text-xs text-[#78847F] break-all">
                              {log.targetType} ({log.targetId})
                            </p>
                            {log.reason && (
                              <p className="mt-1 text-xs text-[#0B2C25]/75 break-words">
                                Motif : {log.reason}
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
                            <span className="text-xs text-[#78847F] break-all">
                              {log.actorRole} · {log.actorId}
                            </span>
                            <span className="text-xs text-[#78847F]">
                              {new Date(log.createdAt).toLocaleString('fr-FR')}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleAuditDetails(log.id)}
                              aria-expanded={expanded}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#17664E] hover:underline"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              {expanded ? 'Masquer les détails' : 'Voir les détails'}
                            </button>
                          </div>
                        </div>
                        {expanded && (
                          <div className="space-y-3 border-t border-[#0B2C25]/5 bg-[#FFFAF0] px-4 py-3">
                            <dl className="grid gap-2 text-xs sm:grid-cols-2">
                              <div className="min-w-0">
                                <dt className="text-[11px] uppercase tracking-wide text-[#78847F]">
                                  ID du log
                                </dt>
                                <dd className="font-mono text-[#0B2C25] break-all">
                                  {log.id}
                                </dd>
                              </div>
                              <div className="min-w-0">
                                <dt className="text-[11px] uppercase tracking-wide text-[#78847F]">
                                  Action (code)
                                </dt>
                                <dd className="font-mono text-[#0B2C25] break-all">
                                  {log.action}
                                </dd>
                              </div>
                              <div className="min-w-0">
                                <dt className="text-[11px] uppercase tracking-wide text-[#78847F]">
                                  Acteur
                                </dt>
                                <dd className="text-[#0B2C25] break-all">
                                  {log.actorRole} · {log.actorId}
                                </dd>
                              </div>
                              <div className="min-w-0">
                                <dt className="text-[11px] uppercase tracking-wide text-[#78847F]">
                                  Cible
                                </dt>
                                <dd className="text-[#0B2C25] break-all">
                                  {log.targetType} · {log.targetId}
                                </dd>
                              </div>
                              <div className="min-w-0">
                                <dt className="text-[11px] uppercase tracking-wide text-[#78847F]">
                                  Motif
                                </dt>
                                <dd className="text-[#0B2C25] break-words">
                                  {log.reason || 'Non renseigné'}
                                </dd>
                              </div>
                              <div className="min-w-0">
                                <dt className="text-[11px] uppercase tracking-wide text-[#78847F]">
                                  Horodatage (UTC)
                                </dt>
                                <dd className="font-mono text-[#0B2C25] break-all">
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
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {auditPagination && (
              <div className="flex flex-col gap-3 rounded-2xl border border-[#0B2C25]/10 bg-white px-4 py-3 text-xs font-medium sm:flex-row sm:items-center sm:justify-between">
                <span className="text-[#78847F]">
                  Page {auditPage} / {auditPagination.totalPages} ·{' '}
                  {auditPagination.total} entrée(s) · {auditPagination.limit} par page
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => changeAuditPage(auditPage - 1)}
                    disabled={auditPage <= 1 || auditState.loading}
                    className="px-3 py-1.5 rounded-xl border border-[#0B2C25]/20 font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Précédent
                  </button>
                  <button
                    type="button"
                    onClick={() => changeAuditPage(auditPage + 1)}
                    disabled={auditPage >= auditPagination.totalPages || auditState.loading}
                    className="px-3 py-1.5 rounded-xl border border-[#0B2C25]/20 font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Suivant
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {/* MODAL: MERCHANT DETAILS ERROR */}
      {detailError && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            role="alert"
            className="w-full max-w-md rounded-3xl bg-[#FFFAF0] p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-lg font-bold">Détails indisponibles</h3>
            <p className="text-sm text-red-600">{detailError}</p>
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
              <Store className="w-5 h-5 text-[#17664E]" />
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
              <FileText className="w-5 h-5 text-[#17664E]" />
              <h3 className="text-lg font-bold">
                Pièces justificatives — {docModalShop.shopName}
              </h3>
            </div>
            {docError && (
              <p role="alert" className="text-xs font-medium text-red-600">{docError}</p>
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
                      <p className="text-xs font-bold text-[#17664E]">{doc.type}</p>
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
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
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
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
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
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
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
                    ? 'bg-[#17664E] hover:opacity-90'
                    : 'bg-red-600 hover:bg-red-700'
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
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-[#17664E] hover:opacity-90'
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
  <p role="status" className="text-sm text-[#78847F]">
    {label}
  </p>
);

const SectionError: React.FC<{
  message: string;
  action?: React.ReactNode;
}> = ({ message, action }) => (
  <div
    role="alert"
    className="flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700 sm:flex-row sm:items-center sm:justify-between"
  >
    <span>{message}</span>
    {action}
  </div>
);

const RetryButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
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
}> = ({ label, value, accent, icon }) => (
  <div className="rounded-2xl bg-white border border-[#0B2C25]/10 p-4 flex items-center gap-3.5 shadow-xs">
    <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${accent}`}>
      {icon}
    </div>
    <div>
      <p className="text-2xl font-extrabold text-[#0B2C25] leading-none">{value}</p>
      <p className="text-xs text-[#78847F] mt-1">{label}</p>
    </div>
  </div>
);

const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const styles: Record<string, string> = {
    PENDING: 'bg-amber-100 text-amber-800',
    MANUAL_REVIEW: 'bg-amber-100 text-amber-800',
    APPROVED: 'bg-emerald-100 text-emerald-800',
    ACTIVE: 'bg-emerald-100 text-emerald-800',
    REJECTED: 'bg-red-100 text-red-700',
    SUSPENDED: 'bg-rose-100 text-rose-800',
    OPEN: 'bg-amber-100 text-amber-800',
    RESOLVED: 'bg-emerald-100 text-emerald-800',
    DISMISSED: 'bg-gray-100 text-gray-700',
  };
  return (
    <span
      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
        styles[status] || 'bg-gray-100 text-gray-700'
      }`}
    >
      {status}
    </span>
  );
};

export default AdminDashboardPage;
