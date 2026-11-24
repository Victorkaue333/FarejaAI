import type {
  AIClassification,
  ConversationState,
  GuardrailFlag,
  HumanHandoff,
  IntentType,
  SuggestedReply,
} from '@/lib/api/contracts';
import type { Conversation, ConversationInsight, Message } from '@/lib/api/provisional';
import { conversationId, leadId, mockLeads } from '@/features/crm/mocks/leads';

/** Conversas FICTÍCIAS no canal simulado, ligadas aos leads de src/features/crm/mocks/leads.ts. */

export const MOCK_ORGANIZATION_ID = '00000000-0000-4000-8000-0000000000a1';
export const MOCK_USER_ID = '00000000-0000-4000-8000-000000000001';
export const MOCK_MODEL = 'modelo-local-ficticio';

const uuid = (prefix: string, n: number) =>
  `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const messageId = (conv: number, k: number) => uuid('50000000', conv * 100 + k);
export const runId = (n: number) => uuid('40000000', n);
const handoffId = (n: number) => uuid('60000000', n);
const documentId = (n: number) => uuid('70000000', n);

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

type Author = Message['author'];
type MessageSeed = [author: Author, text: string, minutesAgo: number];

interface ConversationSeed {
  n: number;
  lead: number;
  contact: string;
  state: ConversationState;
  unread: number;
  messages: MessageSeed[];
}

const seeds: ConversationSeed[] = [
  {
    n: 1,
    lead: 6,
    contact: 'Renato Paiva',
    state: 'AI_ACTIVE',
    unread: 2,
    messages: [
      [
        'AI',
        'Olá, Renato! Aqui é o assistente da Fareja.AI. Vi que a VerdeCampo ainda não tem site próprio. Posso explicar como um site pode ajudar a receber contatos de novos clientes?',
        130,
      ],
      ['CONTACT', 'Oi! Pode sim. Hoje usamos só o Instagram para divulgar a empresa.', 118],
      [
        'AI',
        'Entendi. Um site institucional reúne informações da empresa, serviços e formas de contato em um só lugar, e ajuda a empresa a ser encontrada nas buscas.',
        115,
      ],
      ['CONTACT', 'Legal. Quanto custa um site desses? E em quantos dias fica pronto?', 21],
      ['CONTACT', 'Preciso saber isso antes de levar para o meu sócio.', 19],
    ],
  },
  {
    n: 2,
    lead: 8,
    contact: 'Marta Siqueira',
    state: 'AUTOMATION_PAUSED',
    unread: 0,
    messages: [
      [
        'AI',
        'Bom dia, Marta! Aqui é o assistente da Fareja.AI. Ajudamos padarias a divulgar cardápio e horários em um site simples. Posso enviar mais detalhes?',
        1580,
      ],
      ['CONTACT', 'Bom dia. Agora estamos sem tempo, talvez no mês que vem.', 1510],
      [
        'HUMAN',
        'Sem problemas, Marta. Pausei os contatos automáticos e retomamos quando for melhor para vocês.',
        1450,
      ],
    ],
  },
  {
    n: 3,
    lead: 9,
    contact: 'Diego Fontes',
    state: 'HUMAN_ACTIVE',
    unread: 0,
    messages: [
      [
        'AI',
        'Olá, Diego! Aqui é o assistente da Fareja.AI. Notei que a PetAmigo tem ótimas avaliações, mas ainda não tem site. Posso mostrar como funciona?',
        3000,
      ],
      [
        'CONTACT',
        'Pode. Temos interesse, queremos fechar um site com agendamento de banho e tosa.',
        2950,
      ],
      [
        'HUMAN',
        'Oi, Diego! Aqui é a Ana, da equipe comercial. Preparei a proposta com base no que você descreveu e enviei por e-mail.',
        1800,
      ],
      ['CONTACT', 'Recebi a proposta, vou revisar com calma e te retorno.', 180],
    ],
  },
  {
    n: 4,
    lead: 7,
    contact: 'Helena Prado',
    state: 'HUMAN_PENDING',
    unread: 1,
    messages: [
      [
        'AI',
        'Olá, Helena! Aqui é o assistente da Fareja.AI. Ajudamos construtoras a mostrar o portfólio de obras na internet. Posso explicar como funciona?',
        360,
      ],
      ['CONTACT', 'Já temos site, mas ele está desatualizado.', 300],
      [
        'AI',
        'Entendo. Podemos avaliar com você o que vale atualizar, como o portfólio de obras e o formulário de contato.',
        298,
      ],
      ['CONTACT', 'Prefiro conversar com uma pessoa da equipe, pode ser?', 40],
    ],
  },
  {
    n: 5,
    lead: 12,
    contact: 'Otávio Lins',
    state: 'CLOSED',
    unread: 0,
    messages: [
      ['HUMAN', 'Otávio, segue o contrato para assinatura, conforme combinamos na reunião.', 4920],
      ['CONTACT', 'Recebi o contrato assinado, podemos começar.', 4800],
      [
        'HUMAN',
        'Obrigado, Otávio! A equipe do Studio vai entrar em contato para o briefing.',
        4740,
      ],
    ],
  },
  {
    n: 6,
    lead: 14,
    contact: 'Sílvia Moraes',
    state: 'CLOSED',
    unread: 0,
    messages: [
      [
        'AI',
        'Olá, Sílvia! Aqui é o assistente da Fareja.AI. Ajudamos lojas de moda a apresentar coleções em um site próprio. Posso enviar exemplos?',
        6000,
      ],
      ['CONTACT', 'Não tenho interesse. Por favor, não me enviem mais mensagens.', 5880],
    ],
  },
];

export const mockMessages: Record<string, Message[]> = Object.fromEntries(
  seeds.map((s) => [
    conversationId(s.n),
    s.messages.map(([author, text, ago], i) => ({
      id: messageId(s.n, i + 1),
      conversation_id: conversationId(s.n),
      direction: author === 'CONTACT' ? ('INBOUND' as const) : ('OUTBOUND' as const),
      author,
      text,
      created_at: minutesAgo(ago),
      simulated: false,
      status: author === 'CONTACT' ? ('RECEIVED' as const) : ('SENT' as const),
      author_user_id: author === 'HUMAN' ? MOCK_USER_ID : null,
    })),
  ]),
);

export const mockHandoffs: HumanHandoff[] = [
  {
    id: handoffId(3),
    organization_id: MOCK_ORGANIZATION_ID,
    conversation_id: conversationId(3),
    lead_id: leadId(9),
    reason: 'PURCHASE_INTENT',
    triggered_by: { kind: 'SYSTEM', user_id: null },
    summary:
      'Resumo gerado por IA: o contato quer contratar um site com agendamento de banho e tosa. Valores e prazos devem ser definidos pela equipe na proposta.',
    context: { last_message_ids: [messageId(3, 2)], classification_run_id: runId(30) },
    assignee_user_id: MOCK_USER_ID,
    state: 'ACCEPTED',
    created_at: minutesAgo(2940),
    accepted_at: minutesAgo(1900),
    closed_at: null,
  },
  {
    id: handoffId(4),
    organization_id: MOCK_ORGANIZATION_ID,
    conversation_id: conversationId(4),
    lead_id: leadId(7),
    reason: 'REQUESTED_BY_CONTACT',
    triggered_by: { kind: 'SYSTEM', user_id: null },
    summary:
      'Resumo gerado por IA: o contato pediu para falar com uma pessoa. Já tem site, mas o considera desatualizado; interesse em portfólio de obras.',
    context: {
      last_message_ids: [messageId(4, 2), messageId(4, 4)],
      classification_run_id: runId(41),
    },
    assignee_user_id: null,
    state: 'PENDING',
    created_at: minutesAgo(39),
    accepted_at: null,
    closed_at: null,
  },
];

export const mockConversations: Conversation[] = seeds.map((s) => {
  const lead = mockLeads.find((l) => l.id === leadId(s.lead))!;
  const last = s.messages[s.messages.length - 1]!;
  return {
    id: conversationId(s.n),
    lead_id: lead.id,
    company_name: lead.company_name,
    identity_source: lead.identity_source,
    contact_name: s.contact,
    state: s.state,
    channel: 'SIMULATED',
    last_message_preview: last[1],
    last_message_at: minutesAgo(last[2]),
    unread_count: s.unread,
    lead_status: lead.status,
    lead_phone: lead.phone,
    handoff: mockHandoffs.find((h) => h.conversation_id === conversationId(s.n)) ?? null,
    is_favorite: false,
    is_archived: false,
  };
});

const classification = (
  n: number,
  intent: IntentType,
  intent_confidence: number,
  objections: AIClassification['objections'],
  signals: Partial<AIClassification['signals']> = {},
): AIClassification => ({
  schema_version: '1',
  run_id: runId(n),
  model: MOCK_MODEL,
  intent,
  intent_confidence,
  objections,
  signals: { requests_human: false, opt_out: false, purchase_intent: false, ...signals },
  language: 'pt-BR',
  latency_ms: 900 + n * 10,
});

const citation = (doc: number, chunk: string, score: number) => ({
  document_id: documentId(doc),
  document_version: 1,
  chunk_id: chunk,
  score,
});

export const mockClassifications: AIClassification[] = [
  classification(11, 'QUESTION_PRICE', 0.86, [
    {
      type: 'DECISION_MAKER',
      confidence: 0.62,
      evidence: 'Preciso saber isso antes de levar para o meu sócio.',
    },
  ]),
  classification(21, 'OBJECTION', 0.81, [
    {
      type: 'TIMING',
      confidence: 0.84,
      evidence: 'Agora estamos sem tempo, talvez no mês que vem.',
    },
  ]),
  classification(31, 'INTEREST', 0.77, []),
  classification(
    41,
    'REQUEST_HUMAN',
    0.93,
    [
      {
        type: 'ALREADY_HAS_SITE',
        confidence: 0.7,
        evidence: 'Já temos site, mas ele está desatualizado.',
      },
    ],
    { requests_human: true },
  ),
  classification(51, 'PURCHASE_INTENT', 0.88, [], { purchase_intent: true }),
  classification(
    61,
    'OPT_OUT',
    0.97,
    [{ type: 'NO_NEED', confidence: 0.6, evidence: 'Não tenho interesse.' }],
    {
      opt_out: true,
    },
  ),
];

export const mockSuggestions: SuggestedReply[] = [
  {
    schema_version: '1',
    run_id: runId(12),
    text: 'Ótima pergunta, Renato! O investimento e o prazo dependem do escopo do site, como páginas, conteúdo e integrações. Para não passar uma informação imprecisa, uma pessoa da nossa equipe vai preparar a proposta e enviar para você e seu sócio avaliarem. Posso pedir que ela fale com você por aqui?',
    recommended_action: 'WAIT',
    rationale:
      'O contato pediu preço e prazo. Não há valores nem prazos aprovados no catálogo, então a proposta precisa vir de uma pessoa.',
    confidence: 0.78,
    citations: [citation(1, 'playbook-precos-3', 0.81)],
    guardrail_flags: ['PRICE_NOT_IN_CATALOG', 'DEADLINE_PROMISE'],
    requires_human_review: true,
  },
  {
    schema_version: '1',
    run_id: runId(22),
    text: 'Combinado, Marta! Fico à disposição. Quando for um bom momento, é só responder esta mensagem.',
    recommended_action: 'RESPOND',
    confidence: 0.8,
    citations: [],
    guardrail_flags: [],
    requires_human_review: false,
  },
  {
    schema_version: '1',
    run_id: runId(32),
    text: 'Perfeito, Diego! Se surgir qualquer dúvida sobre a proposta, estou por aqui.',
    recommended_action: 'RESPOND',
    confidence: 0.82,
    citations: [],
    guardrail_flags: [],
    requires_human_review: false,
  },
  {
    schema_version: '1',
    run_id: runId(42),
    text: 'Claro, Helena! Vou chamar uma pessoa da nossa equipe para continuar a conversa com você.',
    recommended_action: 'HANDOFF',
    rationale: 'O contato pediu atendimento humano.',
    confidence: 0.9,
    citations: [citation(2, 'faq-atendimento-1', 0.74)],
    guardrail_flags: [],
    requires_human_review: false,
  },
];

/** Último resultado de IA de cada conversa (rota ainda PENDENTE no contrato). */
export const mockInsights: Record<string, ConversationInsight> = Object.fromEntries(
  seeds.map((s, i) => [
    conversationId(s.n),
    {
      classification: mockClassifications[i] ?? null,
      suggestion: mockSuggestions.find((r) => r.run_id === runId(s.n * 10 + 2)) ?? null,
    },
  ]),
);

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');

/**
 * Classificador de palavras-chave que imita o AI Engine para mensagens novas (ex.: simuladas).
 * shortcut: regras fixas, sem modelo; trocar pela chamada real ao backend no modo api.
 */
export function classifyMock(text: string, contactName: string | null): ConversationInsight {
  const t = normalize(text);
  const name = contactName?.split(' ')[0] ?? '';
  const greet = name ? `, ${name}` : '';
  const reply = (
    body: string,
    action: SuggestedReply['recommended_action'],
    confidence: number,
    flags: GuardrailFlag[] = [],
  ): SuggestedReply => ({
    schema_version: '1',
    run_id: crypto.randomUUID(),
    text: body,
    recommended_action: action,
    confidence,
    citations: flags.length
      ? [citation(1, 'playbook-precos-3', 0.79)]
      : [citation(3, 'servicos-site-1', 0.72)],
    guardrail_flags: flags,
    requires_human_review: flags.length > 0,
  });
  const result = (
    intent: IntentType,
    confidence: number,
    signals: Partial<AIClassification['signals']>,
    suggestion: SuggestedReply | null,
  ): ConversationInsight => ({
    classification: {
      ...classification(0, intent, confidence, [], signals),
      run_id: crypto.randomUUID(),
    },
    suggestion,
  });

  if (/nao (me )?(envie|mande)|parar|pare de|descadastr|remov|nao quero receber/.test(t)) {
    return result('OPT_OUT', 0.95, { opt_out: true }, null);
  }
  if (/(nao|sem) (tenho |temos )?interesse|nao precisamos/.test(t)) {
    return result(
      'NOT_INTERESTED',
      0.86,
      {},
      reply(`Sem problemas${greet}! Obrigado pelo retorno.`, 'WAIT', 0.7),
    );
  }
  if (/pessoa|humano|atendente|vendedor/.test(t)) {
    return result(
      'REQUEST_HUMAN',
      0.9,
      { requests_human: true },
      reply(
        `Claro${greet}! Vou chamar uma pessoa da nossa equipe para continuar a conversa com você.`,
        'HANDOFF',
        0.88,
      ),
    );
  }
  if (/fechar|contratar|podemos comecar|vamos comecar/.test(t)) {
    return result(
      'PURCHASE_INTENT',
      0.87,
      { purchase_intent: true },
      reply(
        `Que ótimo${greet}! Vou avisar uma pessoa da equipe para preparar a proposta com você.`,
        'HANDOFF',
        0.85,
      ),
    );
  }
  if (/preco|valor|quanto custa|investimento|orcamento|prazo|quantos dias/.test(t)) {
    const flags: GuardrailFlag[] = ['PRICE_NOT_IN_CATALOG'];
    if (/prazo|dias|quando fica/.test(t)) flags.push('DEADLINE_PROMISE');
    return result(
      'QUESTION_PRICE',
      0.84,
      {},
      reply(
        `Obrigado pela pergunta${greet}! Valores e prazos dependem do escopo do site. Uma pessoa da nossa equipe vai preparar a proposta e enviar para você avaliar.`,
        'WAIT',
        0.76,
        flags,
      ),
    );
  }
  return result(
    'QUESTION_SERVICE',
    0.72,
    {},
    reply(
      `Obrigado pela mensagem${greet}! Posso explicar como funciona a criação do site e o que ele pode incluir para a sua empresa.`,
      'RESPOND',
      0.74,
    ),
  );
}
