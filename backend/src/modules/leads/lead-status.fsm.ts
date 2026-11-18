import type { LeadStatus, MembershipRole, ProspectingStatus } from '@fareja/database';

import { ROLE_RANK } from '../auth/auth.decorators';

/**
 * FSM de LeadStatus — tabela de docs/contracts/README.md#leadstatus, função pura (T-LEAD-004).
 * `SYSTEM` = backend/worker (envio confirmado, mensagem recebida, opt-out confirmado, jobs).
 */
export type TransitionActor = { kind: 'SYSTEM' } | { kind: 'USER'; role: MembershipRole };
export type Precondition = 'SCORE' | 'PERMISSION' | 'PROPOSAL' | 'REASON';

type Who = 'SALES_OR_SYSTEM' | 'SALES' | 'SYSTEM' | 'ADMIN' | 'ANY';
interface Rule {
  from: readonly LeadStatus[] | 'NON_TERMINAL' | 'ANY';
  to: LeadStatus;
  who: Who;
  pre?: Precondition;
}

export const TERMINAL: ReadonlySet<LeadStatus> = new Set<LeadStatus>(['WON', 'LOST', 'OPTED_OUT']);

const RULES: readonly Rule[] = [
  { from: ['NEW'], to: 'RESEARCHED', who: 'SALES_OR_SYSTEM' },
  { from: ['RESEARCHED'], to: 'QUALIFIED', who: 'SALES', pre: 'SCORE' },
  { from: ['QUALIFIED'], to: 'CONTACT_ALLOWED', who: 'SALES', pre: 'PERMISSION' },
  { from: ['CONTACT_ALLOWED'], to: 'CONTACTED', who: 'SYSTEM' },
  { from: ['CONTACTED'], to: 'REPLIED', who: 'SYSTEM' },
  { from: ['REPLIED'], to: 'INTERESTED', who: 'SALES' },
  { from: ['INTERESTED'], to: 'PROPOSAL', who: 'SALES', pre: 'PROPOSAL' },
  { from: ['PROPOSAL'], to: 'WON', who: 'SALES' },
  // "PROPOSAL → LOST" está coberto por "qualquer não terminal → LOST" (motivo obrigatório).
  { from: 'NON_TERMINAL', to: 'LOST', who: 'SALES', pre: 'REASON' },
  { from: ['LOST'], to: 'RESEARCHED', who: 'ADMIN' },
  // "qualquer → OPTED_OUT", exceto ele mesmo (terminal e irreversível).
  { from: 'ANY', to: 'OPTED_OUT', who: 'ANY' },
];

export type TransitionCheck =
  { ok: true; pre?: Precondition } | { ok: false; code: 'LEAD_TRANSITION_INVALID' | 'FORBIDDEN'; detail: string };

function matchesFrom(rule: Rule, from: LeadStatus) {
  if (rule.from === 'ANY') return from !== 'OPTED_OUT';
  if (rule.from === 'NON_TERMINAL') return !TERMINAL.has(from);
  return rule.from.includes(from);
}

export function checkLeadTransition(from: LeadStatus, to: LeadStatus, actor: TransitionActor): TransitionCheck {
  const rule = RULES.find((r) => r.to === to && matchesFrom(r, from));
  if (!rule) return { ok: false, code: 'LEAD_TRANSITION_INVALID', detail: `Transição ${from} → ${to} não permitida.` };
  if (actor.kind === 'SYSTEM') {
    return rule.who === 'SALES' || rule.who === 'ADMIN'
      ? { ok: false, code: 'LEAD_TRANSITION_INVALID', detail: `Transição ${from} → ${to} é manual.` }
      : { ok: true, pre: rule.pre };
  }
  if (rule.who === 'SYSTEM') {
    return {
      ok: false,
      code: 'LEAD_TRANSITION_INVALID',
      detail: `Transição ${from} → ${to} é disparada só pelo sistema.`,
    };
  }
  const min: MembershipRole = rule.who === 'ADMIN' ? 'admin' : 'sales';
  if (ROLE_RANK[actor.role] < ROLE_RANK[min])
    return { ok: false, code: 'FORBIDDEN', detail: `Requer papel ${min} ou superior.` };
  return { ok: true, pre: rule.pre };
}

/**
 * Situação comercial da empresa (FR-LEAD-005), usada pela prospecção para filtrar empresas já trabalhadas.
 * `undefined` = mantém a atual.
 */
export function prospectingStatusFor(status: LeadStatus, lostReason?: string | null): ProspectingStatus | undefined {
  switch (status) {
    case 'CONTACTED':
    case 'REPLIED':
      return 'CONTACTED';
    case 'INTERESTED':
    case 'PROPOSAL':
      return 'IN_NEGOTIATION';
    case 'WON':
      return 'CLIENT';
    case 'OPTED_OUT':
      return 'DO_NOT_CONTACT';
    case 'LOST':
      return lostReason === 'PROPOSAL_REJECTED' ? 'PROPOSAL_REJECTED' : undefined;
    default:
      return undefined;
  }
}
