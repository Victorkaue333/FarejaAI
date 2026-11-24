import {
  fetchAll,
  fetchAllPages,
  isTruncated,
  markTruncated,
  parseWire,
  toConversation,
  toMessages,
  wire,
} from '@/lib/api/adapters';
import { apiFetch, newId } from '@/lib/api/client';
import type {
  ConversationState,
  HumanHandoff,
  LeadStatus,
  MessagingStatus,
  SuggestionResult,
} from '@/lib/api/contracts';
import { isApiError } from '@/lib/api/errors';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import type { Conversation, ConversationInsight, Message } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { getLead, leadsById, transitionLead } from '@/features/crm/api/crm';
import { listDocuments, setProposalStatus } from '@/features/documentos/api/documentos';
import { mockLeads } from '@/features/crm/mocks/leads';
import { decideAgentAction } from '../lib/decision';
import {
  classifyMock,
  MOCK_ORGANIZATION_ID,
  MOCK_USER_ID,
  mockConversations,
  mockInsights,
  mockMessages,
} from '../mocks/conversas';

// Estado em memória do mock: ações persistem enquanto a aba estiver aberta.
const store = {
  conversations: structuredClone(mockConversations),
  messages: structuredClone(mockMessages),
  insights: structuredClone(mockInsights),
  /** Mensagem recebida em que o insight guardado se baseia; se chegar outra, a IA reclassifica. */
  insightFor: Object.fromEntries(
    Object.entries(mockMessages).map(([id, msgs]) => [
      id,
      msgs.findLast((m) => m.direction === 'INBOUND')?.id,
    ]),
  ) as Record<string, string | undefined>,
};

const NOT_CONTACTABLE: LeadStatus[] = ['NEW', 'RESEARCHED', 'QUALIFIED', 'OPTED_OUT'];
export const HUMAN_SEND_STATES: ConversationState[] = ['HUMAN_ACTIVE', 'AUTOMATION_PAUSED'];

const path = (id: string, rest = '') => `/v1/conversations/${id}${rest}`;

function findConversation(id: string): Conversation {
  const conv = store.conversations.find((c) => c.id === id);
  if (!conv) return mockProblem(404, 'CONVERSATION_NOT_FOUND', 'Conversa não encontrada');
  return conv;
}

function invalidTransition(from: ConversationState, detail: string): never {
  return mockProblem(
    409,
    'CONVERSATION_TRANSITION_INVALID',
    'Transição de conversa não permitida',
    `${detail} (estado atual: ${from}).`,
  );
}

function append(
  conv: Conversation,
  message: Omit<Message, 'id' | 'conversation_id' | 'created_at'>,
): Message {
  const created: Message = {
    ...message,
    id: newId(),
    conversation_id: conv.id,
    created_at: new Date().toISOString(),
  };
  (store.messages[conv.id] ??= []).push(created);
  conv.last_message_preview = created.text;
  conv.last_message_at = created.created_at;
  return created;
}

/** GET /v1/conversations (FR-MSG-001). */
export async function listConversations(state?: ConversationState): Promise<Conversation[]> {
  if (isMock()) {
    return mockDelay(() =>
      store.conversations
        .filter((c) => !state || c.state === state)
        .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at)),
    );
  }
  const [page, leads] = await Promise.all([
    fetchAllPages('/v1/conversations', wire.conversation, 'A lista de conversas', { state }),
    leadsById(),
  ]);
  // Sem o lead não há nome nem status de contato; conversa órfã fica fora da lista em vez de quebrar a tela.
  // Lista de leads cortada também esconde conversas: a tela avisa nos dois casos.
  return markTruncated(
    page.items
      .flatMap((c) => {
        const lead = leads.get(c.lead_id);
        return lead ? [toConversation(c, lead)] : [];
      })
      .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at)),
    page.truncated || isTruncated(leads),
  );
}

/** POST /v1/conversations/{id}/read — zera as não lidas de quem abriu a conversa. */
export async function markConversationRead(id: string): Promise<void> {
  if (!isMock()) return apiFetch<void>(path(id, '/read'), { method: 'POST' });
  findConversation(id).unread_count = 0;
}

