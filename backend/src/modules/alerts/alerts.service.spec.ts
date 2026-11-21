import { describe, expect, it, vi } from 'vitest';

import { AlertsService } from './alerts.module';
import { internalAlertAllowed } from './internal-alert';

const ORG = '00000000-0000-4000-8000-000000000001';
const CONV = '00000000-0000-4000-8000-0000000000c1';
const LEAD = '00000000-0000-4000-8000-0000000000a1';

function setup(o: { connected?: boolean; last?: Date | null; inserted?: number; send?: object } = {}) {
  const db = {
    alertSettings: {
      findUnique: vi.fn().mockResolvedValue({
        phoneE164: '+5511987654321',
        events: ['PURCHASE_INTENT', 'CAMPAIGN_REPLY', 'HUMAN_REQUESTED'],
      }),
    },
    organization: { findUniqueOrThrow: vi.fn().mockResolvedValue({ timezone: 'America/Sao_Paulo' }) },
    alertDelivery: {
      findFirst: vi.fn().mockResolvedValue(o.last ? { createdAt: o.last } : null),
      count: vi.fn().mockResolvedValue(0),
      createMany: vi.fn().mockResolvedValue({ count: o.inserted ?? 1 }),
      update: vi.fn().mockResolvedValue({}),
    },
    lead: {
      findFirst: vi.fn().mockResolvedValue({
        confirmedName: 'Padaria Sol',
        company: { displayName: 'x', placeId: null, expiresAt: null },
      }),
    },
    conversation: { findUnique: vi.fn() },
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn({})),
  };
  const sender = {
    connected: vi.fn().mockResolvedValue(o.connected ?? true),
    send: vi.fn().mockResolvedValue(o.send ?? { status: 'SENT', externalMessageId: 'wa-1' }),
  };
  const notifications = { notify: vi.fn().mockResolvedValue(1) };
  const svc = new AlertsService(
    db as never,
    { WEB_ORIGIN: 'https://app.fareja.test' } as never,
    sender as never,
    notifications as never,
    {} as never,
    { onEvent: vi.fn() } as never,
  );
  return { svc, db, sender, notifications };
}
const target = { conversationId: CONV, leadId: LEAD };

describe('AlertsService.dispatch', () => {
  it('envia pelo caminho interno só com empresa, motivo e link e grava o id externo', async () => {
    const { svc, db, sender } = setup();
    expect(await svc.dispatch(ORG, 'PURCHASE_INTENT', target, 'evt-1')).toBe('SENT');
    const [, deliveryId, phone, text] = sender.send.mock.calls[0]!;
    expect(phone).toBe('+5511987654321');
    expect(text).toBe(
      `🔔 Fareja: Padaria Sol quer fechar, mostrou intenção de compra ou pediu preço. Abrir: https://app.fareja.test/conversas?c=${CONV}`,
    );
    expect(db.alertDelivery.createMany.mock.calls[0]![0].data[0]).toMatchObject({
      id: deliveryId,
      status: 'SENDING',
      sourceKey: 'evt-1',
    });
    expect(db.alertDelivery.update).toHaveBeenCalledWith({
      where: { id: deliveryId },
      data: { status: 'SENT', externalMessageId: 'wa-1' },
    });
  });

  it('mesmo evento de domínio duas vezes: um alerta só', async () => {
    const { svc, sender } = setup({ inserted: 0 });
    expect(await svc.dispatch(ORG, 'PURCHASE_INTENT', target, 'evt-1')).toBe('DUPLICATE');
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('alerta da mesma conversa há menos de 30 min: registra e não envia', async () => {
    const { svc, sender, db } = setup({ last: new Date(Date.now() - 5 * 60_000) });
    expect(await svc.dispatch(ORG, 'CAMPAIGN_REPLY', target, 'evt-2')).toBe('RATE_LIMITED');
    expect(db.alertDelivery.createMany.mock.calls[0]![0].data[0].status).toBe('RATE_LIMITED');
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('WhatsApp desconectado: só sino (e sem repetir o sino do handoff)', async () => {
    const a = setup({ connected: false });
    expect(await a.svc.dispatch(ORG, 'CAMPAIGN_REPLY', target, 'evt-3')).toBe('BELL_ONLY');
    expect(a.notifications.notify).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        type: 'OWNER_ALERT',
        resourceType: 'conversation',
        resourceId: CONV,
        roles: ['owner', 'admin'],
      }),
    );
    expect(a.sender.send).not.toHaveBeenCalled();

    const b = setup({ connected: false });
    expect(await b.svc.dispatch(ORG, 'HUMAN_REQUESTED', target, 'evt-4')).toBe('BELL_ONLY');
    expect(b.notifications.notify).not.toHaveBeenCalled();
  });

  it('falha no envio cai no sino', async () => {
    const { svc, notifications } = setup({ send: { status: 'FAILED', code: 'SESSION_NOT_CONNECTED' } });
    expect(await svc.dispatch(ORG, 'CAMPAIGN_REPLY', target, 'evt-5')).toBe('FAILED');
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('evento desligado não faz nada', async () => {
    const { svc, db } = setup();
    expect(await svc.dispatch(ORG, 'PROPOSAL_ACCEPTED', target, 'evt-6')).toBe('DISABLED');
    expect(db.alertDelivery.createMany).not.toHaveBeenCalled();
  });
});

describe('verify de alerta interno', () => {
  const rec = { organization_id: ORG, conversation_id: CONV, recipient: '5511987654321' };
  const db = (delivery: object | null, phone: string | null) =>
    ({
      alertDelivery: { findFirst: vi.fn().mockResolvedValue(delivery) },
      alertSettings: { findUnique: vi.fn().mockResolvedValue(phone ? { phoneE164: phone } : null) },
    }) as never;
  it('só a tentativa em envio e o número configurado agora', async () => {
    expect(await internalAlertAllowed(db({ id: CONV }, '+5511987654321'), rec)).toBe(true);
    expect(await internalAlertAllowed(db(null, '+5511987654321'), rec)).toBe(false);
    expect(await internalAlertAllowed(db({ id: CONV }, '+5511900000000'), rec)).toBe(false);
    expect(await internalAlertAllowed(db({ id: CONV }, null), rec)).toBe(false);
  });
});
