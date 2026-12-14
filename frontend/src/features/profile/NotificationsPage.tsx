// frontend/src/features/profile/NotificationsPage.tsx
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  Clock,
  Mail,
  Send,
  Sliders,
  Inbox,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { getCurrentUser, updateUserProfile, AuthUser } from '../auth/services/authService';
import { listNotifications } from '../notifications/api';
import { useNotifications } from '../notifications/NotificationsProvider';
import { NotificationIcon } from '../notifications/NotificationIcon';
import { formatRelativeTime, type NotificationLocale } from '../notifications/i18n';
import type { Notification } from '../notifications/types';

const PAGE_SIZE = 20;
const LOCALES: NotificationLocale[] = ['fr', 'ar'];

export const NotificationsPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    unreadCount,
    total: totalNotifications,
    locale,
    dir,
    setLocale,
    t,
    markRead,
    markAllRead,
    syncCounts,
  } = useNotifications();

  const [activeTab, setActiveTab] = useState<'all' | 'unread' | 'prefs'>('all');
  const [user, setUser] = useState<AuthUser | null>(null);

  // Liste des notifications in-app (MS5)
  const [items, setItems] = useState<Notification[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  // Préférences de notification
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [pushAlerts, setPushAlerts] = useState(true);
  const [telegramAlerts, setTelegramAlerts] = useState(true);
  const [prefsSaving, setPrefsSaving] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function loadData() {
      try {
        const u = await getCurrentUser();
        if (mounted && u) {
          setUser(u);
          const prefs = (u as any).preferences;
          if (prefs) {
            if (prefs.emailNotifications !== undefined) {
              setEmailAlerts(prefs.emailNotifications);
            }
            if (prefs.telegramNotifications !== undefined) {
              setTelegramAlerts(prefs.telegramNotifications);
            }
          }
        }
      } catch {
        const cached = localStorage.getItem('forsa_user');
        if (cached && mounted) {
          try {
            const u = JSON.parse(cached);
            setUser(u);
          } catch {}
        }
      }
    }
    loadData();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'prefs') return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    listNotifications({
      page: 1,
      limit: PAGE_SIZE,
      unread: activeTab === 'unread',
    })
      .then((data) => {
        if (cancelled) return;
        setItems(data.items);
        setPage(1);
        setTotal(data.total);
        syncCounts(
          activeTab === 'all'
            ? { total: data.total, unreadCount: data.unreadCount }
            : { unreadCount: data.unreadCount }
        );
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t('errorLoad'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, reloadToken, syncCounts, t]);

  const handleNotificationClick = async (notification: Notification) => {
    if (notification.readAt) return;

    const now = new Date().toISOString();
    setItems((prev) =>
      prev.map((item) => (item.id === notification.id ? { ...item, readAt: now } : item))
    );
    await markRead(notification.id);
  };

  const handleMarkAllRead = async () => {
    const now = new Date().toISOString();
    setItems((prev) => prev.map((item) => (item.readAt ? item : { ...item, readAt: now })));
    if (activeTab === 'unread') {
      setItems([]);
      setTotal(0);
    }
    await markAllRead();
  };

  const handleLoadMore = async () => {
    if (loadingMore) return;

    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const data = await listNotifications({
        page: nextPage,
        limit: PAGE_SIZE,
        unread: activeTab === 'unread',
      });
      setItems((prev) => [...prev, ...data.items]);
      setPage(nextPage);
      setTotal(data.total);
      syncCounts({ unreadCount: data.unreadCount });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errorLoad'));
    } finally {
      setLoadingMore(false);
    }
  };

  const handleTogglePreference = async (
    key: 'emailNotifications' | 'telegramNotifications' | 'pushEnabled',
    curr: boolean,
    setter: (v: boolean) => void
  ) => {
    const nextVal = !curr;
    setter(nextVal);
    setPrefsSaving(true);
    try {
      const cached = localStorage.getItem('forsa_user');
      if (cached) {
        const parsed = JSON.parse(cached);
        const u = parsed.user || parsed;
        if (!u.preferences) u.preferences = {};
        u.preferences[key] = nextVal;
        localStorage.setItem('forsa_user', JSON.stringify(parsed));
      }
      await updateUserProfile({ [key]: nextVal }).catch(() => {});
    } catch (err) {
      console.warn('Error saving pref:', err);
    } finally {
      setPrefsSaving(false);
    }
  };

  const allCount = totalNotifications;
  const hasMore = items.length < total;

  return (
    <div
      dir={dir}
      className="min-h-screen bg-[#fffaf0] p-4 sm:p-6 md:p-8 font-poppins text-[#0B2C25]"
      data-name="Client · Notifications"
    >
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Navigation & En-tête */}
        <div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-[#0b2c25]">
                  {t('title')}
                </h1>
                {unreadCount > 0 && (
                  <span className="text-xs font-bold text-white bg-[#17664e] px-2.5 py-0.5 rounded-full">
                    {unreadCount}
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-[#0b2c25]/75 mt-1">{t('subtitle')}</p>
            </div>

            <div className="flex items-center gap-3 self-start sm:self-auto">
              <div className="flex items-center gap-1" aria-label={t('language')}>
                {LOCALES.map((code) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={locale === code}
                    onClick={() => setLocale(code)}
                    className={`rounded-full px-2 py-1 text-[11px] font-semibold uppercase transition cursor-pointer ${
                      locale === code
                        ? 'bg-[#0b2c25] text-white'
                        : 'text-[#0b2c25]/60 hover:bg-stone-100'
                    }`}
                  >
                    {code}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => navigate('/profile')}
                className="border-[1.5px] border-[#0b2c25] hover:bg-[#0b2c25]/5 text-[#0b2c25] text-xs font-semibold px-4 py-2 rounded-full transition cursor-pointer"
              >
                {t('backToProfile')}
              </button>
            </div>
          </div>
        </div>

        {/* Onglets de navigation */}
        <div className="flex items-center justify-between gap-3 border-b border-[#ebeee1] pb-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`px-4 py-2 rounded-full text-xs font-semibold transition cursor-pointer ${
                activeTab === 'all'
                  ? 'bg-[#0b2c25] text-white shadow-xs'
                  : 'text-[#0b2c25]/70 hover:bg-stone-100'
              }`}
            >
              {t('allTab')} ({allCount})
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('unread')}
              className={`px-4 py-2 rounded-full text-xs font-semibold transition cursor-pointer ${
                activeTab === 'unread'
                  ? 'bg-[#0b2c25] text-white shadow-xs'
                  : 'text-[#0b2c25]/70 hover:bg-stone-100'
              }`}
            >
              {t('unreadTab')} ({unreadCount})
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('prefs')}
              className={`px-4 py-2 rounded-full text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'prefs'
                  ? 'bg-[#0b2c25] text-white shadow-xs'
                  : 'text-[#0b2c25]/70 hover:bg-stone-100'
              }`}
            >
              <Sliders className="size-3.5" />
              <span>{t('preferencesTab')}</span>
            </button>
          </div>

          {activeTab !== 'prefs' && unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              className="text-xs font-medium text-[#17664e] hover:underline cursor-pointer hidden sm:inline"
            >
              {t('markAllRead')}
            </button>
          )}
        </div>

        {/* Contenu de l'onglet actif */}
        {activeTab === 'prefs' ? (
          /* ─── ONGLET PRÉFÉRENCES ─── */
          <div className="bg-white rounded-[24px] border-[1.5px] border-[#dbf0dd] p-6 shadow-sm space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-[#ebeee1]">
              <div className="size-11 rounded-full bg-[#eef7ec] border border-[#235347]/30 flex items-center justify-center text-[#17664e] shrink-0">
                <Sliders className="size-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[#0b2c25]">{t('prefsTitle')}</h2>
                <p className="text-xs text-[#0b2c25]/60">{t('prefsSubtitle')}</p>
              </div>
            </div>

            <div className="divide-y divide-[#ebeee1]">
              {/* Notifications par E-mail */}
              <div className="flex items-center justify-between py-4 px-2 hover:bg-[#fffaf0] rounded-[16px] transition">
                <div className="flex items-center gap-3.5">
                  <div className="size-10 rounded-full bg-[#ebeee1] flex items-center justify-center text-[#0b2c25] shrink-0">
                    <Mail className="size-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-[#0b2c25]">{t('emailTitle')}</h4>
                    <p className="text-xs text-[#0b2c25]/60">{t('emailDesc')}</p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={emailAlerts}
                  onClick={() =>
                    handleTogglePreference('emailNotifications', emailAlerts, setEmailAlerts)
                  }
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                    emailAlerts ? 'bg-[#0b2c25]' : 'bg-stone-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block size-6 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                      emailAlerts ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Notifications In-App & Push */}
              <div className="flex items-center justify-between py-4 px-2 hover:bg-[#fffaf0] rounded-[16px] transition">
                <div className="flex items-center gap-3.5">
                  <div className="size-10 rounded-full bg-[#ebeee1] flex items-center justify-center text-[#0b2c25] shrink-0">
                    <Bell className="size-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-[#0b2c25]">{t('pushTitle')}</h4>
                    <p className="text-xs text-[#0b2c25]/60">{t('pushDesc')}</p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={pushAlerts}
                  onClick={() =>
                    handleTogglePreference('pushEnabled', pushAlerts, setPushAlerts)
                  }
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                    pushAlerts ? 'bg-[#0b2c25]' : 'bg-stone-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block size-6 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                      pushAlerts ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Notifications Telegram */}
              <div className="flex items-center justify-between py-4 px-2 hover:bg-[#fffaf0] rounded-[16px] transition">
                <div className="flex items-center gap-3.5">
                  <div className="size-10 rounded-full bg-[#ebeee1] flex items-center justify-center text-[#0b2c25] shrink-0">
                    <Send className="size-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-[#0b2c25]">{t('telegramTitle')}</h4>
                    <p className="text-xs text-[#0b2c25]/60">{t('telegramDesc')}</p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={telegramAlerts}
                  onClick={() =>
                    handleTogglePreference('telegramNotifications', telegramAlerts, setTelegramAlerts)
                  }
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                    telegramAlerts ? 'bg-[#0b2c25]' : 'bg-stone-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block size-6 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                      telegramAlerts ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* ─── ONGLET LISTE DES NOTIFICATIONS ─── */
          <div className="space-y-3">
            {loading ? (
              <div className="py-16 bg-white rounded-[24px] border border-[#dbf0dd] flex flex-col items-center justify-center text-center p-6 gap-3 shadow-xs">
                <Loader2 className="size-6 animate-spin text-[#17664e]" />
                <p className="text-xs text-[#0b2c25]/60">{t('loading')}</p>
              </div>
            ) : error ? (
              <div className="py-16 bg-white rounded-[24px] border border-[#dbf0dd] flex flex-col items-center justify-center text-center p-6 gap-3 shadow-xs">
                <div className="size-12 rounded-full bg-[#fdf3d8] flex items-center justify-center text-[#b3261e]">
                  <AlertCircle className="size-6" />
                </div>
                <h3 className="text-base font-semibold text-[#0b2c25]">{t('errorLoad')}</h3>
                <p className="text-xs text-[#0b2c25]/60 max-w-sm">{error}</p>
                <button
                  type="button"
                  onClick={() => setReloadToken((token) => token + 1)}
                  className="mt-2 rounded-full border-[1.5px] border-[#0b2c25] px-4 py-2 text-xs font-semibold text-[#0b2c25] hover:bg-[#0b2c25]/5 transition cursor-pointer"
                >
                  {t('retry')}
                </button>
              </div>
            ) : items.length > 0 ? (
              <>
                {items.map((notif) => (
                  <button
                    key={notif.id}
                    type="button"
                    onClick={() => void handleNotificationClick(notif)}
                    className={`w-full p-4 rounded-[20px] border transition flex items-start gap-3.5 text-start cursor-pointer ${
                      notif.readAt
                        ? 'bg-white border-[#dbf0dd]/70 shadow-xs'
                        : 'bg-[#eef7ec]/40 border-[#235347]/30 shadow-sm'
                    }`}
                  >
                    <div className="size-10 rounded-full bg-[#eef7ec] border border-[#235347]/30 flex items-center justify-center text-[#17664e] shrink-0 mt-0.5">
                      <NotificationIcon type={notif.type} />
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-[#0b2c25] truncate">
                          {notif.title}
                        </h4>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] text-[#0b2c25]/50 flex items-center gap-1">
                            <Clock className="size-3" />
                            <span>{formatRelativeTime(notif.createdAt, locale)}</span>
                          </span>
                          {!notif.readAt && (
                            <span className="size-2 rounded-full bg-[#17664e]" />
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-[#0b2c25]/75 mt-1 leading-relaxed">
                        {notif.body}
                      </p>
                    </div>
                  </button>
                ))}

                {hasMore && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => void handleLoadMore()}
                      disabled={loadingMore}
                      className="rounded-full border-[1.5px] border-[#0b2c25] px-5 py-2 text-xs font-semibold text-[#0b2c25] hover:bg-[#0b2c25]/5 transition disabled:opacity-50 cursor-pointer"
                    >
                      {loadingMore ? t('loading') : t('loadMore')}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="py-16 bg-white rounded-[24px] border border-[#dbf0dd] flex flex-col items-center justify-center text-center p-6 gap-3 shadow-xs">
                <div className="size-12 rounded-full bg-[#eef7ec] flex items-center justify-center text-[#17664e]">
                  <Inbox className="size-6" />
                </div>
                <h3 className="text-base font-semibold text-[#0b2c25]">
                  {activeTab === 'unread' ? t('emptyUnread') : t('emptyAll')}
                </h3>
                <p className="text-xs text-[#0b2c25]/60 max-w-sm">{t('emptyHint')}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default NotificationsPage;
