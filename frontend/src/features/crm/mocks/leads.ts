import type { LeadStatus } from '@/lib/api/contracts';
import type { Activity, Lead, Opportunity } from '@/lib/api/provisional';

/** Empresas FICTÍCIAS. Telefones na faixa 5555 e domínios .exemplo, sem relação com empresas reais. */
export const leadId = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const opportunityId = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const conversationId = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

type Seed = [
  n: number,
  name: string,
  niche: string,
  city: string,
  status: LeadStatus,
  score: number,
  value: number | null,
  site: string | null,
  conv: number | null,
];

const seeds: Seed[] = [
  [1, 'Sabor da Serra', 'Restaurante', 'Belo Horizonte - MG', 'NEW', 82, null, null, null],
  [
    2,
    'Clínica VidaPlena',
    'Clínica médica',
    'Curitiba - PR',
    'RESEARCHED',
    74,
    null,
    'vidaplena.exemplo',
    null,
  ],
  [3, 'Mercado Bom Preço', 'Supermercado', 'Fortaleza - CE', 'NEW', 61, null, null, null],
  [
    4,
    'Alvo Contábil',
    'Contabilidade',
    'São Paulo - SP',
    'QUALIFIED',
    88,
    null,
    'alvocontabil.exemplo',
    null,
  ],
  [
    5,
    'Nexum Digital',
    'Agência de marketing',
    'Rio de Janeiro - RJ',
    'CONTACT_ALLOWED',
    79,
    null,
    'nexum.exemplo',
    null,
  ],
  [
    6,
    'VerdeCampo Agronegócios',
    'Agronegócio',
    'Ribeirão Preto - SP',
    'INTERESTED',
    91,
    7200,
    null,
    1,
  ],
  [
    7,
    'Construtora TerraNova',
    'Construção civil',
    'Campinas - SP',
    'REPLIED',
    70,
    null,
    'terranova.exemplo',
    4,
  ],
  [8, 'Padaria Pão de Ouro', 'Padaria', 'Belo Horizonte - MG', 'CONTACTED', 77, null, null, 2],
  [9, 'PetAmigo', 'Pet shop', 'Goiânia - GO', 'PROPOSAL', 84, 5000, null, 3],
  [
    10,
    'Estúdio Criativo',
    'Design e branding',
    'Recife - PE',
    'PROPOSAL',
    68,
    6500,
    'estudiocriativo.exemplo',
    null,
  ],
  [11, 'TechMove', 'Tecnologia', 'São Paulo - SP', 'WON', 90, 9800, 'techmove.exemplo', null],
  [12, 'Barbearia Navalha', 'Barbearia', 'Belo Horizonte - MG', 'WON', 92, 4200, null, 5],
  [
    13,
    'Hotel Vista Mar',
    'Hotelaria',
    'Florianópolis - SC',
    'LOST',
    58,
    null,
    'vistamar.exemplo',
    null,
  ],
  [14, 'Moda Essencial', 'Varejo de moda', 'Curitiba - PR', 'OPTED_OUT', 55, null, null, 6],
  [
    15,
    'AutoCenter Líder',
    'Serviços automotivos',
    'Salvador - BA',
    'INTERESTED',
    73,
    null,
    null,
    null,
  ],
];

const owners = ['Ana Ribeiro', 'Bruno Costa', null] as const;

export const mockLeads: Lead[] = seeds.map(
  ([n, name, niche, city, status, score, , site, conv]) => ({
    id: leadId(n),
    company_name: name,
    identity_source: 'google_places',
    contact_simulated: false,
    niche,
    city,
    status,
    score,
    score_breakdown: [
      {
        rule: 'NO_WEBSITE',
        points: site ? 0 : 30,
        reason: site ? 'Tem site próprio' : 'Sem site identificado',
      },
      {
        rule: 'REVIEWS',
        points: Math.min(30, score - 40),
        reason: 'Volume de avaliações acima da média do nicho',
      },
      { rule: 'PHONE', points: 10, reason: 'Telefone comercial informado' },
    ],
    rules_version: 'score-v1',
    tags: n % 3 === 0 ? ['prioritário'] : n % 4 === 0 ? ['indicação'] : [],
    owner_name: owners[n % owners.length] ?? null,
    website_uri: site ? `https://${site}` : null,
    phone: `(31) 5555-${String(100 + n).padStart(4, '0')}`,
    place_id: `ChIJ-ficticio-${n}`,
    conversation_id: conv ? conversationId(conv) : null,
    updated_at: hoursAgo(n * 5),
    confirmed_name: null,
    // Padaria Pão de Ouro: nome do contato no WhatsApp suspeito → "nome a confirmar" (FICTÍCIO)
    name_review_required: n === 8,
    name_candidates: { whatsapp: n === 8 ? 'Deus é bom 🙏' : null, google: name },
    contact_address_source: conv ? ('CHANNEL' as const) : null,
  }),
);

const activity = (
  id: string,
  kind: Activity['kind'],
  summary: string,
  h: number,
  author = 'Ana Ribeiro',
): Activity => ({
  id,
  kind,
  summary,
  author_name: author,
  created_at: hoursAgo(h),
});

export const mockOpportunities: Opportunity[] = seeds
  .filter(([, , , , status]) => ['INTERESTED', 'PROPOSAL', 'WON', 'REPLIED'].includes(status))
  .map(([n, , , , status, , value]) => {
    const lead = mockLeads.find((l) => l.id === leadId(n))!;
    return {
      id: opportunityId(n),
      lead_id: lead.id,
      lead,
      // Título genérico: nunca derivado do nome vindo da Google (ADR-04, complemento 2).
      title: 'Oportunidade',
      value_amount: value,
      currency: 'BRL' as const,
      next_action:
        status === 'WON' ? null : { label: 'Enviar proposta revisada', due_at: hoursAgo(-20) },
      last_contact_at: hoursAgo(n),
      activities: [
        activity(`a-${n}-1`, 'MESSAGE', 'Conversa registrada no canal simulado', n + 1),
        activity(
          `a-${n}-2`,
          'AI_EVENT',
          'Agente IA classificou intenção de interesse (sugestão)',
          n + 3,
          'Agente IA',
        ),
        activity(`a-${n}-3`, 'STAGE_CHANGE', 'Lead qualificado manualmente', n + 26),
      ],
      studio_project_id: n === 11 ? 'sp-1' : null,
    };
  });
