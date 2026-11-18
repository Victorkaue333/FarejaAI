import type { LeadStatus } from '@/lib/api/contracts';

/**
 * Tabela de transições de LeadStatus (docs/contracts/README.md#leadstatus).
 * A autoridade é o backend; aqui ela serve ao mock (que responde 409 igual ao backend)
 * e para a interface sugerir os próximos passos.
 */
export const TERMINAL: LeadStatus[] = ['WON', 'LOST', 'OPTED_OUT'];

/** Transições que só o sistema dispara (envio confirmado, mensagem recebida). */
export const SYSTEM_ONLY: Partial<Record<LeadStatus, LeadStatus>> = {
  CONTACT_ALLOWED: 'CONTACTED',
  CONTACTED: 'REPLIED',
};

const USER_NEXT: Partial<Record<LeadStatus, LeadStatus[]>> = {
  NEW: ['RESEARCHED'],
  RESEARCHED: ['QUALIFIED'],
  QUALIFIED: ['CONTACT_ALLOWED'],
  REPLIED: ['INTERESTED'],
  INTERESTED: ['PROPOSAL'],
  PROPOSAL: ['WON', 'LOST'],
  LOST: ['RESEARCHED'], // reabertura: admin+
};

export type TransitionCheck =
  | { ok: true }
  | {
      ok: false;
      code: 'LEAD_TRANSITION_INVALID' | 'LEAD_TRANSITION_SYSTEM_ONLY' | 'REASON_REQUIRED';
      detail: string;
    };

export function checkUserTransition(
  from: LeadStatus,
  to: LeadStatus,
  reason?: string,
): TransitionCheck {
  if (from === to)
    return { ok: false, code: 'LEAD_TRANSITION_INVALID', detail: 'O lead já está neste estado.' };
  if (from === 'OPTED_OUT')
    return {
      ok: false,
      code: 'LEAD_TRANSITION_INVALID',
      detail: 'Descadastrado é terminal e irreversível.',
    };
  if (to === 'OPTED_OUT') return { ok: true };
  if (SYSTEM_ONLY[from] === to)
    return {
      ok: false,
      code: 'LEAD_TRANSITION_SYSTEM_ONLY',
      detail: 'Esta transição só acontece pelo sistema (envio confirmado ou resposta recebida).',
    };
  if (to === 'LOST' && !TERMINAL.includes(from)) {
    return reason?.trim()
      ? { ok: true }
      : {
          ok: false,
          code: 'REASON_REQUIRED',
          detail: 'Informe o motivo para marcar como perdido.',
        };
  }
  if (USER_NEXT[from]?.includes(to)) return { ok: true };
  return {
    ok: false,
    code: 'LEAD_TRANSITION_INVALID',
    detail: 'Transição fora da tabela do funil.',
  };
}

/** Próximos estados que um usuário pode pedir a partir de `from` (sem contar OPTED_OUT). */
export function allowedUserTargets(from: LeadStatus): LeadStatus[] {
  const next = [...(USER_NEXT[from] ?? [])];
  if (!TERMINAL.includes(from) && !next.includes('LOST')) next.push('LOST');
  return next;
}
