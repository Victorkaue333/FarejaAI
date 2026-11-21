import { createHash } from 'node:crypto';
import type { MessageStatus, MessageType, PayloadOf } from '../contracts/events.js';
import type { RawMessage, RawMessageUpdate } from './providers/types.js';

type Received = PayloadOf<'whatsapp.message.received'>;
type StatusUpdated = PayloadOf<'whatsapp.message.status.updated'>;

// proto.WebMessageInfo.Status: ERROR=0, PENDING=1, SERVER_ACK=2, DELIVERY_ACK=3, READ=4, PLAYED=5
const STATUS_BY_CODE: Record<number, MessageStatus> = {
  0: 'FAILED',
  1: 'PENDING',
  2: 'SENT',
  3: 'DELIVERED',
  4: 'READ',
  5: 'PLAYED',
};
// Ordem total usada nos dois lados: aplicar só se rank > rank gravado. FAILED fica entre SENT e
// DELIVERED: falha depois de entregue é ignorada, e uma entrega real ainda supera a falha.
export const STATUS_RANK: Record<MessageStatus, number> = {
  PENDING: 1,
  SENT: 2,
  FAILED: 3,
  DELIVERED: 4,
  READ: 5,
  PLAYED: 6,
};

/** Conjunto/mapa com teto de tamanho (descarta o mais antigo). */
class BoundedMap<V> {
  private map = new Map<string, V>();
  constructor(private readonly max: number) {}
  get(k: string) {
    return this.map.get(k);
  }
  set(k: string, v: V) {
    this.map.delete(k);
    this.map.set(k, v);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }
}

export const hashRef = (...parts: string[]) => createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32);

function isIndividual(jid: string): boolean {
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
}

