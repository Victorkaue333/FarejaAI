import { apiFetch } from '@/lib/api/client';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import { isMock } from '@/lib/env';

// --- tipos (docs/contracts/openapi.backend.v1.yaml: AlertSettings, AlertTestResult) ---

export const ALERT_EVENTS = [
  'PURCHASE_INTENT',
  'HUMAN_REQUESTED',
  'PROPOSAL_ACCEPTED',
  'CAMPAIGN_REPLY',
] as const;
export type AlertEvent = (typeof ALERT_EVENTS)[number];

export interface AlertSettings {
  phone_e164: string | null;
  events: AlertEvent[];
  updated_at: string | null;
}
export type AlertSettingsInput = Pick<AlertSettings, 'phone_e164' | 'events'>;
export type AlertTestStatus =
  | 'SENT'
  | 'FAILED'
  | 'OUTCOME_UNKNOWN'
  | 'BELL_ONLY'
  | 'RATE_LIMITED'
  | 'DISABLED'
  | 'NO_PHONE'
  | 'DUPLICATE';

/** Celular BR em E.164, como o backend exige (alerts/alert-rules.ts). */
export const isAlertPhone = (p: string) => /^\+55[1-9]{2}9\d{8}$/.test(p);

export const mockAlerts: { settings: AlertSettings } = {
  settings: { phone_e164: null, events: [...ALERT_EVENTS], updated_at: null },
};

export async function getAlertSettings(): Promise<AlertSettings> {
  if (isMock()) return mockDelay(() => mockAlerts.settings);
  return apiFetch<AlertSettings>('/v1/alerts/settings');
}

export async function saveAlertSettings(input: AlertSettingsInput): Promise<AlertSettings> {
  if (isMock())
    return mockDelay(() => {
      mockAlerts.settings = { ...input, updated_at: new Date().toISOString() };
      return mockAlerts.settings;
    });
  return apiFetch<AlertSettings>('/v1/alerts/settings', { method: 'PUT', body: input });
}

/** Mock: sem WhatsApp real conectado, o teste cai no sino (como no backend). */
export async function sendTestAlert(): Promise<{ status: AlertTestStatus }> {
  if (isMock())
    return mockDelay(() => {
      if (!mockAlerts.settings.phone_e164)
        mockProblem(
          422,
          'ALERT_PHONE_MISSING',
          'Número ausente',
          'Salve o número pessoal antes de testar.',
        );
      return { status: 'BELL_ONLY' as const };
    });
  return apiFetch<{ status: AlertTestStatus }>('/v1/alerts/test', { method: 'POST' });
}
