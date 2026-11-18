import type { Channel, ConversationState, LeadStatus } from '@fareja/database';

/** Leads em que o envio AUTOMÁTICO é permitido ("a partir de CONTACT_ALLOWED", SDD §10.4). */
const AUTOMATIC_LEAD_STATUSES: ReadonlySet<LeadStatus> = new Set<LeadStatus>([
  'CONTACT_ALLOWED',
  'CONTACTED',
  'REPLIED',
  'INTERESTED',
  'PROPOSAL',
]);

export interface ContactFacts {
  kind: 'AUTOMATIC' | 'HUMAN';
  channel: Channel;
  leadStatus: LeadStatus;
  /** Supressão ativa da empresa inteira ou do contato no canal. */
  suppressed: boolean;
  /** Registro mais recente (lead, canal) GRANTED e não vencido. */
  hasValidPermission: boolean;
  conversationState?: ConversationState;
}

export type PolicyBlock =
  | 'CONTACT_SUPPRESSED'
  | 'CONTACT_PERMISSION_MISSING'
  | 'LEAD_OPTED_OUT'
  | 'LEAD_NOT_CONTACTABLE'
  | 'CONVERSATION_STATE_BLOCKS_SEND';
export type PolicyResult = { allowed: true } | { allowed: false; code: PolicyBlock; detail: string };

const block = (code: PolicyBlock, detail: string): PolicyResult => ({ allowed: false, code, detail });

/**
 * Política de contato (FR-COMP-001/002, FR-MSG-004), na ordem do SDD §10.4. Função pura.
 * Permissão: obrigatória para envio automático e para envio humano em canal real; o canal SIMULATED
 * não alcança ninguém, então envio humano simulado não exige permissão (divergência registrada com o
 * SDD §10.4, que pede permissão para qualquer envio). Janela/limite de taxa: só campanhas (PENDENTE).
 */
export function evaluateContactPolicy(f: ContactFacts): PolicyResult {
  if (f.suppressed) return block('CONTACT_SUPPRESSED', 'Contato com opt-out/supressão ativa.');
  const needsPermission = f.kind === 'AUTOMATIC' || f.channel !== 'SIMULATED';
  if (needsPermission && !f.hasValidPermission) {
    return block('CONTACT_PERMISSION_MISSING', 'Não há permissão de contato válida para este canal.');
  }
  if (f.leadStatus === 'OPTED_OUT') return block('LEAD_OPTED_OUT', 'Lead fez opt-out.');
  if (f.kind === 'AUTOMATIC' && !AUTOMATIC_LEAD_STATUSES.has(f.leadStatus)) {
    return block(
      'LEAD_NOT_CONTACTABLE',
      `Envio automático exige lead a partir de CONTACT_ALLOWED (atual: ${f.leadStatus}).`,
    );
  }
  if (f.conversationState) {
    const ok = f.kind === 'AUTOMATIC' ? f.conversationState === 'AI_ACTIVE' : f.conversationState !== 'CLOSED';
    if (!ok)
      return block('CONVERSATION_STATE_BLOCKS_SEND', `Conversa em ${f.conversationState} não permite este envio.`);
  }
  return { allowed: true };
}
