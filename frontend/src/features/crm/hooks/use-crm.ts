'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LeadStatus } from '@/lib/api/contracts';
import {
  addActivity,
  addLeadNote,
  completeActivity,
  confirmLeadName,
  dismissNameReview,
  getLeadTimeline,
  listLeads,
  listOpportunities,
  registerProposal,
  transitionLead,
  updateLeadPhone,
} from '../api/crm';
import type { Lead } from '@/lib/api/provisional';
import type { ActivityType } from '../lib/timeline';

export const crmKeys = {
  leads: ['crm', 'leads'] as const,
  opportunities: ['crm', 'opportunities'] as const,
  timeline: (leadId: string) => ['crm', 'timeline', leadId] as const,
};

export const useLeads = () => useQuery({ queryKey: crmKeys.leads, queryFn: () => listLeads() });
export const useOpportunities = () =>
  useQuery({ queryKey: crmKeys.opportunities, queryFn: listOpportunities });

export function useTransitionLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { leadId: string; to: LeadStatus; reason?: string }) =>
      transitionLead(vars.leadId, vars.to, vars.reason),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['crm'] });
    },
  });
}

export function useRegisterProposal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      lead: Lead;
      amount: number;
      title: string;
      confirmedName: string | null;
    }) => registerProposal(vars.lead, vars.amount, vars.title, vars.confirmedName),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['crm'] });
    },
  });
}

export function useConfirmLeadName() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { leadId: string; name: string }) => confirmLeadName(vars.leadId, vars.name),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['crm'] });
    },
  });
}

export function useDismissNameReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (leadId: string) => dismissNameReview(leadId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['crm'] });
    },
  });
}

/** Histórico do lead (FR-CRM-002); carrega quando a gaveta abre. */
export const useLeadTimeline = (leadId: string | null) =>
  useQuery({
    queryKey: crmKeys.timeline(leadId ?? ''),
    queryFn: () => getLeadTimeline(leadId!),
    enabled: !!leadId,
  });

// Nota, atividade e conclusão mudam histórico, próxima ação e "atualizado": recarrega o CRM inteiro.
const useCrmMutation = <V>(fn: (vars: V) => Promise<void>) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['crm'] });
    },
  });
};

export const useAddLeadNote = () =>
  useCrmMutation((v: { leadId: string; note: string }) => addLeadNote(v.leadId, v.note));
export const useAddActivity = () =>
  useCrmMutation(
    (v: { opportunityId: string; type: ActivityType; description?: string; due_at?: string }) =>
      addActivity(v.opportunityId, { type: v.type, description: v.description, due_at: v.due_at }),
  );
export const useCompleteActivity = () =>
  useCrmMutation((v: { opportunityId: string; activityId: string }) =>
    completeActivity(v.opportunityId, v.activityId),
  );
export const useUpdateLeadPhone = () =>
  useCrmMutation((v: { leadId: string; phone: string }) => updateLeadPhone(v.leadId, v.phone));
