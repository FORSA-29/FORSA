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
  ReportItem,
  ReviewItem,
  ShopDocumentItem,
} from '../types';

type AdminTab = 'merchants' | 'offers' | 'users' | 'reports' | 'reviews' | 'ocr' | 'logs';

type SectionLoadState = {
  loading: boolean;
  error: string | null;
};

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
  const [adminReviews, setAdminReviews] = useState<ReviewItem[]>([]);
  const [dateChecks, setDateChecks] = useState<DateCheckItem[]>([]);
  const [sectionState, setSectionState] =
    useState<Record<AdminTab, SectionLoadState>>(INITIAL_SECTION_STATE);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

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

  const sectionRequestIds = useRef<Record<AdminTab, number>>(INITIAL_REQUEST_IDS);
  const merchantFilterRef = useRef(merchantFilter);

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

  const loadReports = () =>
    runSectionRequest(
      sectionRequestIds,
      sectionRequestHooks,
      'reports',
      'Impossible de charger les signalements.',
      () => TrustApi.listAdminReports('all'),
      (data) => setReports(data.reports)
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

  useEffect(() => {
    void loadAll();
  }, []);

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

  const notify = (msg: string) => {
    setActionErr(null);
    setActionMsg(msg);
    setTimeout(() => setActionMsg(null), 4000);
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
    try {
      await TrustApi.approveMerchant(shopId);
      notify('Commerçant approuvé et événement merchant.approved publié.');
      await loadAll();
    } catch (err: any) {
      setActionErr(err?.message || 'Erreur lors de l’approbation.');
    }
  };

  const handleRejectMerchant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectShop) return;
    try {
      await TrustApi.rejectMerchant(rejectShop.shopId, rejectReason);
      setRejectShop(null);
      setRejectReason('');
      notify('Dossier commerçant rejeté.');
      await loadAll();
    } catch (err: any) {
      setActionErr(err?.message || 'Erreur lors du rejet.');
    }
  };

  const handleSuspendOrReactivate = async (targetId: string, currentlySuspended: boolean, label: string) => {
    try {
      if (currentlySuspended) {
        await TrustApi.reactivateAccount(targetId);
        notify(`"${label}" réactivé avec succès.`);
      } else {
        await TrustApi.suspendAccount(targetId, 'ADMIN_MANUAL_SUSPENSION');
        notify(`"${label}" suspendu.`);
      }
      await loadAll();
    } catch (err: any) {
      setActionErr(err?.message || 'Action impossible.');
    }
  };

  const handleModerateOffer = async (offerId: string, action: 'APPROVE' | 'REJECT') => {
    try {
      await TrustApi.moderateOffer(
        offerId,
        action,
        action === 'REJECT' ? 'Offre retirée par la modération.' : 'Offre approuvée.'
      );
      notify(action === 'APPROVE' ? 'Offre approuvée.' : 'Offre refusée.');
      await loadAll();
    } catch (err: any) {
      setActionErr(err?.message || 'Action impossible sur cette offre.');
    }
  };

  const handleResolveReport = async (
    reportId: string,
    status: 'RESOLVED' | 'DISMISSED'
  ) => {
    try {
      await TrustApi.resolveReport(reportId, status);
      notify(`Signalement marqué comme ${status}.`);
      await loadAll();
    } catch (err: any) {
      setActionErr(err?.message || 'Erreur lors du traitement du signalement.');
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    try {
      await TrustApi.deleteAdminReview(reviewId, 'Avis supprimé par la modération.');
      notify('Avis modéré et note moyenne recalculée.');
      await loadAll();
    } catch (err: any) {
      setActionErr(err?.message || 'Impossible de supprimer cet avis.');
    }
  };

  const handleDecideOcr = async (
    checkId: string,
    decision: 'APPROVE' | 'REJECT'
  ) => {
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
      await loadAll();
    } catch (err: any) {
      setActionErr(err?.message || 'Erreur lors de la décision OCR.');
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
          <div className="rounded-2xl bg-emerald-50 border border-[#17664E]/30 px-4 py-3 text-sm font-medium text-[#17664E]">
            {actionMsg}
          </div>
        )}
        {actionErr && (
          <div className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-medium text-red-700">
            {actionErr}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#0B2C25]/10 pb-3">
          {[
            { id: 'merchants', label: 'Commerçants', icon: <Store className="w-4 h-4" /> },
            { id: 'offers', label: 'Modération Offres', icon: <PackageCheck className="w-4 h-4" /> },
            { id: 'users', label: 'Utilisateurs', icon: <Users className="w-4 h-4" /> },
            { id: 'reports', label: 'Signalements (5/5)', icon: <ShieldAlert className="w-4 h-4" /> },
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
                            onClick={() => void handleApproveMerchant(m.shopId)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#17664E] text-white text-xs font-semibold hover:opacity-90"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approuver
                          </button>
                          <button
                            type="button"
                            onClick={() => setRejectShop(m)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Rejeter
                          </button>
                        </>
                      )}

                      {(m.status === 'APPROVED' || m.suspendedAt || m.status === 'SUSPENDED') && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleSuspendOrReactivate(
                              m.shopId,
                              Boolean(m.suspendedAt || m.status === 'SUSPENDED'),
                              m.shopName
                            )
                          }
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold ${
                            m.suspendedAt || m.status === 'SUSPENDED'
                              ? 'bg-[#84B140] text-white'
                              : 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
                          }`}
                        >
                          {m.suspendedAt || m.status === 'SUSPENDED' ? (
                            <>
                              <RotateCcw className="w-3.5 h-3.5" />
                              Réactiver
                            </>
                          ) : (
                            <>
                              <Ban className="w-3.5 h-3.5" />
                              Suspendre
                            </>
                          )}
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
                        onClick={() => void handleModerateOffer(offer.offerId, 'APPROVE')}
                        className="px-3.5 py-2 rounded-xl bg-[#17664E] text-white text-xs font-semibold"
                      >
                        Approuver
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleModerateOffer(offer.offerId, 'REJECT')}
                        className="px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold"
                      >
                        Refuser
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
                        onClick={() =>
                          void handleSuspendOrReactivate(
                            u.shopId || u.userId,
                            isSuspended,
                            u.name
                          )
                        }
                        className={`px-3.5 py-2 rounded-xl text-xs font-semibold ${
                          isSuspended
                            ? 'bg-[#84B140] text-white'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {isSuspended ? 'Réactiver le compte' : 'Suspendre le compte'}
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
            <h2 className="text-lg font-bold">
              Signalements Clients & Suivi du Seuil Automatique (5/5)
            </h2>
            {renderSectionFeedback(
              'reports',
              reports.length > 0,
              'Chargement des signalements…',
              <p className="text-sm text-[#78847F] bg-white rounded-2xl p-6 text-center">
                Aucun signalement enregistré.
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
                            onClick={() => void handleResolveReport(rep.id, 'RESOLVED')}
                            className="px-3.5 py-1.5 rounded-xl bg-[#17664E] text-white text-xs font-semibold"
                          >
                            Marquer résolu
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleResolveReport(rep.id, 'DISMISSED')}
                            className="px-3.5 py-1.5 rounded-xl border border-[#0B2C25]/20 text-xs font-semibold"
                          >
                            Classer sans suite
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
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
                      onClick={() => void handleDeleteReview(rev.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold hover:bg-rose-100 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Supprimer l’avis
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
                        onClick={() => void handleDecideOcr(dc.id, 'APPROVE')}
                        className="flex-1 py-2.5 rounded-xl bg-[#17664E] text-white text-xs font-semibold hover:opacity-90"
                      >
                        Valider la date (Publier)
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDecideOcr(dc.id, 'REJECT')}
                        className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
                      >
                        Refuser l’offre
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
            <h2 className="text-lg font-bold">Journal d’Audit de Modération</h2>
            {renderSectionFeedback(
              'logs',
              (dashboard?.recentLogs ?? []).length > 0,
              'Chargement du journal d’audit…',
              <div className="rounded-2xl bg-white border border-[#0B2C25]/10 overflow-hidden">
                <p className="text-sm text-[#78847F] p-6 text-center">
                  Aucune action journalisée pour l’instant.
                </p>
              </div>,
              <RetryButton onClick={() => void loadDashboard()} />
            )}
            {(dashboard?.recentLogs ?? []).length > 0 && (
              <div className="rounded-2xl bg-white border border-[#0B2C25]/10 overflow-hidden">
                <div className="divide-y divide-gray-100">
                  {dashboard?.recentLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
                    >
                      <div>
                        <span className="font-bold text-[#0B2C25]">{log.action}</span>
                        <span className="text-[#78847F] mx-2">·</span>
                        <span className="text-xs text-[#78847F]">
                          {log.targetType} ({log.targetId})
                        </span>
                        {log.reason && (
                          <p className="text-xs text-[#0B2C25]/75 mt-0.5">
                            Motif : {log.reason}
                          </p>
                        )}
                      </div>
                      <span className="text-xs text-[#78847F]">
                        {log.actorRole} · {new Date(log.createdAt).toLocaleString('fr-FR')}
                      </span>
                    </div>
                  ))}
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
            onSubmit={handleRejectMerchant}
            className="w-full max-w-md rounded-3xl bg-[#FFFAF0] p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-lg font-bold">
              Rejeter {rejectShop.shopName}
            </h3>
            <textarea
              rows={3}
              required
              minLength={5}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Indiquez le motif de refus (ex: Registre du commerce illisible)..."
              className="w-full rounded-2xl bg-white border border-[#0B2C25]/15 p-3 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectShop(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold"
              >
                Confirmer le rejet
              </button>
            </div>
          </form>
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
