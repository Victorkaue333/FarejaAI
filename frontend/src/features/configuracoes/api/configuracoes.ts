import { apiFetch, newId } from '@/lib/api/client';
import type { MessagingStatus } from '@/lib/api/contracts';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import { isMock } from '@/lib/env';
import { getMessagingStatus } from '@/features/conversas/api/conversas';
import { mockSettings, mockPairingView, mockWaStatus } from '../mocks/configuracoes';

/** GET/PATCH /v1/organizations/current (OrganizationProfile). */
export interface OrganizationProfile {
  id: string;
  name: string;
  commercial_name: string | null;
  website: string | null;
  timezone: string;
}

/** Dados da empresa que o agente usa (agent-config: etapas organization e ideal_customer). */
export interface AgentProfile {
  company_name?: string;
  company_presentation?: string;
  target_audience?: string | null;
  service_regions?: string[];
}
interface AgentConfigVersion {
  config_version: number;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  revision: number;
  config: { profile?: AgentProfile };
}
export interface AgentConfigOverview {
  active: AgentConfigVersion | null;
  draft: AgentConfigVersion | null;
}

/** docs/contracts/schemas/CommercialCatalog.schema.json */
export interface CatalogService {
  service_id: string;
  name: string;
  aliases?: string[];
  price_text?: string | null;
  lead_time_text?: string | null;
}
export interface CommercialCatalog {
  version: 2;
  revision?: number;
  services: CatalogService[];
  discount_policy?: { max_percent: number; condition: string } | null;
  free_offers?: { description: string }[];
}

/** GET /v1/messaging/whatsapp/pairing (WhatsAppPairing). qr/pairing_code são credenciais: nunca guardar. */
export interface WhatsAppPairing {
  gateway_mode: 'simulated' | 'baileys';
  connection: MessagingStatus['connection'];
  method: 'qr' | 'code' | null;
  qr: string | null;
  pairing_code: string | null;
  expires_at: string | null;
  checked_at: string;
}
export type PairingRequest = { method: 'qr' } | { method: 'code'; phone_e164: string };

export async function updateMyName(display_name: string) {
  if (isMock()) return mockDelay(() => ({ display_name }));
  return apiFetch<{ id: string; email: string; display_name: string }>('/v1/users/me', {
    method: 'PATCH',
    body: { display_name },
  });
}

export async function getOrganization(): Promise<OrganizationProfile> {
  if (isMock()) return mockDelay(() => mockSettings.org);
  return apiFetch<OrganizationProfile>('/v1/organizations/current');
}

export async function updateWebsite(website: string | null): Promise<OrganizationProfile> {
  if (isMock())
    return mockDelay(
      () => ((mockSettings.org = { ...mockSettings.org, website }), mockSettings.org),
    );
  return apiFetch<OrganizationProfile>('/v1/organizations/current', {
    method: 'PATCH',
    body: { website },
  });
}

export async function getAgentConfig(): Promise<AgentConfigOverview> {
  if (isMock()) return mockDelay(() => mockSettings.agent);
  return apiFetch<AgentConfigOverview>('/v1/organizations/current/agent-config');
}

/**
 * Grava uma etapa no RASCUNHO do agente (PUT .../agent-config/draft/{step}). Mesmo dado do onboarding:
 * só passa a valer para a IA depois de simulado e ativado.
 */
export async function saveAgentStep(
  step: 'organization' | 'ideal_customer',
  body: Record<string, unknown>,
  draftRevision: number | undefined,
) {
  if (isMock()) {
    return mockDelay(() => {
      const base = mockSettings.agent.draft ?? mockSettings.agent.active;
      const profile = { ...base?.config.profile, ...body };
      mockSettings.agent = {
        ...mockSettings.agent,
        draft: {
          config_version: (mockSettings.agent.active?.config_version ?? 0) + 1,
          status: 'DRAFT',
          revision: (mockSettings.agent.draft?.revision ?? 0) + 1,
          config: { profile },
        },
      };
      return mockSettings.agent.draft!;
    });
  }
  return apiFetch<AgentConfigVersion>(`/v1/organizations/current/agent-config/draft/${step}`, {
    method: 'PUT',
    body: draftRevision === undefined ? body : { ...body, draft_revision: draftRevision },
  });
}

export async function getCatalog(): Promise<CommercialCatalog> {
  if (isMock()) return mockDelay(() => mockSettings.catalog);
  return apiFetch<CommercialCatalog>('/v1/settings/commercial-catalog');
}

export async function putCatalog(catalog: CommercialCatalog): Promise<CommercialCatalog> {
  if (isMock()) {
    return mockDelay(() => {
      mockSettings.catalog = { ...catalog, revision: (mockSettings.catalog.revision ?? 0) + 1 };
      return mockSettings.catalog;
    });
  }
  return apiFetch<CommercialCatalog>('/v1/settings/commercial-catalog', {
    method: 'PUT',
    body: catalog,
  });
}

/** Estado do canal (mesma rota da tela de Conversas); no mock, o estado de demonstração desta tela. */
export async function getChannelStatus(): Promise<MessagingStatus | null> {
  if (isMock()) return mockDelay(mockWaStatus);
  return getMessagingStatus();
}

export async function getPairing(): Promise<WhatsAppPairing> {
  if (isMock()) return mockDelay(mockPairingView, 120);
  return apiFetch<WhatsAppPairing>('/v1/messaging/whatsapp/pairing');
}

export async function startPairing(body: PairingRequest) {
  if (isMock()) {
    return mockDelay(() => {
      if (!mockSettings.wa.real)
        mockProblem(409, 'REAL_SESSION_DISABLED', 'Conflict', 'O gateway está em modo simulado.');
      mockSettings.wa = {
        ...mockSettings.wa,
        state: 'pairing',
        method: body.method,
        startedAt: Date.now(),
      };
      return { status: 'PAIRING_STARTED' as const, method: body.method };
    });
  }
  return apiFetch<{ status: 'PAIRING_STARTED'; method: 'qr' | 'code' }>(
    '/v1/messaging/whatsapp/pairing',
    {
      method: 'POST',
      body,
      idempotencyKey: newId(),
    },
  );
}

export async function logoutWhatsApp() {
  if (isMock()) {
    return mockDelay(() => {
      mockSettings.wa = { ...mockSettings.wa, state: 'logged_out', method: null, startedAt: 0 };
      return { status: 'LOGGED_OUT' as const, connection: 'logged_out' as const };
    });
  }
  return apiFetch<{ status: 'LOGGED_OUT'; connection: string }>('/v1/messaging/whatsapp/logout', {
    method: 'POST',
    idempotencyKey: newId(),
  });
}
