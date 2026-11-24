import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { Conversation, ConversationState, Handoff, Message, Prisma, SuppressionSource } from '@fareja/database';

import { AppError, conflict, notFound } from '../../common/errors';
import { currentRequestId, logger } from '../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { PRISMA, type Db, type Tx } from '../../infra/infra.module';
import { AiEngineClient, AiEngineError } from '../ai-gateway/ai-engine.client';
import { activeEngineConfig } from '../agent-config/agent-config.schema';
import type { AiMessage, AIClassification, PromptRunMeta, SuggestedReply } from '../ai-gateway/ai-schemas';
import { AuditService, OutboxService } from '../audit/audit.module';
import type { Actor } from '../auth/auth.decorators';
import { ContactPolicyService } from '../compliance/compliance.module';
import { applyInboundOptOut } from '../compliance/inbound-opt-out';
import { isSuppressed } from '../compliance/suppression';
import { sanitizeContactName } from '../leads/lead-identity';
import { LeadsService } from '../leads/leads.service';
import { NotificationsService } from '../notifications/notifications.module';
import type { MessagingChannel } from './channel/messaging-channel';
import { SimulatedChannel } from './channel/messaging-channel';
import { canTransitionConversation } from './conversation-state.fsm';
import { canHideMessage, insightOf, isArchivedFor, previewOf } from './conversation-read';
import {
  aiCatalogOf,
  aiCommercialTermsOf,
  checkCommercialDraft,
  parseCommercialCatalog,
} from './commercial-guardrails';
import { asksIfAutomated, isValidE164 } from '../campaigns/campaign-rules';
import { type Decision, decide } from './decision-engine';
import { createHandoff, type HandoffInput } from './handoff';
import {
  asksWhoIsWriting,
  detectOptOutInBlock,
  honestNumberOriginReply,
  latestContactBlock,
} from './inbound-scenarios';
import { clientFacts, resolveLeadByPhone } from './post-sale';
import { WhatsAppGatewayChannel } from './whatsapp/whatsapp-gateway.channel';
import { isOsmPlace } from '../../infra/osm/osm-places.client';

const PLAYBOOK_VERSION = '1';
const HISTORY_LIMIT = 8;

/** Resumo da lista e do detalhe (FR-MSG-001): prévia curta, não lidas por pessoa e handoff aberto. */
type ConversationSummary = {
  last_message_preview: string | null;
  last_message_at: string | null;
  unread_count: number;
  handoff: ReturnType<typeof handoffView> | null;
  /** Da pessoa da sessão (FR-MSG-005). */
  is_favorite: boolean;
  is_archived: boolean;
};

export const conversationView = (
  c: Conversation,
  extra: { contactPermission?: boolean; summary?: ConversationSummary } = {},
) => ({
  id: c.id,
  lead_id: c.leadId,
  channel: c.channel,
  state: c.state,
  /** PROSPECTING ou POST_SALE (cliente escreveu; Fase 1.4). */
  purpose: c.purpose,
  is_simulated: c.isSimulated,
  /** Nome que o contato usa no canal (ADR-04); só exibição, nunca instrução. */
  contact_name: c.contactName,
  assignee_user_id: c.assigneeUserId,
  auto_reply_enabled: c.autoReplyEnabled,
  last_inbound_at: c.lastInboundAt?.toISOString() ?? null,
  last_outbound_at: c.lastOutboundAt?.toISOString() ?? null,
  closed_at: c.closedAt?.toISOString() ?? null,
  /**
   * Dá para falar pelo WhatsApp com este número: o que o contato já usou no canal vale como está (mesma regra do
   * envio, pode vir sem o nono dígito); número copiado da Google/OSM precisa ser celular BR em E.164.
   */
  contact_ready:
    c.contactAddressSource === 'CHANNEL'
      ? /^\+?[1-9]\d{7,14}$/.test(c.contactAddress ?? '')
      : isValidE164(c.contactAddress),
  /** Permissão de contato válida no canal (base legal registrada); só na lista. */
  ...(extra.contactPermission !== undefined ? { contact_permission: extra.contactPermission } : {}),
  ...extra.summary,
  created_at: c.createdAt.toISOString(),
  updated_at: c.updatedAt.toISOString(),
});

export const messageView = (m: Message) => ({
  id: m.id,
  conversation_id: m.conversationId,
  channel: m.channel,
  direction: m.direction,
  author_kind: m.authorKind,
  author_user_id: m.authorUserId,
  body: m.body,
  status: m.status,
  decided_action: m.decidedAction,
  ai_run_id: m.aiRunId,
  is_simulated: m.isSimulated,
  sent_at: m.sentAt?.toISOString() ?? null,
  created_at: m.createdAt.toISOString(),
});

/** HumanHandoff.schema.json. */
export const handoffView = (h: Handoff) => ({
  id: h.id,
  organization_id: h.organizationId,
  conversation_id: h.conversationId,
  lead_id: h.leadId,
  reason: h.reason,
  triggered_by: { kind: h.triggeredByKind, user_id: h.triggeredByUserId },
  summary: h.summary,
  context: h.context as Prisma.JsonObject,
  assignee_user_id: h.assigneeUserId,
  state: h.state,
  created_at: h.createdAt.toISOString(),
  accepted_at: h.acceptedAt?.toISOString() ?? null,
  closed_at: h.closedAt?.toISOString() ?? null,
});

