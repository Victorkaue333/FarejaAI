import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { mockKnowledgeDocuments } from '@/features/agente/mocks/agente';
import { mockSession } from '@/features/auth/mocks/session';
import { mockConversations, mockMessages } from '@/features/conversas/mocks/conversas';
import { mockLeads, mockOpportunities } from '@/features/crm/mocks/leads';
import { mockSummary } from '@/features/dashboard/mocks/dashboard';
import { mockNotifications } from '@/features/notifications/mocks/notifications';
import { mockProjects, mockTemplates } from '@/features/studio/mocks/studio';
import { formatDateTime, formatRelative, formatTime } from '@/lib/format';
import { UNIDENTIFIED_LEAD_NAME } from '@/lib/labels';
import {
  pageOf,
  parseWire,
  toAnalyticsSummary,
  toConversation,
  toKnowledgeDocument,
  toLead,
  toMessages,
  toNotification,
  toOpportunity,
  toSession,
  toStudioProject,
  toStudioTemplate,
  wire,
} from './adapters';
import { isApiError } from './errors';

/**
 * Respostas REAIS do backend (capturadas do stack local, dados fictícios) passam pelos mesmos
 * adaptadores do modo api. Se o backend mudar o formato, o teste quebra — não a tela.
 * Para recapturar: logar em /v1/auth/login e salvar cada GET em __fixtures__/live/.
 */
const live = (file: string): unknown =>
  JSON.parse(readFileSync(join(__dirname, '__fixtures__/live', file), 'utf8'));

const page = <S extends z.ZodType>(file: string, item: S) =>
  parseWire(pageOf(item), live(file), file).items;

/** Mock e dado real adaptado têm exatamente os mesmos campos (mesmo tipo de tela). */
const keys = (o: object) => Object.keys(o).sort();
const expectSameShape = (adapted: object, mock: object) =>
  expect(keys(adapted)).toEqual(keys(mock));

const leads = page('leads.json', wire.lead).map(toLead);
const byId = new Map(leads.map((l) => [l.id, l]));

