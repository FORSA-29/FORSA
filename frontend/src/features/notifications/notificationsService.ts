// frontend/src/features/notifications/notificationsService.ts
// Appels MS5 (/api/notifications) via authFetch MS1 : même session, même
// rafraîchissement dédoublonné du token access pour tous les services.
import { authFetch, parseJsonSafe } from '../auth/services/authService';

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  channel: string;
  status: string;
  readAt: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface NotificationListPage {
  items: AppNotification[];
  page: number;
  limit: number;
  total: number;
  unreadCount: number;
}

/** Événement fenêtre émis après lecture (cloche/sidebar se resynchronisent). */
export const NOTIFICATIONS_CHANGED_EVENT = 'forsa:notifications-changed';

export function notifyNotificationsChanged(): void {
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
}

async function assertOk(res: Response, fallback: string): Promise<any> {
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data?.error?.message || data?.message || fallback);
  }
  return data;
}

export async function listNotifications(params: {
  page?: number;
  limit?: number;
  unread?: boolean;
}): Promise<NotificationListPage> {
  const query = new URLSearchParams({
    page: String(params.page ?? 1),
    limit: String(params.limit ?? 20),
  });
  if (params.unread) query.set('unread', 'true');
  const res = await authFetch(`/api/notifications?${query.toString()}`);
  const data = await assertOk(res, 'Impossible de charger vos notifications.');
  return {
    items: (data.items ?? []) as AppNotification[],
    page: data.page ?? params.page ?? 1,
    limit: data.limit ?? params.limit ?? 20,
    total: data.total ?? 0,
    unreadCount: data.unreadCount ?? 0,
  };
}

export async function markNotificationRead(id: string): Promise<void> {
  const res = await authFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
  await assertOk(res, 'Impossible de marquer cette notification comme lue.');
  notifyNotificationsChanged();
}

export async function markAllNotificationsRead(): Promise<number> {
  const res = await authFetch('/api/notifications/read-all', { method: 'POST' });
  const data = await assertOk(res, 'Impossible de tout marquer comme lu.');
  notifyNotificationsChanged();
  return typeof data.updated === 'number' ? data.updated : 0;
}
