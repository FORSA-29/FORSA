// frontend/src/features/notifications/NotificationsPage.tsx
// Page Notifications FORSA (client /notifications, commerçant
// /merchant/notifications) alimentée par MS5 via /api/notifications.
//
// MS3 publie les événements sur RabbitMQ, MS5 les consomme et les expose ici
// (canal IN_APP). Le code de retrait n'apparaît que dans les notifications du
// client : MS5 ne l'envoie jamais au commerçant. Cette page affiche le texte
// du serveur tel quel, seuls les UUID longs sont raccourcis à l'affichage.
//
// Préférences : MS1 persiste pushEnabled / telegramNotifications /
// emailNotifications en TOP-LEVEL via PUT /api/users/me. Jamais de PATCH.
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  CalendarCheck,
  CheckCircle2,
  Inbox,
  Loader2,
  Mail,
  QrCode,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Store,
  Tag,
  User,
  type DsIconComponent,
} from '../../components/ui/DsIcons';
import { BackButton } from '../../components/ui/BackButton';
import { getCurrentUser, getStoredUser, updateUserProfile } from '../auth/services/authService';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notifyNotificationsChanged,
  type AppNotification,
} from './notificationsService';

const PAGE_SIZE = 20;

type Tab = 'all' | 'unread' | 'prefs';
type PrefKey = 'emailNotifications' | 'pushEnabled' | 'telegramNotifications';

interface PrefsState {
  emailNotifications: boolean;
  pushEnabled: boolean;
  telegramNotifications: boolean;
}

const DEFAULT_PREFS: PrefsState = {
  emailNotifications: true,
  pushEnabled: true,
  telegramNotifications: true,
};

function iconForType(type: string): DsIconComponent {
  if (type.startsWith('reservation.picked')) return QrCode;
  if (type.startsWith('reservation')) return CalendarCheck;
  if (type.startsWith('merchant') || type.startsWith('shop')) return Store;
  if (type.startsWith('offer')) return Tag;
  if (type.startsWith('review')) return Star;
  if (type.startsWith('user.suspended') || type.startsWith('user.reactivated')) return ShieldCheck;
  if (type.startsWith('user')) return User;
  return Bell;
}