describe('adaptadores × respostas reais do backend', () => {
  it('sessão: display_name vira user.name', () => {
    const session = toSession(parseWire(wire.session, live('session.json'), 'sessão'));
    expect(session.user.name).toBe('Owner Dev (fictício)');
    expect(session.role).toBe('owner');
    expectSameShape(session, mockSession);
    expectSameShape(session.user, mockSession.user);
  });

  it('sessão sem organização (AllowNoOrg) não derruba o cabeçalho', () => {
    const raw = { ...(live('session.json') as object), organization: null };
    expect(toSession(parseWire(wire.session, raw, 'sessão')).organization.id).toBe('');
  });

  it('leads: nome, telefone e site vêm de company', () => {
    expect(leads).toHaveLength(3);
    const won = byId.get('21a2bb48-09e0-4329-81ba-09180bd67054')!;
    expect(won.company_name).toBe('Barbearia Exemplo 3 (fictícia)');
    expect(won.status).toBe('WON');
    expect(won.score_breakdown).toEqual([]);
    expect(byId.get('f7404060-02b5-4461-b286-8aabdaefeef4')!.website_uri).toBe(
      'https://exemplo-074e9622-1.example',
    );
    leads.forEach((l) => expectSameShape(l, mockLeads[0]!));
  });

  it('identidade (ADR-04): Google no prazo vence o contato da conversa', () => {
    const won = byId.get('21a2bb48-09e0-4329-81ba-09180bd67054')!;
    expect(won).toMatchObject({ identity_source: 'google_places', contact_simulated: true });
  });

  it('Google vencida: nome do contato da conversa ou "sem identificação", sem quebrar a lista', () => {
    const [fromConversation, unidentified] = page('leads-expired.synthetic.json', wire.lead).map(
      toLead,
    );
    expect(fromConversation).toMatchObject({
      company_name: 'Maria (contato fictício)',
      identity_source: 'conversation',
      contact_simulated: true,
      city: 'Não informada',
    });
    expect(unidentified).toMatchObject({
      company_name: UNIDENTIFIED_LEAD_NAME,
      identity_source: 'unidentified',
      contact_simulated: false,
    });
    expectSameShape(unidentified!, mockLeads[0]!);
  });

  it('backend sem os campos novos: nome da company, ou "sem identificação" se ela vier nula', () => {
    const raw = live('lead-detail.json') as Record<string, unknown> & { company: object };
    const legacy = {
      ...raw,
      display_name: undefined,
      identity_source: undefined,
      contact: undefined,
    };
    expect(toLead(parseWire(wire.lead, legacy, 'lead')).identity_source).toBe('google_places');
    const expired = { ...legacy, company: { ...raw.company, display_name: null } };
    expect(toLead(parseWire(wire.lead, expired, 'lead'))).toMatchObject({
      company_name: UNIDENTIFIED_LEAD_NAME,
      identity_source: 'unidentified',
    });
  });

  it('detalhe do lead traz score_breakdown', () => {
    const lead = toLead(parseWire(wire.lead, live('lead-detail.json'), 'lead'));
    expect(lead.score_breakdown).toHaveLength(7);
  });

  it('oportunidades: expected_value vira value_amount e o lead é juntado por lead_id', () => {
    const [opp] = page('opportunities.json', wire.opportunity);
    const adapted = toOpportunity(opp!, byId.get(opp!.lead_id)!);
    expect(adapted.value_amount).toBe(3500);
    expect(adapted.lead.status).toBe('WON');
    expectSameShape(adapted, mockOpportunities[0]!);
  });

  it('conversas: nome e status vêm do lead; data da última mensagem é finita', () => {
    const [conv] = page('conversations.json', wire.conversation);
    const adapted = toConversation(conv!, byId.get(conv!.lead_id)!);
    expect(adapted.company_name).toBe('Barbearia Exemplo 3 (fictícia)');
    expect(adapted.identity_source).toBe('google_places');
    expect(adapted.contact_name).toBeNull();
    expect(adapted.state).toBe('CLOSED');
    expect(adapted.last_message_at).toBe('2026-11-18T06:28:41.514Z');
    expect(Number.isFinite(new Date(adapted.last_message_at).getTime())).toBe(true);
    expectSameShape(adapted, mockConversations[0]!);
  });

  it('mensagens: body vira text e a ordem fica cronológica', () => {
    const messages = toMessages(page('conversation-messages.json', wire.message));
    expect(messages.map((m) => m.author)).toEqual(['HUMAN', 'CONTACT', 'CONTACT']);
    expect(messages[0]!.text).toMatch(/Criamos sites/);
    expect(messages.every((m) => m.simulated)).toBe(true);
    expectSameShape(messages[0]!, Object.values(mockMessages).flat()[0]!);
  });

  it('notificações: type/read_at/payload viram kind/read/title/body/href', () => {
    const [n] = page('notifications.json', wire.notification).map(toNotification);
    expect(n).toMatchObject({
      kind: 'HANDOFF',
      read: false,
      body: 'Contato pediu humano',
      href: '/conversas?c=e3bcdaf1-42df-453c-b418-bcc4d1707694',
    });
    expectSameShape(n!, mockNotifications[0]!);
  });

  it('resumo de métricas: contagens agregadas viram KPIs e funil', () => {
    const summary = toAnalyticsSummary(
      parseWire(wire.analytics, live('analytics-summary.json'), 'resumo'),
    );
    const kpi = Object.fromEntries(summary.kpis.map((k) => [k.key, k.value]));
    expect(kpi).toEqual({ leads_found: 3, in_conversation: 0, hot: 0, won: 1, revenue: 3500 });
    expect(summary.funnel.map((f) => f.count)).toEqual([3, 1, 1, 1]);
    expect(summary.weekly).toEqual([]);
    expectSameShape(summary, mockSummary);
    expectSameShape(summary.kpis[0]!, mockSummary.kpis[0]!);
  });

  it('Studio: templates e projetos', () => {
    const templates = page('studio-templates.json', wire.template).map(toStudioTemplate);
    expect(templates).toHaveLength(3);
    expect(templates.every((t) => t.license === 'OWN' && t.niche === null)).toBe(true);
    expectSameShape(templates[0]!, mockTemplates[0]!);
    const [project] = page('studio-projects.json', wire.project).map(toStudioProject);
    expect(project!.status).toBe('DRAFT');
    expectSameShape(project!, mockProjects[0]!);
  });

  it('base de conhecimento: lista real vazia e item no formato de docView', () => {
    expect(page('knowledge-documents.json', wire.knowledgeDocument)).toEqual([]);
    // A base viva estava vazia: item escrito à mão a partir de docView (backend/knowledge).
    const [doc] = page('knowledge-documents.synthetic.json', wire.knowledgeDocument).map(
      toKnowledgeDocument,
    );
    expect(doc).toMatchObject({ kind: 'FAQ', index_status: 'INDEXED' });
    expect(doc!.updated_at).toBe('2026-11-18T06:30:00.000Z');
    expectSameShape(doc!, mockKnowledgeDocuments[0]!);
  });

  it('formato inesperado vira ApiError RESPONSE_SHAPE_MISMATCH, não crash', () => {
    const broken = { items: [{ id: 'x', status: 'WON' }], next_cursor: null };
    let error: unknown;
    try {
      parseWire(pageOf(wire.lead), broken, 'A lista de leads');
    } catch (e) {
      error = e;
    }
    expect(isApiError(error) && error.code).toBe('RESPONSE_SHAPE_MISMATCH');
  });
});