/** PATCH /v1/conversations/{id}/preferences — favorita/arquivada da pessoa da sessão (FR-MSG-005). */
export async function setConversationPreferences(
  id: string,
  prefs: { favorite?: boolean; archived?: boolean },
): Promise<void> {
  if (!isMock()) {
    await apiFetch(path(id, '/preferences'), { method: 'PATCH', body: prefs });
    return;
  }
  const conv = findConversation(id);
  if (prefs.favorite !== undefined) conv.is_favorite = prefs.favorite;
  if (prefs.archived !== undefined) conv.is_archived = prefs.archived;
}

/** DELETE /v1/conversations/{id}/messages/{messageId} — "apagar para mim": some só desta pessoa. */
export async function hideMessageForMe(id: string, messageId: string): Promise<void> {
  if (!isMock()) return apiFetch<void>(path(id, `/messages/${messageId}`), { method: 'DELETE' });
  findConversation(id);
  store.messages[id] = (store.messages[id] ?? []).filter((m) => m.id !== messageId);
}

/** GET /v1/conversations/{id}/messages. */
export async function listMessages(id: string): Promise<Message[]> {
  if (isMock()) {
    findConversation(id);
    return mockDelay(() => store.messages[id] ?? []);
  }
  return toMessages(
    await fetchAll(path(id, '/messages'), wire.message, 'As mensagens da conversa'),
  );
}

/** Análise guardada; `outdated` = chegou mensagem depois dela (o backend não devolve o rascunho antigo). */
export type StoredInsight = SuggestionResult & { outdated?: boolean };

/** GET /v1/conversations/{id}/insight — última análise gravada (null = ainda não houve). Nunca chama a IA. */
export async function getInsight(id: string): Promise<StoredInsight | null> {
  if (!isMock()) {
    const r = await apiFetch<Partial<StoredInsight> | undefined>(path(id, '/insight'));
    return r?.decision ? (r as StoredInsight) : null;
  }
  const conv = findConversation(id);
  return mockDelay(() =>
    withDecision(conv, store.insights[id] ?? { classification: null, suggestion: null }),
  );
}

function withDecision(conv: Conversation, insight: ConversationInsight): SuggestionResult {
  return {
    classification: insight.classification ?? undefined,
    suggestion: insight.suggestion ?? undefined,
    decision: decideAgentAction({
      state: conv.state,
      suppressed: conv.lead_status === 'OPTED_OUT',
      classification: insight.classification,
      suggestion: insight.suggestion,
    }),
    ai_available: true,
  };
}

/**
 * POST /v1/conversations — abre (ou retorna) a conversa do lead. O canal é do backend: WHATSAPP quando o gateway
 * real está ativo para a organização; SIMULATED fora disso. No mock, sempre SIMULATED.
 */
export async function openConversation(leadId: string): Promise<Conversation> {
  if (!isMock()) {
    const [raw, lead] = await Promise.all([
      apiFetch<unknown>('/v1/conversations', {
        method: 'POST',
        body: { lead_id: leadId },
        idempotencyKey: newId(),
      }),
      getLead(leadId),
    ]);
    return toConversation(parseWire(wire.conversation, raw, 'A conversa aberta'), lead);
  }
  await mockDelay(null, 300);
  const lead = mockLeads.find((l) => l.id === leadId);
  if (!lead) return mockProblem(404, 'LEAD_NOT_FOUND', 'Lead não encontrado');
  if (NOT_CONTACTABLE.includes(lead.status)) {
    return mockProblem(
      409,
      'CONTACT_NOT_ALLOWED',
      'Contato não permitido',
      lead.status === 'OPTED_OUT'
        ? `${lead.company_name} pediu para não receber contato; nenhuma conversa pode ser aberta.`
        : `${lead.company_name} ainda não tem contato permitido. Mova o lead para "Contato permitido" no CRM antes de abrir uma conversa.`,
    );
  }
  const existing = store.conversations.find((c) => c.lead_id === leadId);
  if (existing) return structuredClone(existing);
  const conv: Conversation = {
    id: newId(),
    lead_id: lead.id,
    company_name: lead.company_name,
    identity_source: lead.identity_source,
    contact_name: null,
    state: 'AI_ACTIVE',
    channel: 'SIMULATED',
    last_message_preview: 'Conversa aberta no canal simulado',
    last_message_at: new Date().toISOString(),
    unread_count: 0,
    lead_status: lead.status,
    handoff: null,
    is_favorite: false,
    is_archived: false,
  };
  store.conversations.push(conv);
  store.messages[conv.id] = [];
  lead.conversation_id = conv.id;
  return structuredClone(conv);
}