function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diffMs = Date.now() - then;
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "À l'instant";
  if (minutes < 60) return `Il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `Il y a ${days} j`;
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

/** Affichage seul : « 73da991a-… » au lieu d'un UUID complet illisible. */
function shortenIds(text: string): string {
  return text.replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
    (uuid) => `${uuid.slice(0, 8)}…`,
  );
}

const PREF_ROWS: Array<{
  key: PrefKey;
  label: string;
  description: string;
  icon: DsIconComponent;
}> = [
  {
    key: 'emailNotifications',
    label: 'Notifications par e-mail',
    description: 'Confirmations et rappels de réservation dans votre boîte mail.',
    icon: Mail,
  },
  {
    key: 'pushEnabled',
    label: "Notifications dans l'app",
    description: 'Pastille et nouveautés dans votre espace FORSA.',
    icon: Bell,
  },
  {
    key: 'telegramNotifications',
    label: 'Messages Telegram',
    description: 'Alertes envoyées sur votre compte Telegram lié.',
    icon: Send,
  },
];

export const NotificationsPage: React.FC = () => {
  const { pathname } = useLocation();
  const isMerchantSpace = pathname.startsWith('/merchant');

  const [tab, setTab] = useState<Tab>('all');
  const [items, setItems] = useState<AppNotification[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalAll, setTotalAll] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [prefs, setPrefs] = useState<PrefsState>(DEFAULT_PREFS);
  const [savingKey, setSavingKey] = useState<PrefKey | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  // Préférences réelles MS1 (cache local en secours).
  useEffect(() => {
    let mounted = true;
    const apply = (p: Record<string, unknown> | null | undefined) => {
      if (!p || !mounted) return;
      setPrefs({
        emailNotifications: p.emailNotifications !== false,
        pushEnabled: p.pushEnabled !== false,
        telegramNotifications: p.telegramNotifications !== false,
      });
    };
    apply(getStoredUser()?.preferences as Record<string, unknown> | null | undefined);
    getCurrentUser()
      .then((u) => apply(u?.preferences as Record<string, unknown> | null | undefined))
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const loadFirstPage = useCallback(async (unreadOnly: boolean) => {
    const data = await listNotifications({ page: 1, limit: PAGE_SIZE, unread: unreadOnly });
    setItems(data.items);
    setPage(1);
    setTotal(data.total);
    setUnreadCount(data.unreadCount);
    if (!unreadOnly) setTotalAll(data.total);
    return data;
  }, []);

  useEffect(() => {
    if (tab === 'prefs') return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadFirstPage(tab === 'unread')
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Impossible de charger vos notifications.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, reloadToken, loadFirstPage]);

  const handleItemClick = async (notif: AppNotification) => {
    if (notif.readAt) return;
    const now = new Date().toISOString();
    setItems((prev) =>
      prev.map((item) => (item.id === notif.id ? { ...item, readAt: now } : item)),
    );
    setUnreadCount((count) => Math.max(0, count - 1));
    try {
      await markNotificationRead(notif.id);
    } catch {
      void loadFirstPage(tab === 'unread').catch(() => {});
    }
  };

  const handleMarkAll = async () => {
    const snapshot = items;
    const now = new Date().toISOString();
    setItems((prev) => prev.map((item) => (item.readAt ? item : { ...item, readAt: now })));
    setUnreadCount(0);
    try {
      await markAllNotificationsRead();
      if (tab === 'unread') {
        setItems([]);
        setTotal(0);
      }
    } catch {
      setItems(snapshot);
      void loadFirstPage(tab === 'unread').catch(() => {});
      notifyNotificationsChanged();
    }
  };

  const handleLoadMore = async () => {
    if (loadingMore) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const data = await listNotifications({
        page: nextPage,
        limit: PAGE_SIZE,
        unread: tab === 'unread',
      });
      setItems((prev) => [...prev, ...data.items]);
      setPage(nextPage);
      setTotal(data.total);
      setUnreadCount(data.unreadCount);
      if (tab === 'all') setTotalAll(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger la suite.');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleTogglePref = async (key: PrefKey) => {
    if (savingKey) return;
    const next = !prefs[key];
    setPrefs((prev) => ({ ...prev, [key]: next }));
    setPrefsError(null);
    setSavingKey(key);
    try {
      await updateUserProfile({ [key]: next });
    } catch (err) {
      setPrefs((prev) => ({ ...prev, [key]: !next }));
      setPrefsError(
        err instanceof Error
          ? err.message
          : "Impossible d'enregistrer cette préférence. Réessayez.",
      );
    } finally {
      setSavingKey(null);
    }
  };

  const hasMore = items.length < total;
  const reservationsPath = isMerchantSpace ? '/merchant/reservations' : '/reservations';

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'all', label: `Toutes (${totalAll})` },
    { id: 'unread', label: `Non lues (${unreadCount})` },
    { id: 'prefs', label: 'Préférences' },
  ];

  return (
    <div className="mx-auto w-full max-w-[1120px] font-poppins text-[#0B2C25]" data-name="Notifications">
      {/* En-tête : titre + sous-titre, bouton retour à droite (pas de fil d'Ariane) */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px]">
              Notifications
            </h1>
            {unreadCount > 0 && (
              <span className="rounded-full border border-[#DBF0DD] bg-[#EEF7EC] px-2.5 py-0.5 text-[11px] font-semibold text-[#17664E]">
                {unreadCount} non lue{unreadCount > 1 ? 's' : ''}
              </span>
            )}
          </div>
          <p className="mt-1 text-[13px] text-[#73796F] sm:text-sm">
            {isMerchantSpace
              ? 'Nouvelles réservations et actualités de votre boutique.'
              : 'Confirmations et rappels liés à vos réservations.'}
          </p>
        </div>
        <BackButton
          label={isMerchantSpace ? 'Retour au compte' : 'Retour au profil'}
          to={isMerchantSpace ? '/merchant/account' : '/profile'}
          size="sm"
          className="shrink-0"
        />
      </div>

      {/* Onglets + action groupée sur la même ligne */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div
          className="flex items-center gap-1 rounded-full border border-[#DBF0DD] bg-white p-1 shadow-xs"
          role="tablist"
          aria-label="Filtre des notifications"
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12px] font-semibold transition sm:px-3.5 sm:text-[13px] ${
                tab === t.id
                  ? 'bg-[#0B2C25] text-[#FFFAF0]'
                  : 'text-[#0B2C25]/60 hover:bg-[#FFFAF0] hover:text-[#0B2C25]'
              }`}
            >
              {t.id === 'prefs' && <SlidersHorizontal size={13} />}
              {t.label}
            </button>
          ))}
        </div>

        {tab !== 'prefs' && unreadCount > 0 && (
          <button
            type="button"
            onClick={() => void handleMarkAll()}
            className="flex items-center gap-1.5 text-[13px] font-semibold text-[#17664E] transition hover:text-[#0B2C25] hover:underline"
          >
            <CheckCircle2 size={16} />
            Tout marquer comme lu
          </button>
        )}
      </div>

      {tab === 'prefs' ? (
        <div className="mt-4 overflow-hidden rounded-[24px] border border-[#DBF0DD] bg-white shadow-xs">
          <div className="flex items-center gap-3 px-5 pb-4 pt-5 sm:px-6">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#EEF7EC] text-[#17664E]">
              <SlidersHorizontal size={18} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold">Canaux de notification</h2>
              <p className="text-xs text-[#73796F]">Enregistré immédiatement, sur tous vos appareils.</p>
            </div>
          </div>

          {prefsError && (
            <div className="mx-5 mb-2 flex items-center gap-2 rounded-[12px] border border-[#F2B8B3] bg-[#FDECEA] px-3.5 py-2.5 text-[13px] text-[#B3261E] sm:mx-6">
              <AlertCircle size={16} className="shrink-0" />
              <span>{prefsError}</span>
            </div>
          )}

          <div className="divide-y divide-[#EBEEE1] border-t border-[#EBEEE1]">
            {PREF_ROWS.map((row) => {
              const Icon = row.icon;
              const checked = prefs[row.key];
              const saving = savingKey === row.key;
              return (
                <div key={row.key} className="flex items-center justify-between gap-3 px-5 py-3.5 sm:px-6">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#F4F3EC] text-[#17664E]">
                      <Icon size={17} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold sm:text-sm">{row.label}</p>
                      <p className="mt-0.5 truncate text-xs text-[#73796F]">{row.description}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    aria-label={row.label}
                    disabled={saving}
                    onClick={() => void handleTogglePref(row.key)}
                    className={`relative h-7 w-12 shrink-0 cursor-pointer rounded-full p-0.5 transition-colors disabled:opacity-60 ${
                      checked ? 'bg-[#17664E]' : 'bg-[#D9D9D9]'
                    }`}
                  >
                    <span
                      className={`block size-6 rounded-full bg-white shadow-xs transition-transform ${
                        checked ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>

          <p className="flex items-start gap-2 px-5 py-4 text-xs leading-relaxed text-[#73796F] sm:px-6">
            <ShieldCheck size={15} className="mt-px shrink-0 text-[#17664E]" />
            Les messages importants (validation du compte, sécurité) sont toujours envoyés,
            même si vous désactivez les notifications ci-dessus.
          </p>
        </div>
      ) : (
        <div className="mt-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-[24px] border border-[#DBF0DD] bg-white px-6 py-16 text-center shadow-xs">
              <Loader2 size={24} className="animate-spin text-[#17664E]" />
              <p className="text-xs text-[#73796F]">Chargement de vos notifications…</p>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center rounded-[24px] border border-[#DBF0DD] bg-white px-6 py-16 text-center shadow-xs">
              <span className="flex size-11 items-center justify-center rounded-full bg-[#FDECEA] text-[#B3261E]">
                <AlertCircle size={20} />
              </span>
              <p className="mt-3.5 text-[15px] font-semibold">Impossible de charger vos notifications</p>
              <p className="mt-1 max-w-[420px] text-xs leading-relaxed text-[#73796F]">{error}</p>
              <button
                type="button"
                onClick={() => setReloadToken((token) => token + 1)}
                className="mt-5 flex h-10 items-center justify-center rounded-full border-[1.5px] border-[#0B2C25] px-5 text-[13px] font-semibold transition hover:bg-[#0B2C25]/5"
              >
                Réessayer
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-[24px] border border-[#DBF0DD] bg-white px-6 py-16 text-center shadow-xs">
              <span className="flex size-12 items-center justify-center rounded-full bg-[#F4F3EC] text-[#17664E]">
                <Inbox size={22} />
              </span>
              <p className="mt-3.5 text-[15px] font-semibold">
                {tab === 'unread' ? 'Aucune notification non lue' : 'Aucune notification pour le moment'}
              </p>
              <p className="mt-1 max-w-[420px] text-xs leading-relaxed text-[#73796F]">
                {tab === 'unread'
                  ? 'Tout est lu. Les nouveautés de vos réservations apparaîtront ici dès leur arrivée.'
                  : 'Les confirmations de vos réservations apparaîtront ici dès leur création.'}
              </p>
              <Link
                to={reservationsPath}
                className="mt-5 flex h-10 items-center justify-center rounded-[12px] bg-[#0B2C25] px-5 text-[13px] font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
              >
                Voir mes réservations
              </Link>
            </div>
          ) : (
            <>
              {/* Une seule carte blanche, lignes séparées par des filets fins */}
              <div className="overflow-hidden rounded-[24px] border border-[#DBF0DD] bg-white shadow-xs">
                <div className="divide-y divide-[#EBEEE1]">
                  {items.map((notif) => {
                    const Icon = iconForType(notif.type);
                    const unread = !notif.readAt;
                    return (
                      <button
                        key={notif.id}
                        type="button"
                        onClick={() => void handleItemClick(notif)}
                        className="flex w-full items-start gap-3 px-4 py-3.5 text-left transition hover:bg-[#FFFAF0] sm:px-5"
                      >
                        <span
                          className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full ${
                            unread
                              ? 'bg-[#DBF0DD] text-[#17664E]'
                              : 'bg-[#F4F3EC] text-[#0B2C25]/55'
                          }`}
                        >
                          <Icon size={16} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate text-[13px] leading-snug sm:text-sm ${
                              unread ? 'font-semibold' : 'font-medium text-[#0B2C25]/75'
                            }`}
                          >
                            {notif.title}
                          </span>
                          <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-[#0B2C25]/65 sm:text-[13px]">
                            {shortenIds(notif.body)}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1.5 pt-1">
                          <span className="whitespace-nowrap text-[11px] text-[#9AA08F]">
                            {formatRelativeTime(notif.createdAt)}
                          </span>
                          {unread && (
                            <span aria-label="Non lue" className="size-2 rounded-full bg-[#17664E]" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {hasMore && (
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    onClick={() => void handleLoadMore()}
                    disabled={loadingMore}
                    className="flex h-9 items-center justify-center gap-2 rounded-full border-[1.5px] border-[#0B2C25] bg-white px-4 text-[13px] font-semibold transition hover:bg-[#0B2C25]/5 disabled:opacity-60"
                  >
                    {loadingMore && <Loader2 size={14} className="animate-spin" />}
                    {loadingMore ? 'Chargement…' : 'Charger plus'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default NotificationsPage;
