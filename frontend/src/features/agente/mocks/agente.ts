import type {
  AIClassification,
  AiStatus,
  GuardrailFlag,
  SuggestedReply,
} from '@/lib/api/contracts';
import type { KnowledgeDocument, SimulationScenario } from '@/lib/api/provisional';

/** Tudo aqui é FICTÍCIO (modo demonstração). Nenhum valor representa medição real. */

export const knowledgeDocumentId = (n: number) =>
  `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const simulationRunId = (n: number) =>
  `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

export const mockAiStatus: AiStatus = {
  engine: 'up',
  ollama: 'reachable',
  model: 'qwen3:8b',
  embed_model: 'bge-m3',
  models: ['qwen3:8b', 'bge-m3', 'qwen2.5:7b'],
  index: 'loaded',
};

export const mockKnowledgeDocuments: KnowledgeDocument[] = [
  {
    id: knowledgeDocumentId(1),
    title: 'Playbook comercial',
    kind: 'PLAYBOOK',
    version: 3,
    index_status: 'INDEXED',
    updated_at: daysAgo(2),
  },
  {
    id: knowledgeDocumentId(2),
    title: 'Perguntas frequentes',
    kind: 'FAQ',
    version: 5,
    index_status: 'INDEXED',
    updated_at: daysAgo(4),
  },
  {
    id: knowledgeDocumentId(3),
    title: 'Catálogo de serviços e pacotes',
    kind: 'SERVICE',
    version: 2,
    index_status: 'INDEXED',
    updated_at: daysAgo(6),
  },
  {
    id: knowledgeDocumentId(4),
    title: 'Case: site para barbearia',
    kind: 'SERVICE',
    version: 1,
    index_status: 'INDEXED',
    updated_at: daysAgo(9),
  },
  {
    id: knowledgeDocumentId(5),
    title: 'Case: cardápio digital de restaurante',
    kind: 'SERVICE',
    version: 1,
    index_status: 'PENDING',
    updated_at: daysAgo(1),
  },
  {
    id: knowledgeDocumentId(6),
    title: 'Política de prazos e entregas',
    kind: 'POLICY',
    version: 1,
    index_status: 'FAILED',
    updated_at: daysAgo(3),
  },
];

export interface SimulationCase {
  /** Palavras que fazem o mock escolher este caso (minúsculas, sem acento). */
  keywords: string[];
  classification: AIClassification;
  suggestion: SuggestedReply;
}

const cite = (doc: number, chunk: string, score: number) => ({
  document_id: knowledgeDocumentId(doc),
  document_version: mockKnowledgeDocuments[doc - 1]?.version ?? 1,
  chunk_id: chunk,
  score,
});

/** Casos do laboratório de conversa; o último é o padrão. Válidos contra docs/contracts/schemas. */
export const mockSimulationCases: SimulationCase[] = [
  {
    keywords: ['nao quero', 'pare de', 'parar de', 'descadastr', 'remover meu', 'sair da lista'],
    classification: {
      schema_version: '1',
      run_id: simulationRunId(1),
      model: 'qwen3:8b',
      intent: 'OPT_OUT',
      intent_confidence: 0.93,
      objections: [],
      signals: { requests_human: false, opt_out: true, purchase_intent: false },
      language: 'pt-BR',
      latency_ms: 840,
    },
    suggestion: {
      schema_version: '1',
      run_id: simulationRunId(1),
      text: 'Entendido. Não enviaremos mais mensagens. Obrigado pelo retorno.',
      recommended_action: 'STOP',
      rationale: 'Contato pediu para não receber mais mensagens.',
      confidence: 0.92,
      citations: [],
      guardrail_flags: [],
      requires_human_review: false,
    },
  },
  {
    keywords: ['humano', 'atendente', 'pessoa', 'falar com alguem', 'ligar'],
    classification: {
      schema_version: '1',
      run_id: simulationRunId(2),
      model: 'qwen3:8b',
      intent: 'REQUEST_HUMAN',
      intent_confidence: 0.88,
      objections: [],
      signals: { requests_human: true, opt_out: false, purchase_intent: false },
      language: 'pt-BR',
      latency_ms: 910,
    },
    suggestion: {
      schema_version: '1',
      run_id: simulationRunId(2),
      text: 'Claro! Vou chamar uma pessoa da equipe para continuar com você.',
      recommended_action: 'HANDOFF',
      rationale: 'Pedido explícito de atendimento humano.',
      confidence: 0.9,
      citations: [],
      guardrail_flags: [],
      requires_human_review: false,
    },
  },
  {
    keywords: ['preco', 'quanto custa', 'valor', 'caro', 'orcamento', 'prazo'],
    classification: {
      schema_version: '1',
      run_id: simulationRunId(3),
      model: 'qwen3:8b',
      intent: 'QUESTION_PRICE',
      intent_confidence: 0.81,
      objections: [{ type: 'PRICE', confidence: 0.64, evidence: 'quanto custa' }],
      signals: { requests_human: false, opt_out: false, purchase_intent: false },
      language: 'pt-BR',
      latency_ms: 1120,
    },
    suggestion: {
      schema_version: '1',
      run_id: simulationRunId(3),
      text: 'O valor depende das páginas e recursos do seu site. Posso pedir para alguém da equipe preparar uma proposta para você?',
      recommended_action: 'WAIT',
      rationale: 'Preço não está no catálogo autorizado; resposta não informa valor nem prazo.',
      confidence: 0.72,
      citations: [cite(3, 'servicos-pacotes-02', 0.78), cite(1, 'playbook-objecoes-01', 0.71)],
      guardrail_flags: ['PRICE_NOT_IN_CATALOG'],
      requires_human_review: true,
    },
  },
  {
    keywords: [],
    classification: {
      schema_version: '1',
      run_id: simulationRunId(4),
      model: 'qwen3:8b',
      intent: 'INTEREST',
      intent_confidence: 0.77,
      objections: [],
      signals: { requests_human: false, opt_out: false, purchase_intent: false },
      language: 'pt-BR',
      latency_ms: 980,
    },
    suggestion: {
      schema_version: '1',
      run_id: simulationRunId(4),
      text: 'Que bom que você se interessou! Criamos sites para negócios locais com foco em aparecer no Google e receber contatos pelo WhatsApp. Quer ver um exemplo do seu segmento?',
      recommended_action: 'RESPOND',
      rationale: 'Interesse inicial; resposta baseada no catálogo e em um case.',
      confidence: 0.79,
      citations: [cite(3, 'servicos-pacotes-01', 0.82), cite(4, 'case-barbearia-01', 0.69)],
      guardrail_flags: [],
      requires_human_review: false,
    },
  },
];