describe('datas ausentes ou inválidas não derrubam a tela', () => {
  it.each([undefined, null, '', 'não-é-data'])('%s → "—"', (value) => {
    expect(formatRelative(value)).toBe('—');
    expect(formatDateTime(value)).toBe('—');
    expect(formatTime(value)).toBe('—');
  });
});

describe('identidade v2 (ADR-04, complemento 2): nome confirmado e "nome a confirmar"', () => {
  it('lead com nome confirmado não quebra a lista e expõe candidatos e origem do número', () => {
    const raw = live('lead-detail.json') as Record<string, unknown>;
    const lead = toLead(
      parseWire(
        wire.lead,
        {
          ...raw,
          display_name: 'Padaria do Zé',
          identity_source: 'confirmed',
          confirmed_name: 'Padaria do Zé',
          name_review_required: false,
          name_candidates: { whatsapp: 'Deus é bom', google: null },
          contact: { is_simulated: false, address_source: 'GOOGLE_PLACES' },
        },
        'lead',
      ),
    );
    expect(lead).toMatchObject({
      company_name: 'Padaria do Zé',
      identity_source: 'confirmed',
      confirmed_name: 'Padaria do Zé',
      name_review_required: false,
      name_candidates: { whatsapp: 'Deus é bom', google: null },
      contact_address_source: 'GOOGLE_PLACES',
    });
  });

  it('mensagem OUTCOME_UNKNOWN mantém status e autor; notificação SEND_REVIEW leva à conversa', () => {
    const [m] = toMessages([
      parseWire(
        wire.message,
        {
          id: 'm-1',
          conversation_id: 'c-1',
          direction: 'OUTBOUND',
          author_kind: 'HUMAN',
          author_user_id: 'u-1',
          body: 'Olá',
          status: 'OUTCOME_UNKNOWN',
          is_simulated: false,
          created_at: '2026-11-18T12:00:00Z',
        },
        'mensagem',
      ),
    ]);
    expect(m).toMatchObject({ status: 'OUTCOME_UNKNOWN', author_user_id: 'u-1' });
    const n = toNotification(
      parseWire(
        wire.notification,
        {
          id: 'n-2',
          type: 'SEND_REVIEW',
          resource_type: 'message',
          resource_id: 'm-1',
          payload: {
            kind: 'whatsapp_send_outcome_unknown',
            conversation_id: 'c-1',
            message_id: 'm-1',
          },
          read_at: null,
          created_at: '2026-11-18T12:00:00Z',
        },
        'notificação',
      ),
    );
    expect(n).toMatchObject({
      kind: 'SEND_REVIEW',
      title: 'Envio WhatsApp para revisar',
      href: '/conversas?c=c-1',
    });
    expect(n.body).toMatch(/Confira no WhatsApp/);
  });

  it('notificação NAME_REVIEW: título, motivos em pt-BR e link para o drawer do lead no CRM', () => {
    const n = toNotification(
      parseWire(
        wire.notification,
        {
          id: 'n-1',
          type: 'NAME_REVIEW',
          resource_type: 'lead',
          resource_id: 'lead-1',
          payload: { kind: 'name_review', lead_id: 'lead-1', reasons: ['GENERIC_PHRASE', 'X'] },
          read_at: null,
          created_at: '2026-11-18T12:00:00Z',
        },
        'notificação',
      ),
    );
    expect(n).toMatchObject({
      kind: 'NAME_REVIEW',
      title: 'Confirme o nome do lead',
      body: 'Nome do contato no canal: frase genérica, não um nome; X.',
      href: '/crm?lead=lead-1',
    });
  });

  it('notificação UNKNOWN_CONTACT: quem mandou, começo da mensagem e opt-out já aplicado, sem link', () => {
    const n = toNotification(
      parseWire(
        wire.notification,
        {
          id: 'n-2',
          type: 'UNKNOWN_CONTACT',
          resource_type: 'whatsapp_contact',
          resource_id: null,
          payload: {
            phone: '+557988887777',
            contact_name: 'Maria',
            preview: 'SAIR',
            opt_out: true,
          },
          read_at: null,
          created_at: '2026-11-21T12:00:00Z',
        },
        'notificação',
      ),
    );
    expect(n).toMatchObject({
      kind: 'UNKNOWN_CONTACT',
      title: 'Mensagem de número desconhecido',
      body: 'Maria · +557988887777 — "SAIR". Pediu para não receber mensagens: o número já foi bloqueado.',
      href: null,
    });
  });
});
