'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LeadStatus } from '@/lib/api/contracts';
import {
  confirmLeadName,
  dismissNameReview,
  listLeads,
  listOpportunities,
  registerProposal,
  transitionLead,
} from '../api/crm';
import type { Lead } from '@/lib/api/provisional';

export const crmKeys = {
  leads: ['crm', 'leads'] as const,
  opportunities: ['crm', 'opportunities'] as const,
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
