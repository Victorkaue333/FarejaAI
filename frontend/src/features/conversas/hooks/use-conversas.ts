'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isSendOutcomeUncertain } from '@/lib/api/errors';
import type { Conversation } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { clearDrafts } from '@/lib/hooks/use-draft';
import {
  acceptHandoff,
  getInsight,
  getMessagingStatus,
  listConversations,
  listMessages,
  markClientRefused,
  markConversationRead,
  openConversation,
  recordContactPermission,
  requestHandoff,
  requestSuggestion,
  reviewSend,
  type SendReviewOutcome,
  sendHumanMessage,
  setAutomation,
  setConversationPreferences,
  hideMessageForMe,
  simulateInbound,
} from '../api/conversas';

export const conversasKeys = {
  all: ['conversas'] as const,
  list: ['conversas', 'list'] as const,
  messages: (id: string) => ['conversas', 'messages', id] as const,
  insight: (id: string) => ['conversas', 'insight', id] as const,
  messagingStatus: ['conversas', 'messaging-status'] as const,
};

export const useMessagingStatus = () =>
  useQuery({
    queryKey: conversasKeys.messagingStatus,
    queryFn: getMessagingStatus,
    staleTime: 30_000,
  });

/**
 * Polling leve só no modo api (mensagem nova chega pelo backend; sem websocket). O React Query pausa com a aba
 * em segundo plano. A lista recarrega também os leads (nome/status), por isso o intervalo maior.
 */
const poll = (ms: number) => (isMock() ? false : ms);

/**
 * Falha de um polling com dados na tela não vira tela de erro (desmontaria a conversa e o rascunho digitado);
 * o próximo ciclo tenta de novo. Sem dados, o erro aparece normalmente.
 */
export function keepData<Q extends { data?: unknown; isError: boolean }>(q: Q): Q {
  return q.isError && q.data !== undefined ? ({ ...q, isError: false } as Q) : q;
}

/** Lista completa: filtros por estado são aplicados na tela para manter as contagens dos chips. */
export const useConversations = () =>
  keepData(
    useQuery({
      queryKey: conversasKeys.list,
      queryFn: () => listConversations(),
      refetchInterval: poll(15_000),
    }),
  );

export const useMessages = (id: string) =>
  keepData(
    useQuery({
      queryKey: conversasKeys.messages(id),
      queryFn: () => listMessages(id),
      refetchInterval: poll(10_000),
    }),
  );

/** Última análise gravada (GET .../insight): sobrevive ao recarregar; mensagem nova a marca como antiga. */
export const useInsight = (id: string) =>
  keepData(
    useQuery({
      queryKey: conversasKeys.insight(id),
      queryFn: () => getInsight(id),
      refetchInterval: poll(15_000),
    }),
  );

/** Abrir a conversa zera as não lidas de quem abriu; recarrega só a lista. */
export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: markConversationRead,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: conversasKeys.list }),
  });
}

/** Favoritar/arquivar (da pessoa): só a lista muda. */
export function useConversationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; favorite?: boolean; archived?: boolean }) =>
      setConversationPreferences(v.id, { favorite: v.favorite, archived: v.archived }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: conversasKeys.list }),
  });
}

/** "Apagar para mim": recarrega as mensagens da conversa e a prévia da lista. */
export function useHideMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { conversationId: string; messageId: string }) =>
      hideMessageForMe(v.conversationId, v.messageId),
    onSuccess: (_r, v) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: conversasKeys.messages(v.conversationId) }),
        queryClient.invalidateQueries({ queryKey: conversasKeys.list }),
      ]),
  });
}

/** Mutação que, ao terminar, recarrega lista, mensagens e análise (as respostas não trazem a conversa). */
function useConversationMutation<V, R>(
  fn: (vars: V) => Promise<R>,
  onSuccess?: (data: R, vars: V) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data, vars) => onSuccess?.(data, vars),
    onSettled: () => {
      // envio e mensagem recebida podem mudar o LeadStatus (CONTACTED/REPLIED) no backend
      void queryClient.invalidateQueries({ queryKey: ['crm'] });
      return queryClient.invalidateQueries({ queryKey: conversasKeys.all });
    },
  });
}

export function useRequestSuggestion() {
  const queryClient = useQueryClient();
  return useConversationMutation(
    (id: string) => requestSuggestion(id),
    (data, id) => queryClient.setQueryData(conversasKeys.insight(id), data),
  );
}

/** "Assumir conversa": cria o handoff quando preciso e depois aceita (HUMAN_PENDING → HUMAN_ACTIVE). */
export const useAssumeConversation = () =>
  useConversationMutation(async (conv: Pick<Conversation, 'id' | 'state'>) => {
    if (conv.state === 'AI_ACTIVE' || conv.state === 'AUTOMATION_PAUSED')
      await requestHandoff(conv.id);
    return acceptHandoff(conv.id);
  });

export const useSetAutomation = () =>
  useConversationMutation(
    (v: { id: string; to: 'AI_ACTIVE' | 'AUTOMATION_PAUSED'; reason?: string }) =>
      setAutomation(v.id, v.to, v.reason),
  );

export const useRecordContactPermission = () =>
  useConversationMutation(
    (v: {
      conv: Pick<Conversation, 'id' | 'lead_id' | 'channel' | 'lead_phone' | 'lead_status'>;
      justification: string;
    }) => recordContactPermission(v.conv, v.justification),
    // Aqui e não na tela: o formulário some com o sucesso (permissão registrada) antes do callback do mutate.
    (_data, v) => clearDrafts(`:base-legal:${v.conv.id}`),
  );

/**
 * Envio confirmado (ou de resultado incerto, sem "tentar de novo") apaga o rascunho guardado da conversa aqui,
 * e não só na tela: se a pessoa trocou de conversa antes da resposta, ele não volta para ser reenviado.
 */
export const useSendHumanMessage = () =>
  useConversationMutation(async (v: { id: string; text: string }) => {
    try {
      const sent = await sendHumanMessage(v.id, v.text);
      clearDrafts(`:conversa:${v.id}`);
      return sent;
    } catch (e) {
      if (isSendOutcomeUncertain(e)) clearDrafts(`:conversa:${v.id}`);
      throw e;
    }
  });

export const useReviewSend = () =>
  useConversationMutation((v: { messageId: string; outcome: SendReviewOutcome }) =>
    reviewSend(v.messageId, v.outcome),
  );

export const useSimulateInbound = () =>
  useConversationMutation((v: { id: string; text: string }) => simulateInbound(v.id, v.text));

export const useOpenConversation = () =>
  useConversationMutation((leadId: string) => openConversation(leadId));

/** Cliente recusou: proposta → Recusada (ou lead → Perdido). Recarrega CRM, conversas e documentos. */
export function useMarkClientRefused() {
  const queryClient = useQueryClient();
  return useConversationMutation(markClientRefused, () => {
    void queryClient.invalidateQueries({ queryKey: ['documentos'] });
  });
}