/** POST /v1/conversations/{id}/suggestions — classificação + rascunho; nada é enviado. */
export async function requestSuggestion(id: string): Promise<SuggestionResult> {
  if (!isMock()) return apiFetch<SuggestionResult>(path(id, '/suggestions'), { method: 'POST' });
  await mockDelay(null, 600);
  const conv = findConversation(id);
  const lastInbound = store.messages[id]?.findLast((m) => m.direction === 'INBOUND');
  if (!lastInbound) {
    return mockProblem(
      409,
      'NO_INBOUND_MESSAGE',
      'Sem mensagem do contato',
      'Ainda não há mensagem do contato para analisar.',
    );
  }
  const previous = store.insights[id];
  const insight: ConversationInsight =
    previous && store.insightFor[id] === lastInbound.id
      ? {
          classification: previous.classification && {
            ...previous.classification,
            run_id: newId(),
          },
          suggestion: previous.suggestion && { ...previous.suggestion, run_id: newId() },
        }
      : classifyMock(lastInbound.text, conv.contact_name);
  store.insights[id] = insight;
  store.insightFor[id] = lastInbound.id;
  return structuredClone(withDecision(conv, insight));
}

/** POST /v1/conversations/{id}/handoff — AI_ACTIVE/AUTOMATION_PAUSED → HUMAN_PENDING. */
export async function requestHandoff(id: string): Promise<HumanHandoff> {
  if (!isMock())
    return apiFetch<HumanHandoff>(path(id, '/handoff'), {
      method: 'POST',
      idempotencyKey: newId(),
    });
  await mockDelay(null, 300);
  const conv = findConversation(id);
  if (conv.state !== 'AI_ACTIVE' && conv.state !== 'AUTOMATION_PAUSED') {
    invalidTransition(conv.state, 'Handoff só pode ser criado com IA ativa ou automação pausada');
  }
  const handoff: HumanHandoff = {
    id: newId(),
    organization_id: MOCK_ORGANIZATION_ID,
    conversation_id: conv.id,
    lead_id: conv.lead_id,
    reason: 'MANUAL',
    triggered_by: { kind: 'USER', user_id: MOCK_USER_ID },
    summary: 'Handoff manual pedido pela equipe.',
    context: { classification_run_id: store.insights[id]?.classification?.run_id ?? null },
    assignee_user_id: null,
    state: 'PENDING',
    created_at: new Date().toISOString(),
    accepted_at: null,
    closed_at: null,
  };
  conv.state = 'HUMAN_PENDING';
  conv.handoff = handoff;
  return structuredClone(handoff);
}

/** POST /v1/conversations/{id}/handoff/accept — HUMAN_PENDING → HUMAN_ACTIVE. */
export async function acceptHandoff(id: string): Promise<HumanHandoff> {
  if (!isMock()) return apiFetch<HumanHandoff>(path(id, '/handoff/accept'), { method: 'POST' });
  await mockDelay(null, 300);
  const conv = findConversation(id);
  if (conv.state !== 'HUMAN_PENDING' || !conv.handoff) {
    invalidTransition(conv.state, 'Só é possível assumir uma conversa que aguarda humano');
  }
  conv.state = 'HUMAN_ACTIVE';
  conv.handoff = {
    ...conv.handoff,
    state: 'ACCEPTED',
    assignee_user_id: MOCK_USER_ID,
    accepted_at: new Date().toISOString(),
  };
  return structuredClone(conv.handoff);
}

/**
 * POST /v1/conversations/{id}/automation — pausar, retomar ou devolver à IA. Devolver (HUMAN_ACTIVE → AI_ACTIVE)
 * exige `reason` (auditado).
 */
