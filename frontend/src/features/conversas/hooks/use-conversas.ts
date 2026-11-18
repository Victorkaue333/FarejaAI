'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Conversation } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import {
  acceptHandoff,
  getInsight,
  getMessagingStatus,
  listConversations,
  listMessages,
  openConversation,
  requestHandoff,
  requestSuggestion,
  reviewSend,
  type SendReviewOutcome,
  sendHumanMessage,
  setAutomation,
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

/** Lista completa: filtros por estado são aplicados na tela para manter as contagens dos chips. */
export const useConversations = () =>
  useQuery({ queryKey: conversasKeys.list, queryFn: () => listConversations() });

export const useMessages = (id: string) =>
  useQuery({ queryKey: conversasKeys.messages(id), queryFn: () => listMessages(id) });

export const useInsight = (id: string) =>
  useQuery({
    queryKey: conversasKeys.insight(id),
    queryFn: () => getInsight(id),
    // modo api: a leitura é 501 (rota pendente); não refazer para não apagar a sugestão gerada
    ...(isMock() ? {} : { retry: false, staleTime: Infinity }),
  });

/**
 * Mutação que, ao terminar, recarrega a lista e as mensagens (as respostas não trazem a conversa).
 * No modo api o insight não é recarregado: a rota de leitura não existe (501) e apagaria a última sugestão.
 */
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
      return queryClient.invalidateQueries({
        queryKey: conversasKeys.all,
        predicate: (q) => isMock() || q.queryKey[1] !== 'insight',
      });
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
  useConversationMutation((v: { id: string; to: 'AI_ACTIVE' | 'AUTOMATION_PAUSED' }) =>
    setAutomation(v.id, v.to),
  );

export const useSendHumanMessage = () =>
  useConversationMutation((v: { id: string; text: string }) => sendHumanMessage(v.id, v.text));

export const useReviewSend = () =>
  useConversationMutation((v: { messageId: string; outcome: SendReviewOutcome }) =>
    reviewSend(v.messageId, v.outcome),
  );

export const useSimulateInbound = () =>
  useConversationMutation((v: { id: string; text: string }) => simulateInbound(v.id, v.text));

export const useOpenConversation = () =>
  useConversationMutation((leadId: string) => openConversation(leadId));
