import { fetchAllPages, markTruncated, toNotification, wire } from '@/lib/api/adapters';
import { apiFetch } from '@/lib/api/client';
import { mockDelay } from '@/lib/api/mock';
import type { AppNotification } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { mockNotifications } from '../mocks/notifications';

/** GET /v1/notifications (FR-NOTIF-001). */
export async function listNotifications(): Promise<AppNotification[]> {
  if (isMock()) return mockDelay(mockNotifications, 200);
  const page = await fetchAllPages('/v1/notifications', wire.notification, 'As notificações');
  return markTruncated(page.items.map(toNotification), page.truncated);
}

/** PATCH /v1/notifications/{id}/read — idempotente; só a do próprio usuário. */
export async function markNotificationRead(id: string): Promise<void> {
  if (isMock()) {
    await mockDelay(null, 100);
    const n = mockNotifications.find((x) => x.id === id);
    if (n) n.read = true;
    return;
  }
  await apiFetch(`/v1/notifications/${id}/read`, { method: 'PATCH' });
}

/** POST /v1/notifications/read-all — marca todas as não lidas do usuário. */
export async function markAllNotificationsRead(): Promise<void> {
  if (isMock()) {
    await mockDelay(null, 100);
    for (const n of mockNotifications) n.read = true;
    return;
  }
  await apiFetch('/v1/notifications/read-all', { method: 'POST' });
}