export async function setAutomation(
  id: string,
  to: 'AI_ACTIVE' | 'AUTOMATION_PAUSED',
  reason?: string,
): Promise<void> {
  if (!isMock())
    return apiFetch<void>(path(id, '/automation'), {
      method: 'POST',
      body: reason ? { to, reason } : { to },
    });
  await mockDelay(null, 300);
  const conv = findConversation(id);
  const allowed =
    to === 'AUTOMATION_PAUSED'
      ? conv.state === 'AI_ACTIVE'
      : conv.state === 'AUTOMATION_PAUSED' || conv.state === 'HUMAN_ACTIVE';
  if (!allowed)
    invalidTransition(conv.state, `Mudança para ${to} não permitida pela tabela de estados`);
  if (conv.state === 'HUMAN_ACTIVE' && to === 'AI_ACTIVE' && !reason?.trim())
    mockProblem(
      422,
      'VALIDATION_FAILED',
      'Motivo obrigatório',
      'Motivo obrigatório para devolver à IA.',
    );
  if (conv.state === 'HUMAN_ACTIVE' && conv.handoff) {
    conv.handoff = {
      ...conv.handoff,
      state: 'RETURNED_TO_AI',
      closed_at: new Date().toISOString(),
    };
  }
  conv.state = to;
}

/** Passos da FSM até CONTACT_ALLOWED (só o modo mock; o backend faz isso na mesma transação). */
const TO_CONTACT_ALLOWED: LeadStatus[] = ['RESEARCHED', 'QUALIFIED', 'CONTACT_ALLOWED'];

/**
 * POST /v1/leads/{leadId}/legal-basis — base legal B2B (interesse legítimo) para falar com o lead no canal, com a
 * justificativa de quem decide (auditado). O backend registra a permissão e leva o lead até "Contato permitido" numa
 * transação só (nunca para no meio); repetir não duplica. Nada é enviado aqui.
 */
export async function recordContactPermission(
  conv: Pick<Conversation, 'id' | 'lead_id' | 'channel' | 'lead_status'>,
  justification: string,
): Promise<void> {
  if (!isMock()) {
    await apiFetch<unknown>(`/v1/leads/${conv.lead_id}/legal-basis`, {
      method: 'POST',
      body: { channel: conv.channel, justification: justification.trim() },
      idempotencyKey: newId(),
    });
    return;
  }
  await mockDelay(null, 300);
  findConversation(conv.id).contact_permission = true;
  const from = TO_CONTACT_ALLOWED.indexOf(conv.lead_status);
  if (conv.lead_status !== 'NEW' && from < 0) return; // já contatado ou adiante: nada a mover
  for (const to of TO_CONTACT_ALLOWED.slice(from + 1))
    await transitionLead(conv.lead_id, to, 'base legal registrada na conversa');
}

/**
 * Cliente recusou (confirmado por humano, nunca automático): a proposta enviada vira "Recusada" e o backend leva
 * o card para Perdido; sem proposta enviada, o lead vai para Perdido pelo mesmo caminho do menu "Mover" do CRM.
 */
export async function markClientRefused(leadId: string): Promise<'PROPOSAL' | 'LEAD'> {
  const sent = (await listDocuments({ kind: 'proposal', status: 'SENT', lead_id: leadId })).find(
    (d) => d.kind === 'proposal' && d.status === 'SENT' && d.lead_id === leadId,
  );
  if (sent) {
    await setProposalStatus(sent.id, 'REJECTED');
    return 'PROPOSAL';
  }
  await transitionLead(
    leadId,
    'LOST',
    'Cliente disse na conversa que não tem interesse',
    'NO_INTEREST',
  );
  return 'LEAD';
}

