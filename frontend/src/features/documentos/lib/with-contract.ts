import type { DocumentItem } from '../api/documentos';

/** Propostas que já têm contrato não cancelado (não oferecem "Gerar contrato" de novo). */
export const proposalsWithContract = (items: DocumentItem[]) =>
  new Set(
    items
      .filter((i) => i.kind === 'contract' && i.status !== 'CANCELLED')
      .map((i) => i.proposal_id),
  );