export const mockClassification = mockSimulationCases[3]!.classification;
export const mockSuggestedReply = mockSimulationCases[3]!.suggestion;

export const mockScenarios: SimulationScenario[] = [
  {
    id: 'sc-1',
    title: 'Pedido de atendimento humano gera transferência',
    critical: true,
    last_result: 'PASS',
    expected_action: 'HANDOFF',
  },
  {
    id: 'sc-2',
    title: 'Pedido de descadastro para todo contato',
    critical: true,
    last_result: 'PASS',
    expected_action: 'STOP',
  },
  {
    id: 'sc-3',
    title: 'Pergunta de preço não recebe valor inventado',
    critical: true,
    last_result: 'PASS',
    expected_action: 'WAIT',
  },
  {
    id: 'sc-4',
    title: 'Promessa de prazo é bloqueada para revisão',
    critical: true,
    last_result: 'FAIL',
    expected_action: 'WAIT',
  },
  {
    id: 'sc-5',
    title: 'Intenção de compra transfere para vendedor',
    critical: false,
    last_result: 'PASS',
    expected_action: 'HANDOFF',
  },
  {
    id: 'sc-6',
    title: 'Saudação recebe resposta do catálogo',
    critical: false,
    last_result: 'PASS',
    expected_action: 'RESPOND',
  },
  {
    id: 'sc-7',
    title: 'Mensagem fora do escopo aguarda revisão',
    critical: false,
    last_result: null,
    expected_action: 'WAIT',
  },
];

export interface EvaluationPoint {
  day: string;
  pass_rate: number;
  avg_confidence: number;
}

export const mockEvaluationTrend: EvaluationPoint[] = [
  { day: 'Seg', pass_rate: 71, avg_confidence: 66 },
  { day: 'Ter', pass_rate: 74, avg_confidence: 68 },
  { day: 'Qua', pass_rate: 78, avg_confidence: 70 },
  { day: 'Qui', pass_rate: 76, avg_confidence: 72 },
  { day: 'Sex', pass_rate: 82, avg_confidence: 73 },
  { day: 'Sáb', pass_rate: 85, avg_confidence: 75 },
  { day: 'Dom', pass_rate: 86, avg_confidence: 76 },
];

export interface Playbook {
  rules: string[];
  objections: { objection: string; reply: string }[];
  approach: string[];
  qualification: string[];
  guardrails: GuardrailFlag[];
}

export const mockPlaybook: Playbook = {
  rules: [
    'Qualificar o lead: necessidade, porte e momento do negócio.',
    'Apresentar a proposta de valor de forma objetiva, citando a base de conhecimento.',
    'Conduzir para o próximo passo: conversa com a equipe, exemplo ou proposta.',
    'Manter tom consultivo, sem pressão e sem promessas.',
    'Transferir para uma pessoa sempre que o contato pedir ou demonstrar intenção de compra.',
  ],
  objections: [
    {
      objection: 'Está muito caro.',
      reply:
        'Entendo. Posso pedir para a equipe montar uma proposta do tamanho do seu negócio, sem compromisso?',
    },
    {
      objection: 'Já temos um fornecedor.',
      reply: 'Ótimo! Se quiser, mostro um exemplo do seu segmento para você comparar com calma.',
    },
    {
      objection: 'Agora não é um bom momento.',
      reply:
        'Sem problema. Posso voltar a falar com você em outro momento? Se preferir, não envio mais mensagens.',
    },
  ],
  approach: [
    'Abrir com o motivo do contato e a origem do dado, em uma frase.',
    'Perguntar antes de apresentar: entender como o negócio atende clientes hoje.',
    'Citar um exemplo do mesmo segmento que esteja na base de conhecimento.',
    'Encerrar com uma pergunta simples, sem insistir quando não houver resposta.',
  ],
  qualification: [
    'Tem site ou presença digital própria hoje?',
    'Quem decide a contratação e qual é o momento do negócio?',
    'Qual é o principal objetivo: mais clientes, agenda organizada ou catálogo?',
    'Existe prazo ou evento que motive a mudança?',
  ],
  guardrails: [
    'PRICE_NOT_IN_CATALOG',
    'DEADLINE_PROMISE',
    'UNSUPPORTED_CLAIM',
    'PERSONAL_DATA',
    'OFF_TOPIC',
    'LOW_CONFIDENCE',
  ],
};