/** POST /v1/conversations/{id}/messages — envio humano, sempre pela política do backend (202). */
export async function sendHumanMessage(id: string, text: string): Promise<void> {
  if (!isMock()) {
    // shortcut: o OpenAPI não define requestBody; { text } é suposição do frontend.
    await apiFetch<unknown>(path(id, '/messages'), {
      method: 'POST',
      body: { text },
      idempotencyKey: newId(),
    });
    return;
  }
  await mockDelay(null, 400);
  const conv = findConversation(id);
  if (conv.lead_status === 'OPTED_OUT') {
    mockProblem(
      422,
      'CONTACT_OPTED_OUT',
      'Contato descadastrado',
      'O contato pediu para não receber mensagens. O envio foi bloqueado.',
    );
  }
  if (conv.state === 'CLOSED')
    invalidTransition(conv.state, 'Conversa encerrada não aceita novas mensagens');
  if (!HUMAN_SEND_STATES.includes(conv.state)) {
    mockProblem(
      409,
      'HUMAN_SEND_NOT_ALLOWED',
      'Envio humano não permitido',
      'Assuma a conversa (ou pause a automação) antes de responder.',
    );
  }
  if (!text.trim())
    mockProblem(422, 'VALIDATION_ERROR', 'Mensagem vazia', 'Escreva uma mensagem antes de enviar.');
  append(conv, { direction: 'OUTBOUND', author: 'HUMAN', text: text.trim(), simulated: false });
  // O mock faz o papel do sistema: primeiro envio confirmado → CONTACTED (contrato LeadStatus).
  systemAdvance(conv, 'CONTACT_ALLOWED', 'CONTACTED');
}

function systemAdvance(conv: Conversation, from: LeadStatus, to: LeadStatus) {
  const lead = mockLeads.find((l) => l.id === conv.lead_id);
  if (lead?.status !== from) return;
  lead.status = to;
  lead.updated_at = new Date().toISOString();
  conv.lead_status = to;
}

export type SendReviewOutcome = 'SENT' | 'NOT_SENT';

/**
 * POST /v1/messages/{id}/send-review — registra o que a pessoa conferiu no aparelho para um envio
 * não confirmado (OUTCOME_UNKNOWN). Nunca envia nada; NOT_SENT libera novos envios na conversa.
 */
export async function reviewSend(messageId: string, outcome: SendReviewOutcome): Promise<void> {
  if (!isMock()) {
    await apiFetch<unknown>(`/v1/messages/${messageId}/send-review`, {
      method: 'POST',
      body: { outcome },
    });
    return;
  }
  await mockDelay(null, 300);
  const message = Object.values(store.messages)
    .flat()
    .find((m) => m.id === messageId);
  if (!message) return mockProblem(404, 'NOT_FOUND', 'Mensagem não encontrada');
  if (message.status !== 'OUTCOME_UNKNOWN')
    mockProblem(409, 'SEND_REVIEW_NOT_APPLICABLE', 'Envio sem revisão pendente');
  message.status = outcome === 'SENT' ? 'SENT' : 'FAILED';
}

/** POST /v1/conversations/{id}/simulated-inbound — somente desenvolvimento. */
export async function simulateInbound(id: string, text: string): Promise<void> {
  if (!isMock()) {
    await apiFetch<unknown>(path(id, '/simulated-inbound'), {
      method: 'POST',
      body: { text },
      idempotencyKey: newId(),
    });
    return;
  }
  await mockDelay(null, 300);
  const conv = findConversation(id);
  if (conv.state === 'CLOSED')
    invalidTransition(conv.state, 'Conversa encerrada não recebe mensagens');
  if (!text.trim())
    mockProblem(422, 'VALIDATION_ERROR', 'Mensagem vazia', 'Escreva o texto da mensagem simulada.');
  append(conv, { direction: 'INBOUND', author: 'CONTACT', text: text.trim(), simulated: true });
  conv.unread_count += 1;
  // Mensagem recebida e idempotente → REPLIED (transição só do sistema).
  systemAdvance(conv, 'CONTACTED', 'REPLIED');
}

/**
 * GET /v1/messaging/status — estado do canal, somente leitura (FR-INT-001).
 * `null` = o servidor ainda não publica a rota (404): a UI diz que o estado não foi informado,
 * nunca inventa um.
 */
export async function getMessagingStatus(): Promise<MessagingStatus | null> {
  if (isMock()) {
    return mockDelay(() => ({
      provider: 'simulated' as const,
      gateway_mode: null,
      real_sending_enabled: false,
      connection: 'not_applicable' as const,
      session_id: null,
      checked_at: new Date().toISOString(),
    }));
  }
  try {
    return await apiFetch<MessagingStatus>('/v1/messaging/status');
  } catch (error) {
    if (isApiError(error) && error.status === 404) return null;
    throw error;
  }
}
