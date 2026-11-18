import { fetchAll, toNotification, wire } from '@/lib/api/adapters';
import { mockDelay } from '@/lib/api/mock';
import type { AppNotification } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { mockNotifications } from '../mocks/notifications';

/** GET /v1/notifications (FR-NOTIF-001). */
export async function listNotifications(): Promise<AppNotification[]> {
  if (isMock()) return mockDelay(mockNotifications, 200);
  return (await fetchAll('/v1/notifications', wire.notification, 'As notificações')).map(
    toNotification,
  );
}
