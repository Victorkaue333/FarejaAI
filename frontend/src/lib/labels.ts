import type {
  AgentAction,
  ConversationState,
  ExclusionReason,
  GuardrailFlag,
  HandoffReason,
  IntentType,
  LeadStatus,
  MatchConfidence,
  MatchMethod,
  ObjectionType,
  ProspectingStatus,
} from '@/lib/api/contracts';

/** ADR-04: lead sem dado da Google no prazo e sem conversa. Nunca inventar nome. */
export const UNIDENTIFIED_LEAD_NAME = 'Empresa sem identificação (dados da Google expiraram)';

/** Rótulos pt-BR dos enums de contrato (DESIGN §3 e §8): o valor cru nunca vai para a tela. */
export const leadStatusLabel: Record<LeadStatus, string> = {
  NEW: 'Novo',
  RESEARCHED: 'Pesquisado',
  QUALIFIED: 'Qualificado',
  CONTACT_ALLOWED: 'Contato permitido',
  CONTACTED: 'Contatado',
  REPLIED: 'Respondeu',
  INTERESTED: 'Interessado',
  PROPOSAL: 'Proposta',
  WON: 'Ganho',
  LOST: 'Perdido',
  OPTED_OUT: 'Descadastrado',
};

export const conversationStateLabel: Record<ConversationState, string> = {
  AI_ACTIVE: 'IA ativa',
  HUMAN_PENDING: 'Aguardando humano',
  HUMAN_ACTIVE: 'Humano no controle',
  AUTOMATION_PAUSED: 'Automação pausada',
  CLOSED: 'Encerrada',
};

export const exclusionReasonLabel: Record<ExclusionReason, string> = {
  ALREADY_LEAD: 'Já é lead',
  ALREADY_CONTACTED: 'Já abordada',
  IN_NEGOTIATION: 'Em negociação',
  PROPOSAL_REJECTED: 'Proposta recusada',
  CLIENT: 'Cliente',
  DO_NOT_CONTACT: 'Não contatar',
};

export const prospectingStatusLabel: Record<ProspectingStatus, string> = {
  NEW: 'Nova',
  LEAD_SAVED: 'Lead salvo',
  CONTACTED: 'Abordada',
  IN_NEGOTIATION: 'Em negociação',
  PROPOSAL_REJECTED: 'Proposta recusada',
  CLIENT: 'Cliente',
  DO_NOT_CONTACT: 'Não contatar',
};

export const matchMethodLabel: Record<MatchMethod, string> = {
  PLACE_ID: 'mesmo place_id',
  CNPJ: 'mesmo CNPJ',
  DOMAIN_PHONE: 'mesmo domínio ou telefone',
  NAME_ADDRESS: 'nome e endereço parecidos',
  NONE: 'sem correspondência',
};

export const matchConfidenceLabel: Record<MatchConfidence, string> = {
  HIGH: 'alta',
  MEDIUM: 'média',
  LOW: 'baixa',
  NONE: 'nenhuma',
};

export const intentLabel: Record<IntentType, string> = {
  GREETING: 'Saudação',
  QUESTION_SERVICE: 'Dúvida sobre o serviço',
  QUESTION_PRICE: 'Pergunta sobre preço',
  INTEREST: 'Interesse',
  OBJECTION: 'Objeção',
  REQUEST_HUMAN: 'Pediu atendimento humano',
  PURCHASE_INTENT: 'Intenção de compra',
  OPT_OUT: 'Pediu para não receber contato',
  NOT_INTERESTED: 'Sem interesse',
  OUT_OF_SCOPE: 'Fora do escopo',
  UNKNOWN: 'Não identificada',
};

export const objectionLabel: Record<ObjectionType, string> = {
  PRICE: 'Preço',
  NO_BUDGET: 'Sem orçamento',
  TIMING: 'Momento',
  TRUST: 'Confiança',
  ALREADY_HAS_SITE: 'Já tem site',
  ALREADY_HAS_SOCIAL: 'Já usa redes sociais',
  ALREADY_HAS_PROVIDER: 'Já tem fornecedor',
  NO_NEED: 'Sem necessidade',
  DECISION_MAKER: 'Não é quem decide',
  OTHER: 'Outra',
};

export const guardrailLabel: Record<GuardrailFlag, string> = {
  PRICE_NOT_IN_CATALOG: 'Preço fora do catálogo',
  DEADLINE_PROMISE: 'Promessa de prazo',
  UNSUPPORTED_CLAIM: 'Afirmação sem fonte',
  PERSONAL_DATA: 'Dado pessoal',
  OFF_TOPIC: 'Fora do assunto',
  LOW_CONFIDENCE: 'Baixa confiança',
  DISCOUNT_OR_PROMO: 'Desconto ou condição não autorizada',
};

export const agentActionLabel: Record<AgentAction, string> = {
  RESPOND: 'Responder',
  WAIT: 'Aguardar revisão',
  HANDOFF: 'Transferir para humano',
  STOP: 'Parar contato',
};

export const handoffReasonLabel: Record<HandoffReason, string> = {
  REQUESTED_BY_CONTACT: 'Contato pediu humano',
  PURCHASE_INTENT: 'Intenção de compra',
  LOW_CONFIDENCE: 'Baixa confiança da IA',
  POLICY_BLOCK: 'Bloqueio de política',
  AI_UNAVAILABLE: 'IA indisponível',
  MANUAL: 'Manual',
  POST_SALE: 'Cliente — pós-venda',
  AMBIGUOUS_CONTACT: 'Número de mais de um lead',
};