@Injectable()
export class ConversationsService {
  private readonly channels: Map<string, MessagingChannel>;

  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly ai: AiEngineClient,
    private readonly policy: ContactPolicyService,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly notifications: NotificationsService,
    simulated: SimulatedChannel,
    whatsapp: WhatsAppGatewayChannel,
  ) {
    this.channels = new Map<string, MessagingChannel>([
      [simulated.channel, simulated],
      [whatsapp.channel, whatsapp],
    ]);
  }

  async get(organizationId: string, id: string) {
    const c = await this.db.conversation.findFirst({ where: { id, organizationId } });
    if (!c) throw notFound('Conversa');
    return c;
  }

  async list(actor: Actor, q: { state?: ConversationState; cursor?: string; limit: number }) {
    const rows = await this.db.conversation.findMany({
      where: { organizationId: actor.organizationId, ...(q.state ? { state: q.state } : {}) },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
    });
    const page = rows.slice(0, q.limit);
    // Uma consulta para a página: a tela diz o que falta antes de tentar enviar (mesma regra de hasValidPermission).
    const perms = await this.db.contactPermission.findMany({
      where: { organizationId: actor.organizationId, leadId: { in: page.map((c) => c.leadId) } },
      orderBy: { createdAt: 'desc' },
      select: { leadId: true, channel: true, status: true, validUntil: true },
    });
    const now = new Date();
    const permitted = (c: Conversation) => {
      const latest = perms.find((p) => p.leadId === c.leadId && p.channel === c.channel);
      return latest?.status === 'GRANTED' && (!latest.validUntil || latest.validUntil > now);
    };
    const summaries = await this.summaries(actor, page);
    const items = page.map((c) =>
      conversationView(c, { contactPermission: permitted(c), summary: summaries.get(c.id) }),
    );
    return { items, next_cursor: rows.length > q.limit ? (items.at(-1)?.id ?? null) : null };
  }

  /** Quatro consultas para a página inteira (nunca uma por conversa). */
  private async summaries(
    actor: Actor,
    convs: Pick<Conversation, 'id' | 'lastInboundAt'>[],
  ): Promise<Map<string, ConversationSummary>> {
    if (!convs.length) return new Map();
    const ids = convs.map((c) => c.id);
    const org = actor.organizationId;
    const [last, unread, handoffs, mine] = await Promise.all([
      // Rascunho não saiu: não é "última mensagem"; apagada pela pessoa também não. left() evita trazer o
      // texto inteiro só para a prévia.
      this.db.$queryRaw<{ conversation_id: string; body: string; created_at: Date }[]>`
        SELECT DISTINCT ON (m.conversation_id) m.conversation_id, left(m.body, 400) AS body, m.created_at
        FROM messaging.messages m
        WHERE m.organization_id = ${org}::uuid AND m.conversation_id = ANY(${ids}::uuid[]) AND m.status <> 'DRAFT'
          AND NOT EXISTS (SELECT 1 FROM messaging.message_hides h
                          WHERE h.message_id = m.id AND h.user_id = ${actor.userId}::uuid)
        ORDER BY m.conversation_id, m.created_at DESC, m.id DESC`,
      // Não lidas = recebidas depois da última vez que ESTA pessoa abriu a conversa (sem marca = todas).
      this.db.$queryRaw<{ conversation_id: string; n: number }[]>`
        SELECT m.conversation_id, count(*)::int AS n
        FROM messaging.messages m
        LEFT JOIN messaging.conversation_members r
          ON r.conversation_id = m.conversation_id AND r.user_id = ${actor.userId}::uuid
        WHERE m.organization_id = ${org}::uuid AND m.conversation_id = ANY(${ids}::uuid[])
          AND m.direction = 'INBOUND' AND m.author_kind <> 'SYSTEM'
          AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
        GROUP BY m.conversation_id`,
      this.db.handoff.findMany({
        where: { organizationId: org, conversationId: { in: ids }, state: { in: ['PENDING', 'ACCEPTED'] } },
      }),
      this.db.conversationMember.findMany({
        where: { organizationId: org, userId: actor.userId, conversationId: { in: ids } },
        select: { conversationId: true, favoritedAt: true, archivedAt: true },
      }),
    ]);
    return new Map(
      convs.map((c) => {
        const m = last.find((r) => r.conversation_id === c.id);
        const h = handoffs.find((r) => r.conversationId === c.id);
        const me = mine.find((r) => r.conversationId === c.id);
        return [
          c.id,
          {
            last_message_preview: m ? previewOf(m.body) : null,
            last_message_at: m?.created_at.toISOString() ?? null,
            unread_count: unread.find((r) => r.conversation_id === c.id)?.n ?? 0,
            handoff: h ? handoffView(h) : null,
            is_favorite: Boolean(me?.favoritedAt),
            is_archived: isArchivedFor({
              archivedAt: me?.archivedAt ?? null,
              lastInboundAt: c.lastInboundAt,
              handoffPending: h?.state === 'PENDING',
            }),
          },
        ];
      }),
    );
  }

  /**
   * PATCH /v1/conversations/{id}/preferences — favorita e arquivada da pessoa da sessão (FR-MSG-005). Só
   * organiza a lista dela: não muda a conversa, o estado, a IA nem o que os colegas veem.
   */
  async setPreferences(actor: Actor, id: string, p: { favorite?: boolean; archived?: boolean }) {
    const conv = await this.get(actor.organizationId, id);
    const now = new Date();
    const data = {
      ...(p.favorite === undefined ? {} : { favoritedAt: p.favorite ? now : null }),
      ...(p.archived === undefined ? {} : { archivedAt: p.archived ? now : null }),
    };
    await this.db.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: id, userId: actor.userId } },
      create: { organizationId: actor.organizationId, conversationId: id, userId: actor.userId, ...data },
      update: data,
    });
    return (await this.summaries(actor, [conv])).get(id)!;
  }

  /**
   * DELETE /v1/conversations/{id}/messages/{messageId} — "apagar para mim" (FR-MSG-005): some só da tela da
   * pessoa. A mensagem fica no banco (histórico, opt-out, motor de decisão e auditoria leem); nada vai ao canal.
   */
  async hideMessage(actor: Actor, id: string, messageId: string) {
    await this.get(actor.organizationId, id);
    const msg = await this.db.message.findFirst({
      where: { id: messageId, organizationId: actor.organizationId, conversationId: id },
      select: { id: true, status: true },
    });
    if (!msg) throw notFound('Mensagem');
    if (!canHideMessage(msg.status))
      throw conflict(
        'MESSAGE_NOT_HIDEABLE',
        'Envio sem confirmação, rascunho ou na fila não pode ser apagado da tela.',
      );
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.messageHide.createMany({
        data: [{ organizationId: actor.organizationId, messageId, userId: actor.userId }],
        skipDuplicates: true,
      });
      if (!count) return;
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'message.hidden',
        targetType: 'message',
        targetId: messageId,
        payload: { conversation_id: id, scope: 'self' },
      });
    });
  }

  /** POST /v1/conversations/{id}/read — marca da pessoa da sessão; não muda a conversa nem o que a IA faz. */
  async markRead(actor: Actor, id: string) {
    await this.get(actor.organizationId, id);
    const now = new Date();
    await this.db.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: id, userId: actor.userId } },
      create: { organizationId: actor.organizationId, conversationId: id, userId: actor.userId, lastReadAt: now },
      update: { lastReadAt: now },
    });
  }

  /** GET /v1/conversations/{id}/insight — última análise gravada em ai.ai_runs; nunca chama a IA. */
  async insight(actor: Actor, id: string) {
    await this.get(actor.organizationId, id);
    // Reação/apagamento (SYSTEM) não é mensagem nova para avaliar: não deixa a análise "antiga".
    const where = {
      organizationId: actor.organizationId,
      conversationId: id,
      direction: 'INBOUND' as const,
      authorKind: { not: 'SYSTEM' as const },
    };
    const order = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
    const [lastInbound, analyzed] = await Promise.all([
      this.db.message.findFirst({ where, orderBy: order, select: { id: true } }),
      this.db.message.findFirst({
        where: { ...where, decidedAction: { not: null } },
        orderBy: order,
        select: { id: true, decidedAction: true, aiRunId: true },
      }),
    ]);
    const classify = analyzed?.aiRunId
      ? await this.db.aiRun.findFirst({
          where: { id: analyzed.aiRunId, organizationId: actor.organizationId, kind: 'CLASSIFY' },
          select: { status: true, output: true, createdAt: true, decision: true },
        })
      : null;
    // applyDecision grava `decision` só na última execução da avaliação: na classificação quando não houve
    // rascunho; senão no SUGGEST_REPLY seguinte (o primeiro com decisão depois dela é o da mesma avaliação).
    const suggest =
      classify && !classify.decision
        ? await this.db.aiRun.findFirst({
            where: {
              organizationId: actor.organizationId,
              conversationId: id,
              kind: 'SUGGEST_REPLY',
              decision: { not: null },
              createdAt: { gte: classify.createdAt },
            },
            orderBy: { createdAt: 'asc' },
            select: { status: true, output: true },
          })
        : null;
    return insightOf({ analyzed, classify, suggest, outdated: Boolean(analyzed && lastInbound?.id !== analyzed.id) });
  }

  async messages(actor: Actor, id: string, q: { cursor?: string; limit: number }) {
    const conv = await this.get(actor.organizationId, id);
    const rows = await this.db.message.findMany({
      // Apagadas pela pessoa ("apagar para mim") não voltam para ela.
      where: { organizationId: actor.organizationId, conversationId: id, hides: { none: { userId: actor.userId } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
    });
    const items = rows.slice(0, q.limit).map(messageView);
    const summary = (await this.summaries(actor, [conv])).get(id);
    return {
      conversation: conversationView(conv, { summary }),
      items,
      next_cursor: rows.length > q.limit ? (items.at(-1)?.id ?? null) : null,
    };
  }

  /** Abre (ou devolve a aberta) conversa do lead. `created=false` → 200. */
  async open(actor: Actor, leadId: string) {
    return this.db.$transaction(async (tx) => {
      // Sem único (lead, canal) aberto no schema: o lock do lead serializa aberturas concorrentes.
      await tx.$queryRaw`SELECT id FROM prospecting.leads WHERE id = ${leadId}::uuid AND organization_id = ${actor.organizationId}::uuid FOR UPDATE`;
      const lead = await tx.lead.findFirst({
        where: { id: leadId, organizationId: actor.organizationId },
        include: { company: true },
      });
      if (!lead) throw notFound('Lead');
      // ADR-04 (complemento 2): número que o cliente já usou para responder vence; o da Google só no
      // prazo e marcado GOOGLE_PLACES (a retenção o apaga se o cliente não responder).
      const known = await tx.conversation.findFirst({
        where: {
          organizationId: actor.organizationId,
          leadId,
          contactAddressSource: 'CHANNEL',
          contactAddress: { not: null },
        },
        orderBy: { createdAt: 'desc' },
        select: { contactAddress: true },
      });
      // OpenStreetMap (ODbL): número não vence nem é apagado pela retenção; rotulado OPENSTREETMAP.
      const osm = isOsmPlace(lead.company.placeId);
      const phoneExpiry = lead.company.detailsExpiresAt ?? lead.company.expiresAt;
      // Número digitado no CRM (phone_owned_at) é dado próprio: não vence e entra como CHANNEL (a retenção não apaga).
      const owned = lead.company.phoneOwnedAt !== null && lead.company.normalizedPhone !== null;
      const companyPhone =
        owned || osm || !phoneExpiry || phoneExpiry > new Date() ? lead.company.normalizedPhone : null;
      const address = {
        contactAddress: known?.contactAddress ?? companyPhone,
        contactAddressSource:
          known || owned
            ? ('CHANNEL' as const)
            : companyPhone
              ? osm
                ? ('OPENSTREETMAP' as const)
                : ('GOOGLE_PLACES' as const)
              : null,
      };
      const existing = await tx.conversation.findFirst({
        where: { organizationId: actor.organizationId, leadId, state: { not: 'CLOSED' } },
        orderBy: { createdAt: 'desc' },
      });
      const channel = this.channelFor(actor.organizationId);
      if (existing?.channel === 'SIMULATED' && channel === 'WHATSAPP') {
        // Conversa simulada de antes do WhatsApp conectar nunca alcançou ninguém: encerra e reabre no canal real
        // (nunca vira "simulada" em silêncio com o WhatsApp ativo).
        const now = new Date();
        await tx.handoff.updateMany({
          where: {
            organizationId: actor.organizationId,
            conversationId: existing.id,
            state: { in: ['PENDING', 'ACCEPTED'] },
          },
          data: { state: 'CANCELLED', closedAt: now },
        });
        await tx.conversation.update({ where: { id: existing.id }, data: { state: 'CLOSED', closedAt: now } });
        await this.audit.record(tx, {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          action: 'conversation.state_changed',
          targetType: 'conversation',
          targetId: existing.id,
          payload: { from: existing.state, to: 'CLOSED', cause: 'REOPENED_ON_WHATSAPP' },
        });
      } else if (existing) {
        // Número apagado pela retenção e de novo disponível (Google renovada ou já respondido): repõe.
        const refill = !existing.contactAddress && address.contactAddress;
        const conv = refill ? await tx.conversation.update({ where: { id: existing.id }, data: address }) : existing;
        return { created: false, conversation: conversationView(conv) };
      }
      if (
        lead.status === 'OPTED_OUT' ||
        (await isSuppressed(tx, actor.organizationId, { companyId: lead.companyId, leadId }))
      ) {
        throw new AppError(409, 'CONTACT_SUPPRESSED', 'Lead com opt-out/supressão: conversa não pode ser aberta.');
      }
      const conv = await tx.conversation.create({
        data: {
          organizationId: actor.organizationId,
          leadId,
          channel,
          ...address,
          isSimulated: channel === 'SIMULATED',
        },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'conversation.opened',
        targetType: 'conversation',
        targetId: conv.id,
        payload: { lead_id: leadId, channel },
      });
      return { created: true, conversation: conversationView(conv) };
    });
  }

  /** Canal de conversas novas da organização: WhatsApp só para a organização dona da sessão do gateway. */
  channelFor(organizationId: string): 'WHATSAPP' | 'SIMULATED' {
    return this.config.MESSAGING_PROVIDER === 'whatsapp_gateway' &&
      organizationId === this.config.GATEWAY_ORGANIZATION_ID
      ? 'WHATSAPP'
      : 'SIMULATED';
  }

  /** Envio humano (FR-MSG-004): política → porta de canal; nunca envio automático. */
  async sendHuman(actor: Actor, id: string, text: string) {
    return this.deliver(await this.get(actor.organizationId, id), text, actor.userId, 'HUMAN');
  }

  /**
   * Envio de campanha (FR-CAMP-003), chamado pelo worker sem sessão: abre ou reusa a conversa do lead e envia o
   * texto APROVADO por humano como envio AUTOMATIC (política mais estrita: permissão, lead a partir de
   * CONTACT_ALLOWED e conversa AI_ACTIVE; o gateway reconfirma o mesmo no verify). Autor = quem aprovou.
   */
  async sendCampaignMessage(p: { organizationId: string; leadId: string; approverUserId: string; text: string }) {
    const actor: Actor = { userId: p.approverUserId, organizationId: p.organizationId, role: 'sales', sessionId: '' };
    const opened = await this.open(actor, p.leadId);
    const conv = await this.get(p.organizationId, opened.conversation.id);
    // Conversa antiga em outro canal (ex.: SIMULATED de antes do WhatsApp real) nunca conta como envio real.
    if (conv.channel !== this.channelFor(p.organizationId))
      throw new AppError(409, 'CHANNEL_MISMATCH', `Conversa aberta no canal ${conv.channel}.`);
    return this.deliver(conv, p.text, p.approverUserId, 'AUTOMATIC');
  }

  private async deliver(conv: Conversation, text: string, userId: string, kind: 'HUMAN' | 'AUTOMATIC') {
    if (conv.state === 'CLOSED') throw new AppError(409, 'CONVERSATION_CLOSED', 'Conversa encerrada.');
    const decision = await this.policy.canContact({
      organizationId: conv.organizationId,
      leadId: conv.leadId,
      channel: conv.channel,
      contactAddress: conv.contactAddress,
      kind,
      conversationState: conv.state,
    });
    if (!decision.allowed) throw new AppError(422, decision.code, decision.detail);
    const channel = this.channels.get(conv.channel);
    if (!channel) throw new AppError(409, 'CHANNEL_UNAVAILABLE', `Canal ${conv.channel} sem adaptador.`);
    const message = await channel.send({
      organizationId: conv.organizationId,
      conversationId: conv.id,
      leadId: conv.leadId,
      channel: conv.channel,
      contactAddress: conv.contactAddress,
      text,
      authorKind: 'HUMAN',
      authorUserId: userId,
      kind,
    });
    await this.db
      .$transaction(async (tx) => {
        await this.leads.systemAdvance(
          tx,
          conv.organizationId,
          conv.leadId,
          'CONTACT_ALLOWED',
          'CONTACTED',
          'primeiro envio confirmado',
        );
        await this.audit.record(tx, {
          organizationId: conv.organizationId,
          actorUserId: userId,
          action: 'message.sent',
          targetType: 'message',
          targetId: message.id,
          payload: { conversation_id: conv.id, channel: conv.channel, kind, simulated: message.isSimulated },
        });
      })
      // Já enviada: erro aqui viraria 500 e o vendedor reenviaria. Registra e devolve o envio.
      .catch((err: Error) =>
        logger.event('error', 'message_sent_unrecorded', { messageId: message.id, error: err.name }),
      );
    return messageView(message);
  }

  /** Somente desenvolvimento/teste (FR-AI-005): mensagem fictícia do contato no canal SIMULATED. */
  async simulateInbound(actor: Actor, id: string, text: string, idempotencyKey: string, contactName?: string) {
    if (!this.config.isDevLike) throw notFound();
    const conv = await this.get(actor.organizationId, id);
    if (conv.state === 'CLOSED') throw new AppError(409, 'CONVERSATION_CLOSED', 'Conversa encerrada.');
    if (conv.channel !== 'SIMULATED')
      throw new AppError(409, 'CHANNEL_NOT_SIMULATED', 'Só conversas SIMULATED aceitam mensagem simulada.');
    const externalMessageId = `sim-in-${createHash('sha256').update(`${conv.id}:${idempotencyKey}`).digest('hex').slice(0, 32)}`;
    return this.db.$transaction(async (tx) => {
      const { count: inserted } = await tx.message.createMany({
        data: [
          {
            organizationId: conv.organizationId,
            conversationId: conv.id,
            channel: 'SIMULATED',
            direction: 'INBOUND',
            authorKind: 'CONTACT',
            body: text,
            externalMessageId,
            status: 'RECEIVED',
            isSimulated: true,
            sentAt: new Date(),
          },
        ],
        skipDuplicates: true,
      });
      const m = await tx.message.findUniqueOrThrow({
        where: {
          organizationId_channel_externalMessageId: {
            organizationId: conv.organizationId,
            channel: 'SIMULATED',
            externalMessageId,
          },
        },
      });
      // Nome fictício do contato simulado (dev); a conversa continua marcada como simulada. Resposta
      // (mesmo simulada) torna o número dado próprio (ADR-04, complemento 2).
      const name = sanitizeContactName(contactName);
      await tx.conversation.update({
        where: { id: conv.id },
        data: {
          lastInboundAt: m.createdAt,
          ...(name ? { contactName: name } : {}),
          ...(conv.contactAddress ? { contactAddressSource: 'CHANNEL' } : {}),
        },
      });
      if (name && name !== conv.contactName)
        await this.leads.flagContactNameForReview(tx, conv.organizationId, conv.leadId, conv.id, name);
      await this.leads.systemAdvance(
        tx,
        conv.organizationId,
        conv.leadId,
        'CONTACTED',
        'REPLIED',
        'mensagem recebida (simulada)',
      );
      // Opt-out determinístico (mesmo hook da ingestão WhatsApp); repetição idempotente não reavalia.
      const optOut = inserted
        ? await applyInboundOptOut({ leads: this.leads, audit: this.audit, notifications: this.notifications }, tx, {
            organizationId: conv.organizationId,
            leadId: conv.leadId,
            conversationId: conv.id,
            messageId: m.id,
            text,
          })
        : 'NONE';
      return messageView(optOut === 'OPT_OUT' ? { ...m, decidedAction: 'STOP' } : m);
    });
  }

  // --- handoff e automação (FR-MSG-003) ---

  /** Handoff atômico: conversa → HUMAN_PENDING + HumanHandoff PENDING + outbox + auditoria + notificação. */
  async createHandoff(tx: Tx, h: HandoffInput): Promise<Handoff> {
    return createHandoff({ audit: this.audit, outbox: this.outbox, notifications: this.notifications }, tx, h);
  }

  async requestHandoff(actor: Actor, id: string, summary?: string) {
    return this.db.$transaction(async (tx) =>
      handoffView(
        await this.createHandoff(tx, {
          organizationId: actor.organizationId,
          conversationId: id,
          reason: 'MANUAL',
          userId: actor.userId,
          summary,
        }),
      ),
    );
  }

  async acceptHandoff(actor: Actor, id: string) {
    return this.db.$transaction(async (tx) => {
      await this.get(actor.organizationId, id);
      const moved = await tx.conversation.updateMany({
        where: { id, organizationId: actor.organizationId, state: 'HUMAN_PENDING' },
        data: { state: 'HUMAN_ACTIVE', assigneeUserId: actor.userId },
      });
      const pending = await tx.handoff.findFirst({
        where: { organizationId: actor.organizationId, conversationId: id, state: 'PENDING' },
      });
      if (moved.count === 0 || !pending)
        throw new AppError(409, 'HANDOFF_NOT_PENDING', 'Não há handoff pendente nesta conversa.');
      const h = await tx.handoff.update({
        where: { id: pending.id },
        data: { state: 'ACCEPTED', assigneeUserId: actor.userId, acceptedAt: new Date() },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'handoff.accepted',
        targetType: 'handoff',
        targetId: h.id,
        payload: { conversation_id: id, from: 'HUMAN_PENDING', to: 'HUMAN_ACTIVE' },
      });
      return handoffView(h);
    });
  }

  /** Pausar, retomar ou devolver à IA (auditado). HUMAN_ACTIVE → AI_ACTIVE exige motivo e fecha o handoff. */
  async setAutomation(actor: Actor, id: string, to: 'AI_ACTIVE' | 'AUTOMATION_PAUSED', reason?: string) {
    return this.db.$transaction(async (tx) => {
      const conv = await this.get(actor.organizationId, id);
      const returning = conv.state === 'HUMAN_ACTIVE' && to === 'AI_ACTIVE';
      if (
        !canTransitionConversation(conv.state, to) ||
        (to === 'AI_ACTIVE' && !['AUTOMATION_PAUSED', 'HUMAN_ACTIVE'].includes(conv.state))
      ) {
        throw new AppError(409, 'CONVERSATION_TRANSITION_INVALID', `Transição ${conv.state} → ${to} não permitida.`);
      }
      if (returning && !reason) throw new AppError(422, 'VALIDATION_FAILED', 'Motivo obrigatório para devolver à IA.');
      const moved = await tx.conversation.updateMany({
        where: { id, organizationId: actor.organizationId, state: conv.state },
        data: { state: to },
      });
      if (moved.count === 0)
        throw new AppError(409, 'CONVERSATION_TRANSITION_INVALID', 'Estado da conversa mudou; tente de novo.');
      if (returning) {
        // Libera o único "handoff aberto por conversa" para um próximo handoff.
        await tx.handoff.updateMany({
          where: { organizationId: actor.organizationId, conversationId: id, state: { in: ['PENDING', 'ACCEPTED'] } },
          data: { state: 'RETURNED_TO_AI', closedAt: new Date() },
        });
      }
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'conversation.state_changed',
        targetType: 'conversation',
        targetId: id,
        payload: { from: conv.state, to, reason: reason ?? null },
      });
      return conversationView(await tx.conversation.findUniqueOrThrow({ where: { id } }));
    });
  }

  // --- sugestão + motor de decisão (FR-AI-002/003/005, FR-MSG-004) ---

  async suggest(actor: Actor, id: string) {
    const conv = await this.get(actor.organizationId, id);
    const lead = await this.db.lead.findFirstOrThrow({
      where: { id: conv.leadId, organizationId: actor.organizationId },
      include: { importedFromRun: { select: { segment: true } } },
    });
    const recent = await this.db.message.findMany({
      where: { organizationId: actor.organizationId, conversationId: id },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    // Rajada (várias mensagens seguidas do contato) avaliada junta, uma classificação; reação/apagamento
    // (SYSTEM) não é mensagem para avaliar. Ver inbound-scenarios.ts.
    const { block, older } = latestContactBlock(recent);
    if (!block.length) throw new AppError(409, 'NO_INBOUND_MESSAGE', 'Não há mensagem recebida para avaliar.');
    const inbound = block[0]!;
    const bodies = block.map((m) => m.body).reverse();
    const inboundText = bodies.join('\n').slice(-4000);
    // Opt-out determinístico antes da IA: com o engine fora o pedido ainda vira STOP + supressão (B6).
    const optOutDetection = detectOptOutInBlock(bodies);
    const optOut = optOutDetection.verdict;
    // Só o necessário: até 8 mensagens terminando na rajada atual (último turno "contact").
    const history: AiMessage[] = [
      ...older
        .slice(0, HISTORY_LIMIT - 1)
        .reverse()
        .map((m) => ({
          role: (m.direction === 'INBOUND'
            ? 'contact'
            : m.authorKind === 'AGENT'
              ? 'agent'
              : 'human') as AiMessage['role'],
          text: m.body.slice(0, 4000),
          sent_at: (m.sentAt ?? m.createdAt).toISOString(),
        })),
      { role: 'contact', text: inboundText, sent_at: (inbound.sentAt ?? inbound.createdAt).toISOString() },
    ];

    const suppressed =
      lead.status === 'OPTED_OUT' ||
      (await isSuppressed(this.db, actor.organizationId, {
        companyId: lead.companyId,
        leadId: lead.id,
        channel: conv.channel,
        contact: conv.contactAddress,
      }));
    const settings = await this.db.appSettings.findUnique({ where: { organizationId: actor.organizationId } });
    const threshold =
      settings?.aiConfidenceThreshold !== null && settings?.aiConfidenceThreshold !== undefined
        ? Number(settings.aiConfidenceThreshold)
        : this.config.AI_CONFIDENCE_THRESHOLD_DEFAULT;
    // Pós-venda (B3): recalculado a cada avaliação (vale também depois de devolver a conversa à IA).
    const client = (await clientFacts(this.db, actor.organizationId, lead.id)).client;
    const ambiguous =
      !client && conv.channel === 'WHATSAPP' && conv.contactAddress
        ? Boolean((await resolveLeadByPhone(this.db, actor.organizationId, conv.contactAddress))?.ambiguous)
        : false;
    const base = {
      suppressed,
      optOut,
      humanOnly: client ? ('POST_SALE' as const) : ambiguous ? ('AMBIGUOUS_CONTACT' as const) : null,
      conversationState: conv.state,
      asksIfAutomated: asksIfAutomated(inboundText) || asksWhoIsWriting(inboundText),
      confidenceThreshold: threshold,
      autoReplyEnabled: Boolean(settings?.autoReplyEnabled && conv.autoReplyEnabled),
      channelPolicy: await this.policy.canContact({
        organizationId: actor.organizationId,
        leadId: lead.id,
        channel: conv.channel,
        contactAddress: conv.contactAddress,
        kind: 'AUTOMATIC',
        conversationState: conv.state,
      }),
    };

    // Regra 1 por supressão não precisa da IA. Fora de AI_ACTIVE (regra 2) só classifica, para que um
    // pedido de opt-out nunca passe despercebido (regra 1 vence a 2); rascunho nunca é pedido. CLOSED: nada.
    let decision = decide({ ...base, classification: null, suggestion: null, aiFailed: false });
    let classification: AIClassification | null = null;
    let suggestion: SuggestedReply | null = null;
    let classifyRunId: string | null = null;
    let lastRunId: string | null = null;
    let aiAvailable: boolean | undefined;

    if (decision.rule > 2 || (decision.rule === 2 && conv.state !== 'CLOSED')) {
      const context = {
        lead_status: lead.status,
        ...(lead.importedFromRun?.segment ? { niche: lead.importedFromRun.segment.slice(0, 80) } : {}),
        known_objections: await this.knownObjections(actor.organizationId, id),
        // Pós-venda: o engine classifica o assunto (customer_topic) e nunca sugere venda.
        ...(client ? { customer: true } : {}),
      };
      // Versão ATIVA do contexto da org da sessão (FR-AI-006); nunca de texto. Ausente = sem cadastro.
      const agentConfig = await activeEngineConfig(this.db, actor.organizationId);
      const classifyInput = {
        organization_id: actor.organizationId,
        conversation_id: id,
        message: history.at(-1)!,
        history: history.slice(0, -1),
        context,
        ...(agentConfig ? { agent_config: agentConfig } : {}),
      };
      const c = await this.runAi('CLASSIFY', actor.organizationId, id, classifyInput, () =>
        this.ai.classify(classifyInput),
      );
      classification = c.output;
      classifyRunId = lastRunId = c.runId;
      decision = decide({ ...base, classification, suggestion: null, aiFailed: !classification });

      // classify → motor → suggest-reply só se ainda cabe rascunho (regras 4–7).
      if (classification && decision.rule >= 4) {
        // Catálogo ausente/inválido = vazio: nenhum preço ou serviço autorizado (falha fechada, S4).
        const terms = parseCommercialCatalog(settings?.serviceCatalog);
        if (!terms.valid) logger.event('warn', 'commercial_catalog_invalid', { organizationId: actor.organizationId });
        const suggestInput = {
          organization_id: actor.organizationId,
          conversation_id: id,
          classification,
          history,
          playbook_version: PLAYBOOK_VERSION,
          context,
          catalog: aiCatalogOf(terms.catalog),
          commercial_terms: aiCommercialTermsOf(terms.catalog), // ausente quando nada é autorizado
          ...(agentConfig ? { agent_config: agentConfig } : {}),
        };
        const s = await this.runAi('SUGGEST_REPLY', actor.organizationId, id, suggestInput, () =>
          this.ai.suggestReply(suggestInput),
        );
        suggestion = s.output;
        lastRunId = s.runId;
        // Defesa em profundidade: o backend reconfere o rascunho contra o catálogo da org (não confia nas flags).
        const commercial = suggestion ? checkCommercialDraft(suggestion.text, terms.catalog) : null;
        decision = decide({ ...base, classification, suggestion, aiFailed: !suggestion, commercial });
      }
      aiAvailable = Boolean(classification) && (decision.rule < 4 || Boolean(suggestion));
    }

    const handoff = await this.applyDecision(actor, conv, lead.id, decision, {
      classifyRunId,
      lastRunId,
      inboundId: inbound.id,
      // STOP pelo detector (regra 1 antes do sinal da IA): o pedido veio do contato.
      suppressionSource: optOut === 'OPT_OUT' ? 'CONTACT_REQUEST' : undefined,
      // "Como conseguiu meu número?": possível opt-out vai para humano com a resposta honesta já sugerida.
      ...(optOutDetection.matched_rule?.startsWith('possible.who_gave_number')
        ? {
            summary: `Contato perguntou como conseguimos o número (possível opt-out). Resposta honesta sugerida: "${honestNumberOriginReply(Boolean(lead.importedFromRunId))}" Se ele pedir para parar, registre o opt-out.`,
          }
        : {}),
    });
    if (handoff === 'STATE_CHANGED')
      decision = { action: 'WAIT', rule: 2, reason: 'conversa mudou de estado durante a avaliação' };

    return {
      ...(classification ? { classification } : {}),
      ...(suggestion ? { suggestion } : {}),
      decision: decision.action,
      decision_rule: decision.rule,
      decision_reason: decision.reason,
      draft_available: Boolean(decision.draft && suggestion),
      ...(aiAvailable !== undefined ? { ai_available: aiAvailable } : {}),
      ...(handoff && handoff !== 'STATE_CHANGED' ? { handoff: handoffView(handoff) } : {}),
    };
  }

  /** Efeitos da decisão numa transação. Nunca envia: RESPOND só é devolvido (envio automático PENDENTE). */
  private async applyDecision(
    actor: Actor,
    conv: Conversation,
    leadId: string,
    d: Decision,
    runs: {
      classifyRunId: string | null;
      lastRunId: string | null;
      inboundId: string;
      suppressionSource?: SuppressionSource;
      /** Resumo do handoff no lugar do automático (ex.: resposta honesta sugerida). */
      summary?: string;
    },
  ): Promise<Handoff | 'STATE_CHANGED' | null> {
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.message.update({
          where: { id: runs.inboundId },
          data: { decidedAction: d.action, aiRunId: runs.classifyRunId },
        });
        if (runs.lastRunId) await tx.aiRun.update({ where: { id: runs.lastRunId }, data: { decision: d.action } });
        if (d.signal === 'POST_SALE')
          await tx.conversation.update({ where: { id: conv.id }, data: { purpose: 'POST_SALE' } });
        if (d.optOut) {
          const lead = await tx.lead.findUniqueOrThrow({ where: { id: leadId } });
          if (lead.status !== 'OPTED_OUT') {
            await this.leads.transition(
              {
                organizationId: actor.organizationId,
                leadId,
                to: 'OPTED_OUT',
                actor: { kind: 'SYSTEM', userId: null },
                reason: 'opt-out detectado na mensagem',
                suppressionSource: runs.suppressionSource,
              },
              tx,
            );
          }
        }
        if (d.action !== 'HANDOFF' || !d.handoffReason) return null;
        const h = await this.createHandoff(tx, {
          organizationId: actor.organizationId,
          conversationId: conv.id,
          reason: d.handoffReason,
          userId: null,
          classificationRunId: runs.classifyRunId,
          ...(runs.summary ? { summary: runs.summary } : {}),
          ...(d.signal ? { signal: { signal: d.signal } } : {}),
        });
        if (d.handoffReason === 'AI_UNAVAILABLE') {
          await this.notifications.notify(tx, {
            organizationId: actor.organizationId,
            type: 'AI_UNAVAILABLE',
            resourceType: 'conversation',
            resourceId: conv.id,
            payload: { handoff_id: h.id },
            roles: ['owner', 'admin'],
          });
        }
        return h;
      });
    } catch (err) {
      if (err instanceof AppError && err.code === 'CONVERSATION_STATE_INVALID') return 'STATE_CHANGED';
      throw err;
    }
  }

  /** Chama a IA e grava ai.ai_runs (sucesso, saída inválida ou falha). Falha nunca propaga: vira null. */
  private async runAi<T extends { model?: string; latency_ms?: number; run_id?: string; prompt_meta?: PromptRunMeta }>(
    kind: 'CLASSIFY' | 'SUGGEST_REPLY',
    organizationId: string,
    conversationId: string,
    input: object,
    call: () => Promise<T>,
  ): Promise<{ output: T | null; runId: string }> {
    const started = Date.now();
    let output: T | null = null;
    let status: 'SUCCEEDED' | 'INVALID_OUTPUT' | 'FAILED' = 'SUCCEEDED';
    let error: string | null = null;
    try {
      output = await call();
    } catch (err) {
      status = err instanceof AiEngineError && err.kind === 'invalid_output' ? 'INVALID_OUTPUT' : 'FAILED';
      error = err instanceof AiEngineError ? `${err.kind}: ${err.message}` : 'erro inesperado';
    }
    // A config da org já está versionada em ai.agent_configs: no input só a versão (sem duplicar texto).
    const { agent_config: config, ...rest } = input as { agent_config?: { config_version: number } };
    const meta = output?.prompt_meta;
    const run = await this.db.aiRun.create({
      data: {
        organizationId,
        kind,
        conversationId,
        model: output?.model ?? meta?.model ?? 'unknown',
        schemaVersion: output ? '1' : null,
        playbookVersion: kind === 'SUGGEST_REPLY' ? Number(PLAYBOOK_VERSION) : null,
        input: { ...rest, ...(config ? { agent_config_version: config.config_version } : {}) } as Prisma.InputJsonValue,
        // Carimbo por execução (FR-AI-006): template, políticas, config, modelo e conhecimento; sem texto.
        promptTemplateVersion: meta?.prompt_template_version ?? null,
        orgConfigVersion: config?.config_version ?? null,
        promptMeta: (meta ?? undefined) as Prisma.InputJsonValue | undefined,
        output: (output ?? undefined) as Prisma.InputJsonValue | undefined,
        status,
        error,
        latencyMs: output?.latency_ms ?? Date.now() - started,
        requestId: currentRequestId() ?? null,
      },
    });
    return { output, runId: run.id };
  }

  private async knownObjections(organizationId: string, conversationId: string) {
    const runs = await this.db.aiRun.findMany({
      where: { organizationId, conversationId, kind: 'CLASSIFY', status: 'SUCCEEDED' },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { output: true },
    });
    const types = runs.flatMap((r) =>
      ((r.output as { objections?: { type: string }[] } | null)?.objections ?? []).map((o) => o.type),
    );
    return [...new Set(types)].slice(0, 10);
  }
}
