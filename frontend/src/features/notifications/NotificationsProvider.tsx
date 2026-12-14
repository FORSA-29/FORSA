// frontend/src/features/notifications/NotificationsProvider.tsx
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { hasNotificationSession, listNotifications, markAllNotificationsRead, markNotificationRead } from './api';
import {
  getStoredNotificationLocale,
  notificationDirection,
  setStoredNotificationLocale,
  translate,
  type NotificationLocale,
} from './i18n';
import type { Notification } from './types';

const RECENT_LIMIT = 8;

export interface NotificationFeedSource {
  /** Abonne le provider à un flux. Retourne la fonction de désabonnement. */
  subscribe: (onChange: () => void) => () => void;
}

export const POLL_INTERVAL_MS = 45_000;

/**
 * Source par défaut : polling. Une source SSE/fetch-stream pourra implémenter
 * la même interface et être injectée dans le provider sans le modifier.
 */
export function createPollingNotificationSource(
  intervalMs: number = POLL_INTERVAL_MS
): NotificationFeedSource {
  return {
    subscribe(onChange) {
      const timer = setInterval(onChange, intervalMs);
      return () => clearInterval(timer);
    },
  };
}

const defaultSource = createPollingNotificationSource();

export interface NotificationsContextValue {
  recent: Notification[];
  total: number;
  unreadCount: number;
  loading: boolean;
  error: string | null;
  locale: NotificationLocale;
  dir: 'ltr' | 'rtl';
  setLocale: (locale: NotificationLocale) => void;
  t: (key: string) => string;
  refresh: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  syncCounts: (counts: { total?: number; unreadCount?: number }) => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

interface NotificationsProviderProps {
  children: React.ReactNode;
  source?: NotificationFeedSource;
}

export const NotificationsProvider: React.FC<NotificationsProviderProps> = ({
  children,
  source = defaultSource,
}) => {
  const [recent, setRecent] = useState<Notification[]>([]);
  const [total, setTotal] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [locale, setLocaleState] = useState<NotificationLocale>(() =>
    getStoredNotificationLocale()
  );

  const recentRef = useRef(recent);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const localeRef = useRef(locale);

  useEffect(() => {
    recentRef.current = recent;
  }, [recent]);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  const refresh = useCallback((): Promise<void> => {
    if (inFlightRef.current) return inFlightRef.current;

    const run = (async () => {
      if (!hasNotificationSession()) {
        setRecent([]);
        setTotal(0);
        setUnreadCount(0);
        setError(null);
        setLoading(false);
        return;
      }

      try {
        const data = await listNotifications({ page: 1, limit: RECENT_LIMIT });
        setRecent(data.items);
        setTotal(data.total);
        setUnreadCount(data.unreadCount);
        setError(null);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : translate(localeRef.current, 'errorLoad')
        );
      } finally {
        setLoading(false);
      }
    })().finally(() => {
      inFlightRef.current = null;
    });

    inFlightRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    void refresh();
    const onChanged = () => {
      void refresh();
    };
    window.addEventListener('forsa:notifications-changed', onChanged);
    const unsubscribe = source.subscribe(() => {
      void refresh();
    });
    return () => {
      window.removeEventListener('forsa:notifications-changed', onChanged);
      unsubscribe();
    };
  }, [refresh, source]);

  const setLocale = useCallback((next: NotificationLocale) => {
    setLocaleState(next);
    setStoredNotificationLocale(next);
  }, []);

  const t = useCallback((key: string) => translate(locale, key), [locale]);

  const markRead = useCallback(
    async (id: string) => {
      const target = recentRef.current.find((n) => n.id === id);
      if (target?.readAt) return;

      const now = new Date().toISOString();
      if (target) {
        recentRef.current = recentRef.current.map((n) =>
          n.id === id ? { ...n, readAt: now } : n
        );
        setRecent(recentRef.current);
        setUnreadCount((count) => Math.max(0, count - 1));
      }

      try {
        await markNotificationRead(id);
      } catch {
        await refresh();
      }
    },
    [refresh]
  );

  const markAllRead = useCallback(async () => {
    const now = new Date().toISOString();
    recentRef.current = recentRef.current.map((n) =>
      n.readAt ? n : { ...n, readAt: now }
    );
    setRecent(recentRef.current);
    setUnreadCount(0);

    try {
      await markAllNotificationsRead();
    } catch {
      await refresh();
    }
  }, [refresh]);

  const syncCounts = useCallback(
    (counts: { total?: number; unreadCount?: number }) => {
      if (typeof counts.total === 'number') setTotal(counts.total);
      if (typeof counts.unreadCount === 'number') setUnreadCount(counts.unreadCount);
    },
    []
  );

  const value = useMemo<NotificationsContextValue>(
    () => ({
      recent,
      total,
      unreadCount,
      loading,
      error,
      locale,
      dir: notificationDirection(locale),
      setLocale,
      t,
      refresh,
      markRead,
      markAllRead,
      syncCounts,
    }),
    [
      recent,
      total,
      unreadCount,
      loading,
      error,
      locale,
      setLocale,
      t,
      refresh,
      markRead,
      markAllRead,
      syncCounts,
    ]
  );

  return (
    <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
  );
};

export function useNotifications(): NotificationsContextValue {
  const context = useContext(NotificationsContext);
  if (!context) {
    throw new Error('useNotifications doit être utilisé dans un NotificationsProvider.');
  }
  return context;
}
