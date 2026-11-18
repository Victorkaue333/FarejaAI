import type { CandidateView, LeadCandidate } from '@/lib/api/contracts';

export type ContactEligibility =
  | { allowed: true }
  | {
      allowed: false;
      reason: 'DO_NOT_CONTACT' | 'ALREADY_PROSPECTED' | 'NEEDS_REVIEW';
      message: string;
    };

/**
 * Regra única de contato usada pela linha da tabela, pelo painel e pelas ações em lote
 * (FR-LEAD-005). Só empresa nova, sem dúvida de identidade, pode seguir para CRM/conversa.
 * Ver uma empresa antiga nunca habilita contato.
 */
export function canContact(candidate: LeadCandidate): ContactEligibility {
  if (
    candidate.prospecting_status === 'DO_NOT_CONTACT' ||
    candidate.exclusion_reason === 'DO_NOT_CONTACT'
  ) {
    return {
      allowed: false,
      reason: 'DO_NOT_CONTACT',
      message:
        'Esta empresa pediu para não ser contatada. A supressão é permanente e bloqueia qualquer campanha ou conversa futura (FR-COMP-002).',
    };
  }
  if (candidate.prospecting_status !== 'NEW' || candidate.exclusion_reason !== null) {
    return {
      allowed: false,
      reason: 'ALREADY_PROSPECTED',
      message:
        'Empresa já prospectada pela organização. Continue o trabalho a partir do CRM, sem novo contato por aqui.',
    };
  }
  if (candidate.match.confidence === 'LOW') {
    return {
      allowed: false,
      reason: 'NEEDS_REVIEW',
      message:
        'Possível duplicata: confirme na aba Revisar se é a mesma empresa antes de qualquer contato.',
    };
  }
  return { allowed: true };
}

/** Em qual aba o candidato aparece (espelha `view` de GET .../candidates). */
export function candidateView(candidate: LeadCandidate): CandidateView {
  if (candidate.exclusion_reason !== null || candidate.prospecting_status !== 'NEW')
    return 'previous';
  if (candidate.match.confidence === 'LOW') return 'uncertain';
  return 'new';
}
