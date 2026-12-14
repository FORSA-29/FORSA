// frontend/src/features/notifications/useUnreadCount.ts
// Compteur de notifications non lues MS5 pour les badges FORSA (cloche des
// en-têtes, item Notifications de la sidebar client, barre mobile).
// - Aucune session (visiteur catalogue public) : compteur à 0, aucun appel.
// - Resynchronisé à l'événement NOTIFICATIONS_CHANGED_EVENT + polling léger.
import { useEffect, useState } from 'react';
import { getAccessToken, getStoredAccessToken, getStoredRefreshToken } from '../auth/services/authService';
import {
  listNotifications,
  NOTIFICATIONS_CHANGED_EVENT,
} from './notificationsService';

const POLL_INTERVAL_MS = 60_000;

export function useUnreadCount(): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const refresh = async () => {
      if (!getAccessToken() && !getStoredAccessToken() && !getStoredRefreshToken()) {
        if (!cancelled) setCount(0);
        return;
      }
      try {
        const page = await listNotifications({ page: 1, limit: 1 });
        if (!cancelled) setCount(page.unreadCount);
      } catch {
        // MS5 indisponible/hors-ligne : on garde le dernier compteur connu.
      }
    };

    void refresh();
    const interval = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
    };
  }, []);

  return count;
}
