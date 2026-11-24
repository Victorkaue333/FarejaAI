import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Module,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';

import { Idempotent } from '../../common/idempotency';
import { CursorQuery, UuidParam, zp } from '../../common/http';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';
import { LeadsModule } from '../leads/leads.module';
import { SimulatedChannel } from './channel/messaging-channel';
import { ConversationsService } from './conversations.service';
import { PairingBody, WhatsAppConnectionService } from './whatsapp/whatsapp-connection';
import { WhatsAppGatewayChannel } from './whatsapp/whatsapp-gateway.channel';
import { WhatsAppModule } from './whatsapp/whatsapp.module';

const STATES = ['AI_ACTIVE', 'AUTOMATION_PAUSED', 'HUMAN_PENDING', 'HUMAN_ACTIVE', 'CLOSED'] as const;
const ListQuery = CursorQuery.extend({ state: z.enum(STATES).optional() });
const OpenBody = z.object({ lead_id: z.uuid() });
const TextBody = z.object({ text: z.string().trim().min(1).max(2000) });
/** Só dev/teste: `contact_name` opcional simula o nome do contato no canal (sanitizado no serviço). */
const SimulatedInboundBody = TextBody.extend({ contact_name: z.string().max(256).optional() });
const HandoffBody = z.object({ summary: z.string().trim().max(1000).optional() });
/** Organização da lista da pessoa (FR-MSG-005); ao menos um campo. */
const PreferencesBody = z
  .strictObject({ favorite: z.boolean().optional(), archived: z.boolean().optional() })
  .refine((b) => b.favorite !== undefined || b.archived !== undefined, { message: 'Informe favorite ou archived.' });
const AutomationBody = z.object({
  to: z.enum(['AI_ACTIVE', 'AUTOMATION_PAUSED']),
  reason: z.string().trim().max(500).optional(),
});

@Controller('conversations')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query(zp(ListQuery)) q: z.infer<typeof ListQuery>) {
    return this.conversations.list(actor, q);
  }

  @Post()
  @Idempotent()
  async open(
    @CurrentActor() actor: Actor,
    @Body(zp(OpenBody)) b: z.infer<typeof OpenBody>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.conversations.open(actor, b.lead_id);
    res.status(r.created ? 201 : 200);
    return r.conversation;
  }

  @Get(':conversationId/messages')
  messages(
    @CurrentActor() actor: Actor,
    @Param('conversationId', UuidParam) id: string,
    @Query(zp(CursorQuery)) q: z.infer<typeof CursorQuery>,
  ) {
    return this.conversations.messages(actor, id, q);
  }

  @Post(':conversationId/messages')
  @HttpCode(202)
  @Idempotent()
  send(
    @CurrentActor() actor: Actor,
    @Param('conversationId', UuidParam) id: string,
    @Body(zp(TextBody)) b: z.infer<typeof TextBody>,
  ) {
    return this.conversations.sendHuman(actor, id, b.text);
  }

  @Post(':conversationId/simulated-inbound')
  @Idempotent()
  simulateInbound(
    @CurrentActor() actor: Actor,
    @Param('conversationId', UuidParam) id: string,
    @Body(zp(SimulatedInboundBody)) b: z.infer<typeof SimulatedInboundBody>,
    @Headers('idempotency-key') key: string,
  ) {
    return this.conversations.simulateInbound(actor, id, b.text, key, b.contact_name);
  }

  /** Última análise gravada (FR-AI-002); `{}` quando ainda não houve análise. */
  @Get(':conversationId/insight')
  insight(@CurrentActor() actor: Actor, @Param('conversationId', UuidParam) id: string) {
    return this.conversations.insight(actor, id);
  }

  /** Marca de leitura da pessoa da sessão (zera as não lidas dela); viewer também lê. */
  @MinRole('viewer')
  @Post(':conversationId/read')
  @HttpCode(204)
  async read(@CurrentActor() actor: Actor, @Param('conversationId', UuidParam) id: string) {
    await this.conversations.markRead(actor, id);
  }

  /** Favorita/arquivada da pessoa da sessão; viewer também organiza a própria lista. */
  @MinRole('viewer')
  @Patch(':conversationId/preferences')
  preferences(
    @CurrentActor() actor: Actor,
    @Param('conversationId', UuidParam) id: string,
    @Body(zp(PreferencesBody)) b: z.infer<typeof PreferencesBody>,
  ) {
    return this.conversations.setPreferences(actor, id, b);
  }

  /** "Apagar para mim": esconde só da pessoa da sessão; a mensagem fica no banco e nada vai ao canal. */
  @MinRole('viewer')
  @Delete(':conversationId/messages/:messageId')
  @HttpCode(204)
  async hide(
    @CurrentActor() actor: Actor,
    @Param('conversationId', UuidParam) id: string,
    @Param('messageId', UuidParam) messageId: string,
  ) {
    await this.conversations.hideMessage(actor, id, messageId);
  }

  @Post(':conversationId/suggestions')
  @HttpCode(200)
  suggest(@CurrentActor() actor: Actor, @Param('conversationId', UuidParam) id: string) {
    return this.conversations.suggest(actor, id);
  }

  @Post(':conversationId/handoff')
  @Idempotent()
  handoff(
    @CurrentActor() actor: Actor,
    @Param('conversationId', UuidParam) id: string,
    @Body(zp(HandoffBody)) b: z.infer<typeof HandoffBody>,
  ) {
    return this.conversations.requestHandoff(actor, id, b.summary);
  }

  @Post(':conversationId/handoff/accept')
  @HttpCode(200)
  accept(@CurrentActor() actor: Actor, @Param('conversationId', UuidParam) id: string) {
    return this.conversations.acceptHandoff(actor, id);
  }

  @Post(':conversationId/automation')
  @HttpCode(200)
  automation(
    @CurrentActor() actor: Actor,
    @Param('conversationId', UuidParam) id: string,
    @Body(zp(AutomationBody)) b: z.infer<typeof AutomationBody>,
  ) {
    return this.conversations.setAutomation(actor, id, b.to, b.reason);
  }
}

/**
 * Estado real do canal (FR-INT-001) e conexão da sessão WhatsApp (FR-INT-003). `status` nunca traz QR/código;
 * habilitar o envio real continua sendo configuração no servidor (MESSAGING_PROVIDER, MESSAGING_MODE).
 */
@Controller('messaging')
export class MessagingController {
  constructor(
    private readonly whatsapp: WhatsAppGatewayChannel,
    private readonly connection: WhatsAppConnectionService,
  ) {}

  @Get('status')
  status(@CurrentActor() actor: Actor) {
    return this.whatsapp.status(actor.organizationId);
  }

  /** QR/código atuais: credencial temporária, só owner/admin, nunca cacheada nem guardada pela idempotência. */
  @MinRole('admin')
  @Get('whatsapp/pairing')
  @Header('Cache-Control', 'no-store')
  pairing(@CurrentActor() actor: Actor) {
    return this.connection.pairing(actor);
  }

  @MinRole('admin')
  @Post('whatsapp/pairing')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @Idempotent()
  startPairing(@CurrentActor() actor: Actor, @Body(zp(PairingBody)) b: PairingBody) {
    return this.connection.startPairing(actor, b);
  }

  @MinRole('admin')
  @Post('whatsapp/logout')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Idempotent()
  logout(@CurrentActor() actor: Actor) {
    return this.connection.logout(actor);
  }
}

@Module({
  imports: [LeadsModule, WhatsAppModule],
  controllers: [ConversationsController, MessagingController],
  providers: [ConversationsService, SimulatedChannel],
  exports: [ConversationsService],
})
export class ConversationsModule {}
