import { detectOptOut, foldText, type OptOutDetection, type OptOutVerdict } from '../compliance/opt-out-detector';

/**
 * Cenários de entrada do WhatsApp (reação, mídia, edição, apagamento, encaminhada, rajada, número em
 * outro formato). Funções puras; quem grava é o consumidor whatsapp-events (received) e quem classifica
 * é ConversationsService.suggest. Matriz: docs/reports/fase-1.4/conversas-cenarios.md.
 */

export type InboundType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'sticker'
  | 'location'
  | 'contact'
  | 'other'
  | 'reaction'
  | 'edit'
  | 'revoke';

const LABEL: Record<Exclude<InboundType, 'text' | 'reaction' | 'edit' | 'revoke'>, string> = {
  image: 'Imagem',
  video: 'Vídeo',
  audio: 'Áudio recebido',
  document: 'Documento',
  sticker: 'Figurinha',
  location: 'Localização compartilhada',
  contact: 'Contato compartilhado',
  other: 'Mensagem de tipo não suportado',
};

/**
 * Corpo gravado em messaging.messages. A API de mensagens não tem campo de tipo: o tipo fica legível no
 * próprio texto (Conversas mostra como está). Mídia nunca é baixada; áudio não é transcrito.
 */
export function inboundBody(p: { message_type: InboundType; text: string | null; forwarded?: boolean }): string {
  const text = p.text?.trim() ? p.text : null;
  let body: string;
  switch (p.message_type) {
    case 'reaction':
      return text ? `Reagiu com ${text}` : 'Removeu a reação';
    case 'revoke':
      return 'Apagou uma mensagem';
    case 'edit':
      body = `[Editada] ${text ?? ''}`.trim();
      break;
    case 'text':
      body = text ?? '[Mensagem vazia]';
      break;
    default:
      body = text ? `[${LABEL[p.message_type]}] ${text}` : `[${LABEL[p.message_type]}]`;
  }
  return p.forwarded ? `[Encaminhada] ${body}` : body;
}

/** Reação e apagamento são sinais sobre outra mensagem: não mudam funil, não passam por opt-out nem IA. */
export const isSignalOnly = (type: InboundType) => type === 'reaction' || type === 'revoke';

const HUMAN_MEDIA = new Set<InboundType>(['audio', 'video', 'image', 'document', 'location', 'contact']);
/** Mídia sem texto que só uma pessoa entende (a IA não ouve áudio nem vê imagem): vai para humano. */
export const needsHumanForMedia = (type: InboundType, text: string | null) => HUMAN_MEDIA.has(type) && !text?.trim();

/**
 * Formas do mesmo número brasileiro (E.164 com "+"): com e sem o nono dígito do celular. Contas antigas do
 * WhatsApp ainda chegam sem o 9 (+55 DD 8 dígitos) enquanto o cadastro tem 9 dígitos, e vice-versa.
 * O número recebido vem primeiro. Fora do Brasil, só ele.
 */
export function phoneVariants(phone: string): string[] {
  const m = /^\+55(\d{2})(\d{8,9})$/.exec(phone);
  if (!m) return [phone];
  const [, ddd, sub] = m as unknown as [string, string, string];
  if (sub.length === 8 && /^[6-9]/.test(sub)) return [phone, `+55${ddd}9${sub}`];
  if (sub.length === 9 && /^9[6-9]/.test(sub)) return [phone, `+55${ddd}${sub.slice(1)}`];
  return [phone];
}

/**
 * Rajada: a sequência mais recente de mensagens do contato (lista da mais nova para a mais antiga), avaliada
 * junta numa só classificação. Avisos SYSTEM (reação, apagamento) não interrompem nem entram. `block` e
 * `older` mantêm a ordem recebida (mais nova primeiro).
 */
export function latestContactBlock<T extends { direction: string; authorKind: string }>(recentDesc: T[]) {
  const msgs = recentDesc.filter((m) => m.authorKind !== 'SYSTEM');
  const first = msgs.findIndex((m) => m.direction === 'INBOUND');
  if (first < 0) return { block: [] as T[], older: [] as T[] };
  let end = first;
  while (msgs[end]?.direction === 'INBOUND') end++;
  return { block: msgs.slice(first, end), older: msgs.slice(end) };
}

const RANK: Record<OptOutVerdict, number> = { NONE: 0, POSSIBLE_OPT_OUT: 1, OPT_OUT: 2 };
/** Opt-out da rajada: o mais grave entre cada mensagem e o texto junto (pedido quebrado em duas mensagens). */
export function detectOptOutInBlock(bodies: string[]): OptOutDetection {
  return [...bodies, bodies.join('\n')].map(detectOptOut).reduce((a, b) => (RANK[b.verdict] > RANK[a.verdict] ? b : a));
}

/** "Quem é você?", "quem fala?": identidade nunca é respondida sozinha (mesma guarda do "é robô?"). */
export function asksWhoIsWriting(text: string): boolean {
  const t = foldText(text);
  return (
    /\bquem (e|eh|seria) (voce|vc|o senhor|a senhora|tu|voces|vcs)\b/.test(t) ||
    /\bquem (fala|ta falando|esta falando|me (chamou|mandou|escreveu|chamando))\b/.test(t) ||
    /^\s*quem (e|eh)\s*\??\s*$/.test(t)
  );
}

/**
 * Resposta honesta sugerida para "como conseguiu meu número?" (vai no resumo do handoff; humano envia).
 * Só afirma a origem que o sistema conhece: lead importado de busca em mapa ou cadastrado pela equipe.
 */
export function honestNumberOriginReply(importedFromSearch: boolean): string {
  const origin = importedFromSearch
    ? 'Encontramos o telefone da sua empresa no cadastro público dela em mapas na internet (busca de empresas locais).'
    : 'O contato da sua empresa foi cadastrado pela nossa equipe; posso confirmar a origem exata para você.';
  return `${origin} Se preferir não receber mais mensagens, é só avisar que não entramos mais em contato.`;
}
