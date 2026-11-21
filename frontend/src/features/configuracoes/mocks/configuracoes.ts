import type { MessagingStatus } from '@/lib/api/contracts';
import type {
  AgentConfigOverview,
  CommercialCatalog,
  OrganizationProfile,
  WhatsAppPairing,
} from '../api/configuracoes';

/**
 * Demonstração da sessão real só no modo mock: `localStorage['fareja.mock.whatsapp'] = 'real'`.
 * Nada aqui fala com o WhatsApp; o QR de demonstração não pareia nada.
 */
function demoRealFlag() {
  try {
    return (
      typeof window !== 'undefined' &&
      window.localStorage.getItem('fareja.mock.whatsapp') === 'real'
    );
  } catch {
    return false;
  }
}

export const mockSettings: {
  org: OrganizationProfile;
  agent: AgentConfigOverview;
  catalog: CommercialCatalog;
  wa: {
    real: boolean;
    state: 'idle' | 'pairing' | 'logged_out';
    method: 'qr' | 'code' | null;
    startedAt: number;
  };
} = {
  org: {
    id: '00000000-0000-4000-8000-0000000000a1',
    name: 'Organização fictícia',
    commercial_name: 'Agência Exemplo (fictícia)',
    website: 'https://exemplo.invalid',
    timezone: 'America/Sao_Paulo',
  },
  agent: {
    active: {
      config_version: 1,
      status: 'ACTIVE',
      revision: 1,
      config_hash: 'a'.repeat(64),
      completed_steps: ['organization', 'services', 'ideal_customer', 'offer', 'agent_identity'],
      created_at: '2026-11-10T12:00:00.000Z',
      activated_at: '2026-11-10T12:05:00.000Z',
      config: {
        profile: {
          company_name: 'Agência Exemplo (fictícia)',
          company_presentation:
            'Criamos sites rápidos para comércios de bairro, com foco em aparecer no Google e receber pedidos pelo WhatsApp.',
          services: [{ service_id: 'site', description: 'Site institucional para comércio local' }],
          target_audience: 'Comércios locais sem site',
          service_regions: ['Zona Sul de São Paulo', 'Santo André'],
          differentials: ['Atendimento pelo WhatsApp'],
        },
        agent: { agent_name: 'Ana', tone: 'CORDIAL', reply_length: 'SHORT' },
      },
    },
    draft: null,
    versions: [
      {
        config_version: 1,
        status: 'ACTIVE',
        created_at: '2026-11-10T12:00:00.000Z',
        activated_at: '2026-11-10T12:05:00.000Z',
      },
    ],
  },
  catalog: {
    version: 2,
    revision: 1,
    services: [
      {
        service_id: 'site',
        name: 'Site institucional',
        aliases: ['site', 'página'],
        price_text: 'R$ 1.500 ou 12x de R$ 125',
        lead_time_text: '15 dias úteis',
      },
    ],
    discount_policy: { max_percent: 10, condition: 'pagamento à vista' },
    free_offers: [{ description: 'primeira visita técnica' }],
  },
  wa: { real: demoRealFlag(), state: 'idle', method: null, startedAt: 0 },
};

export function mockWaStatus(): MessagingStatus {
  const { real, state } = mockSettings.wa;
  return {
    provider: real ? 'whatsapp_gateway' : 'simulated',
    gateway_mode: real ? 'baileys' : null,
    real_sending_enabled: real,
    connection: !real
      ? 'not_applicable'
      : state === 'pairing'
        ? 'pairing'
        : state === 'logged_out'
          ? 'logged_out'
          : 'disconnected',
    session_id: real ? 'principal' : null,
    checked_at: new Date().toISOString(),
  };
}

/** QR de demonstração que "renova" a cada 20 s, como o Baileys; código fixo. */
export function mockPairingView(): WhatsAppPairing {
  const { state, method, startedAt } = mockSettings.wa;
  const pairing = state === 'pairing';
  const elapsed = Date.now() - startedAt;
  const round = elapsed < 60_000 ? 0 : 1 + Math.floor((elapsed - 60_000) / 20_000);
  const expires = startedAt + (round === 0 ? 60_000 : 60_000 + round * 20_000);
  return {
    gateway_mode: 'baileys',
    connection: mockWaStatus().connection,
    method: pairing ? method : null,
    qr: pairing && method === 'qr' ? `2@demonstracao-fareja-nao-pareia,${round}` : null,
    pairing_code: pairing && method === 'code' ? 'FAREJA42' : null,
    expires_at: pairing
      ? new Date(method === 'code' ? startedAt + 60_000 : expires).toISOString()
      : null,
    checked_at: new Date().toISOString(),
  };
}