function phoneFrom(jid: string, senderPn: string | undefined): string | null {
  const pnJid = jid.endsWith('@s.whatsapp.net') ? jid : senderPn;
  const digits = pnJid?.split('@')[0]?.split(':')[0];
  return digits && /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

type Content = NonNullable<RawMessage['message']>;
type Extracted = { type: MessageType; text: string | null; target?: string; forwarded?: true };

// proto.Message.ProtocolMessage.Type
const PROTOCOL_REVOKE = 0;
const PROTOCOL_MESSAGE_EDIT = 14;

/** Mesmo desembrulho do `normalizeMessageContent` do Baileys (temporária, visualização única, edição). */
function unwrap(m: Content | null | undefined): Content | null {
  for (let i = 0; m && i < 5; i++) {
    const inner =
      m.ephemeralMessage ??
      m.viewOnceMessage ??
      m.documentWithCaptionMessage ??
      m.viewOnceMessageV2 ??
      m.viewOnceMessageV2Extension ??
      m.editedMessage;
    if (!inner?.message) break;
    m = inner.message;
  }
  return m ?? null;
}

/**
 * Só tipo e texto/legenda. Mídia nunca é baixada; coordenadas, vCard e nome de arquivo não saem do
 * gateway (dado pessoal sem necessidade).
 */
function content(m: Content): Extracted | null {
  if (m.conversation) return { type: 'text', text: m.conversation };
  if (m.extendedTextMessage) return { type: 'text', text: m.extendedTextMessage.text ?? null };
  if (m.imageMessage) return { type: 'image', text: m.imageMessage.caption ?? null };
  if (m.videoMessage) return { type: 'video', text: m.videoMessage.caption ?? null };
  if (m.audioMessage) return { type: 'audio', text: null };
  if (m.documentMessage) return { type: 'document', text: m.documentMessage.caption ?? null };
  if (m.stickerMessage) return { type: 'sticker', text: null };
  if (m.locationMessage || m.liveLocationMessage) return { type: 'location', text: null };
  if (m.contactMessage || m.contactsArrayMessage) return { type: 'contact', text: null };
  return null;
}

function isForwarded(m: Content): boolean {
  const info =
    m.extendedTextMessage?.contextInfo ??
    m.imageMessage?.contextInfo ??
    m.videoMessage?.contextInfo ??
    m.audioMessage?.contextInfo ??
    m.documentMessage?.contextInfo;
  return Boolean(info?.isForwarded);
}

function extract(msg: RawMessage): Extracted | null {
  const m = unwrap(msg.message);
  if (!m) return null;
  if (m.reactionMessage) {
    const target = m.reactionMessage.key?.id;
    return target ? { type: 'reaction', text: m.reactionMessage.text ?? '', target } : null;
  }
  const p = m.protocolMessage;
  if (p) {
    const target = p.key?.id ?? undefined;
    if (!target) return null;
    if (p.type === PROTOCOL_REVOKE) return { type: 'revoke', text: null, target };
    if (p.type === PROTOCOL_MESSAGE_EDIT) {
      const inner = unwrap(p.editedMessage);
      const edited = inner ? content(inner) : null;
      return edited?.text ? { type: 'edit', text: edited.text, target } : null;
    }
    return null; // chaves, efêmeras, histórico etc. não são conversa
  }
  const c = content(m);
  if (!c) return m.senderKeyDistributionMessage ? null : { type: 'other', text: null };
  return isForwarded(m) ? { ...c, forwarded: true } : c;
}

function toIso(ts: RawMessage['messageTimestamp'], fallback: Date): string {
  const n = ts == null ? NaN : Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : fallback.toISOString();
}

/**
 * Converte eventos crus do provedor em payloads normalizados.
 * - Recebidas: só `notify`, só de terceiros, só conversa individual (grupo, status@broadcast, lista de
 *   transmissão e canal ficam fora); dedupe por (jid, id). Reação/edição/apagamento viram sinais sobre
 *   a mensagem original (`target_external_message_id`).
 * - Status: só de mensagens nossas; nunca regride (READ não volta para DELIVERED; ver STATUS_RANK).
 * A memória é limitada e se perde no reinício; o backend repete as duas garantias (docs/backend-contract.md).
 */
export class MessageNormalizer {
  private seen = new BoundedMap<true>(20_000);
  private statusRank = new BoundedMap<number>(20_000);

  constructor(private readonly now: () => Date = () => new Date()) {}

  received(upsertType: 'notify' | 'append', messages: RawMessage[]): { ref: string; payload: Received }[] {
    if (upsertType !== 'notify') return []; // histórico/append não é mensagem nova
    const out: { ref: string; payload: Received }[] = [];
    for (const msg of messages) {
      const jid = msg.key.remoteJid;
      const id = msg.key.id;
      if (!jid || !id || msg.key.fromMe || !isIndividual(jid)) continue;
      const ref = hashRef(jid, id);
      if (this.seen.get(ref)) continue;
      const content = extract(msg);
      if (!content) continue;
      this.seen.set(ref, true);
      out.push({
        ref,
        payload: {
          external_message_id: id,
          remote_jid: jid,
          phone_e164: phoneFrom(jid, (msg.key as { senderPn?: string }).senderPn),
          contact_name: msg.pushName ? msg.pushName.slice(0, 256) : null,
          message_type: content.type,
          text: content.text,
          wa_timestamp: toIso(msg.messageTimestamp, this.now()),
          ...(content.target ? { target_external_message_id: content.target } : {}),
          ...(content.forwarded ? { forwarded: true as const } : {}),
        },
      });
    }
    return out;
  }

  statuses(updates: RawMessageUpdate[]): { ref: string; payload: StatusUpdated }[] {
    const out: { ref: string; payload: StatusUpdated }[] = [];
    for (const { key, update } of updates) {
      const jid = key.remoteJid;
      const id = key.id;
      if (!jid || !id || !key.fromMe || update.status == null) continue;
      const status = STATUS_BY_CODE[update.status];
      if (!status) continue;
      const ref = hashRef(jid, id);
      const current = this.statusRank.get(ref) ?? -1;
      const rank = STATUS_RANK[status];
      if (rank <= current) continue; // fora de ordem ou repetido
      this.statusRank.set(ref, rank);
      out.push({ ref, payload: { external_message_id: id, remote_jid: jid, status, status_rank: rank } });
    }
    return out;
  }
}
