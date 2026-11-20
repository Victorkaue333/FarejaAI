import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { APP_CONFIG, type AppConfig } from '../src/config/env';
import { CampaignsService } from '../src/modules/campaigns/campaigns.service';
import { sha256Hex, signSendAuthorization } from '../src/modules/conversations/whatsapp/gateway-contract';
import { bootApp, fakeServer, type FakeRequest, flushRedis, healthyAi, key, login, seedLead, seedOrg } from './helpers';

// T-CAMP-001..003: campanha diária com IA e gateway FALSOS. Nenhum envio real, nenhuma conexão real.

const GW_TOKEN = 'gateway-internal-token-for-tests-00000000';
const SIGNING = 'gateway-signing-secret-for-tests-0000000';
const CALLBACK = 'backend-callback-token-for-tests-0000000';
const SESSION = 'cmp-teste-01';
const CATALOG = [{ service_id: 'site', name: 'Site institucional', aliases: ['site', 'sites'], price_text: null }];

let app: INestApplication;
let db: PrismaClient;
let server: any;
let backendUrl: string;
let campaigns: CampaignsService;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let gw: Awaited<ReturnType<typeof fakeServer>>;
let gwState = 'open';
let gwRefuse: string | null = null;
const gwSends: FakeRequest[] = [];

/** 2026-11-16 (segunda) às HH:MM em São Paulo. */
const at = (hhmm: string, day = '2026-11-16') => new Date(`${day}T${hhmm}:00-03:00`);

/** IA local falsa: um texto por lead, montado do pedido (nome do remetente, empresa, nicho). Sem frase de saída. */
const aiUp = (r: FakeRequest) => {
  if (r.path === '/v1/outreach-draft') {
    const b = r.body;
    return {
      status: 200,
      body: {
        schema_version: '1',
        run_id: randomUUID(),
        model: 'fake-model',
        text: `Olá, aqui é ${b.sender.name}, da ${b.sender.company}. Pesquisando ${b.lead.niche} no Google vi que a ${b.lead.company_name} ainda não tem site. Faz sentido conversarmos?`,
        guardrail_flags: [],
        requires_human_review: true, // o engine real sempre pede revisão
      },
    };
  }
  return healthyAi(r);
};
const aiDown = () => ({ status: 503, body: { code: 'AI_UNAVAILABLE' } });

/** Gateway falso que segue o contrato: status, assinatura e callback de verificação antes de "enviar". */
const fakeGateway = async (r: FakeRequest) => {
  if (r.headers.authorization !== `Bearer ${GW_TOKEN}`) return { status: 401, body: { code: 'UNAUTHENTICATED' } };
  if (r.path.endsWith('/status'))
    return { status: 200, body: { mode: 'baileys', state: gwState, qr: null, pairing_code: null } };
  gwSends.push(r);
  if (gwRefuse) return { status: 403, body: { code: gwRefuse } };
  const a = r.body.authorization;
  const fields = {
    organization_id: r.body.organization_id,
    session_id: SESSION,
    conversation_id: r.body.conversation_id,
    recipient: r.body.recipient,
    text_sha256: sha256Hex(r.body.text),
    authorization_id: a.authorization_id,
    expires_at: a.expires_at,
  };
  if (signSendAuthorization(SIGNING, fields) !== a.signature)
    return { status: 401, body: { code: 'AUTH_INVALID_SIGNATURE' } };
  const { authorization_id: _, ...body } = fields;
  const v = (await fetch(`${backendUrl}/internal/v1/messaging/authorizations/${a.authorization_id}/verify`, {
    method: 'POST',
    headers: { authorization: `Bearer ${CALLBACK}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then((x) => x.json())) as { decision: string; reason?: string };
  if (v.decision !== 'ALLOWED') return { status: 403, body: { code: `BLOCKED_${v.reason}` } };
  return {
    status: 202,
    body: {
      authorization_id: a.authorization_id,
      external_message_id: `wamid-${randomUUID()}`,
      remote_jid: `${r.body.recipient}@s.whatsapp.net`,
      status: 'SENT_TO_PROVIDER',
    },
  };
};

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(aiUp);
  gw = await fakeServer(fakeGateway);
  ({ app, db, server } = await bootApp({
    AI_ENGINE_URL: ai.url,
    MESSAGING_PROVIDER: 'whatsapp_gateway',
    GATEWAY_URL: gw.url,
    GATEWAY_INTERNAL_TOKEN: GW_TOKEN,
    GATEWAY_SEND_SIGNING_SECRET: SIGNING,
    GATEWAY_SESSION_ID: SESSION,
    GATEWAY_ORGANIZATION_ID: randomUUID(),
    BACKEND_CALLBACK_TOKEN: CALLBACK,
  }));
  await app.listen(0, '127.0.0.1');
  backendUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  campaigns = app.get(CampaignsService);
});
afterAll(async () => {
  await app.close();
  await Promise.all([ai.close(), gw.close()]);
  for (const k of Object.keys(process.env).filter((k) => k.startsWith('GATEWAY_') || k === 'BACKEND_CALLBACK_TOKEN'))
    delete process.env[k];
  process.env.MESSAGING_PROVIDER = 'simulated';
});

async function org(name = 'Victor Alves') {
  const o = await seedOrg(db);
  await db.appSettings.update({ where: { organizationId: o.org.id }, data: { serviceCatalog: CATALOG } });
  await db.organization.update({ where: { id: o.org.id }, data: { commercialName: 'Kaue Sites' } });
  await db.user.update({ where: { id: o.users.owner.id }, data: { displayName: name } });
  const owner = await login(server, o.users.owner.email);
  return { ...o, owner };
}

async function lead(orgId: string, niche: string, score: number, over: { phone?: string; status?: string } = {}) {
  const r = await seedLead(db, orgId, { score, phone: over.phone, status: over.status });
  await db.lead.update({ where: { id: r.lead.id }, data: { tags: [niche] } });
  await db.company.update({
    where: { id: r.company.id },
    data: { displayName: `${niche} ${score} Fictícia`, hasWebsite: false, websiteIsSocialOnly: false },
  });
  return r;
}

const config = (over: Record<string, unknown> = {}) => ({
  name: 'Campanha de teste',
  filters: { niches: ['Padarias', 'Barbearias'] },
  per_niche_limit: 2,
  daily_cap: 4,
  ...over,
});
const LEGAL = {
  basis: 'LEGITIMATE_INTEREST',
  justification: 'Empresa local sem site; oferta B2B de criação de site, com opção de sair na mensagem.',
  opt_out_in_message: true,
};

/** Cria, gera rascunhos (job chamado direto), aprova tudo e agenda. */
async function ready(o: Awaited<ReturnType<typeof org>>, over: Record<string, unknown> = {}) {
  const c = (await o.owner.post('/v1/campaigns', config(over))).body;
  expect((await o.owner.post(`/v1/campaigns/${c.id}/drafts`)).status).toBe(202);
  await campaigns.generateDrafts(o.org.id, c.id, o.users.owner.id);
  const d = (await o.owner.get(`/v1/campaigns/${c.id}`)).body;
  const ap = await o.owner.post(`/v1/campaigns/${c.id}/approval`, {
    campaign_lead_ids: d.leads.map((l: { id: string }) => l.id),
    legal_basis: LEGAL,
  });
  expect(ap.status).toBe(200);
  expect(ap.body.rejected).toEqual([]);
  expect((await o.owner.post(`/v1/campaigns/${c.id}/schedule`, {}, key())).status).toBe(202);
  return { id: c.id as string, leads: d.leads as { id: string; lead_id: string; text: string; niche: string }[] };
}

/** Um ciclo do worker; devolve só os envios desta campanha (outras organizações do banco também enviam). */
async function tickFor(campaignId: string, now: Date) {
  const ids = await campaigns.tick(now);
  return (await db.campaignLead.findMany({ where: { id: { in: ids }, campaignId }, select: { id: true } })).map(
    (r) => r.id,
  );
}

describe('seleção: top N por nicho com exclusões', () => {
  it('ordena pelo score, limita por nicho e exclui opt-out, humano, recontato, cliente, telefone inválido e outra campanha', async () => {
    const o = await org();
    const p90 = await lead(o.org.id, 'Padarias', 90);
    const p80 = await lead(o.org.id, 'Padarias', 80);
    await lead(o.org.id, 'Padarias', 70); // terceiro: fora do top 2
    const b50 = await lead(o.org.id, 'Barbearias', 50);
    const supp = await lead(o.org.id, 'Padarias', 99);
    await db.contactSuppression.create({
      data: { organizationId: o.org.id, companyId: supp.company.id, leadId: supp.lead.id, source: 'CONTACT_REQUEST' },
    });
    const human = await lead(o.org.id, 'Padarias', 98);
    await db.conversation.create({
      data: {
        organizationId: o.org.id,
        leadId: human.lead.id,
        channel: 'SIMULATED',
        state: 'HUMAN_ACTIVE',
        isSimulated: true,
      },
    });
    const recent = await lead(o.org.id, 'Padarias', 97);
    await db.conversation.create({
      data: {
        organizationId: o.org.id,
        leadId: recent.lead.id,
        channel: 'SIMULATED',
        isSimulated: true,
        lastOutboundAt: new Date(Date.now() - 2 * 86_400_000),
      },
    });
    const client = await lead(o.org.id, 'Padarias', 96, { status: 'QUALIFIED' });
    await db.opportunity.create({
      data: { organizationId: o.org.id, leadId: client.lead.id, title: 'Site', stage: 'WON' },
    });
    await lead(o.org.id, 'Padarias', 95, { phone: '+11987654321' });
    await lead(o.org.id, 'Padarias', 94, { status: 'CONTACTED' }); // status fora do padrão: nem é candidato

    const res = await o.owner.post('/v1/campaigns/preview', config());
    expect(res.status).toBe(200);
    const byNiche = Object.fromEntries(res.body.niches.map((n: any) => [n.niche, n.leads.map((l: any) => l.lead_id)]));
    expect(byNiche.Padarias).toEqual([p90.lead.id, p80.lead.id]);
    expect(byNiche.Barbearias).toEqual([b50.lead.id]);
    expect(res.body.excluded).toMatchObject({
      SUPPRESSED: 1,
      HUMAN_CONVERSATION: 1,
      RECENTLY_CONTACTED: 1,
      CLIENT: 1,
      NO_VALID_PHONE: 1,
    });

    // Lead já num lote vivo de outra campanha não entra de novo.
    const c1 = (await o.owner.post('/v1/campaigns', config())).body;
    await o.owner.post(`/v1/campaigns/${c1.id}/drafts`);
    const again = await o.owner.post('/v1/campaigns/preview', config());
    expect(again.body.excluded.IN_OTHER_CAMPAIGN).toBe(3);
  });
});

describe('rascunhos pela IA local', () => {
  it('dois leads de nichos diferentes: textos distintos, primeira pessoa, assinados pelo nome do Perfil, com saída', async () => {
    ai.set(aiUp);
    const o = await org('Victor Alves');
    await lead(o.org.id, 'Padarias', 80);
    await lead(o.org.id, 'Barbearias', 70);
    const c = (await o.owner.post('/v1/campaigns', config())).body;
    const q = await o.owner.post(`/v1/campaigns/${c.id}/drafts`);
    expect(q.body).toMatchObject({ status: 'DRAFTS_QUEUED', selected: 2 });
    expect(await campaigns.generateDrafts(o.org.id, c.id, o.users.owner.id)).toEqual({ drafted: 2 });
    const d = (await o.owner.get(`/v1/campaigns/${c.id}`)).body;
    const [a, b] = d.leads;
    expect(a.text).not.toBe(b.text);
    for (const l of d.leads) {
      expect(l).toMatchObject({ status: 'DRAFTED', draft_source: 'AI', needs_review: false });
      expect(l.text).toMatch(/^Olá, aqui é Victor, da Kaue Sites\./);
      expect(l.text).toMatch(/é só avisar/); // frase de saída acrescentada pelo backend
      expect(l.text).not.toMatch(/https?:|www\./);
    }
    expect(d.leads.map((l: any) => l.niche).sort()).toEqual(['Barbearias', 'Padarias']);
    // A IA recebe só o necessário (nome, nicho, o que falta, remetente, catálogo); grava ai_run CAMPAIGN_DRAFT.
    const call = ai.calls.find((x) => x.path === '/v1/outreach-draft')!;
    expect(call.body).toMatchObject({
      sender: { name: 'Victor', company: 'Kaue Sites' },
      lead: { gaps: ['NO_WEBSITE'] },
    });
    expect(
      await db.aiRun.count({ where: { organizationId: o.org.id, kind: 'CAMPAIGN_DRAFT', status: 'SUCCEEDED' } }),
    ).toBe(2);
  });

  it('IA fora: rascunho por modelo, variado, assinado e marcado para revisão', async () => {
    ai.set(aiDown);
    const o = await org('Mariana Souza');
    await lead(o.org.id, 'Padarias', 80);
    await lead(o.org.id, 'Padarias', 79);
    const c = (await o.owner.post('/v1/campaigns', config())).body;
    await o.owner.post(`/v1/campaigns/${c.id}/drafts`);
    await campaigns.generateDrafts(o.org.id, c.id, o.users.owner.id);
    const d = (await o.owner.get(`/v1/campaigns/${c.id}`)).body;
    expect(d.leads).toHaveLength(2);
    for (const l of d.leads) {
      expect(l).toMatchObject({ draft_source: 'TEMPLATE', needs_review: true });
      expect(l.review_notes).toContain('AI_UNAVAILABLE');
      expect(l.text).toContain('Mariana');
    }
    expect(d.leads[0].text).not.toBe(d.leads[1].text);
    // IA fora não é chamada de novo para cada lead do lote.
    expect(ai.calls.filter((x) => x.path === '/v1/outreach-draft' && x.body.sender.name === 'Mariana')).toHaveLength(1);
    ai.set(aiUp);
  });
});

describe('aprovação humana obrigatória e base legal explícita', () => {
  it('não agenda sem aprovação; aprovação exige base legal; texto com link é recusado; aprovar registra permissão e CONTACT_ALLOWED', async () => {
    const o = await org();
    await lead(o.org.id, 'Padarias', 80);
    await lead(o.org.id, 'Barbearias', 70);
    const c = (await o.owner.post('/v1/campaigns', config())).body;
    await o.owner.post(`/v1/campaigns/${c.id}/drafts`);
    await campaigns.generateDrafts(o.org.id, c.id, o.users.owner.id);
    expect((await o.owner.post(`/v1/campaigns/${c.id}/schedule`, {}, key())).body.code).toBe('CAMPAIGN_NOT_APPROVED');

    const d = (await o.owner.get(`/v1/campaigns/${c.id}`)).body;
    const [x, y] = d.leads;
    expect((await o.owner.post(`/v1/campaigns/${c.id}/approval`, { campaign_lead_ids: [x.id] })).status).toBe(422);
    expect(
      (
        await o.owner.post(`/v1/campaigns/${c.id}/approval`, {
          campaign_lead_ids: [x.id],
          legal_basis: { ...LEGAL, justification: 'curta' },
        })
      ).status,
    ).toBe(422);

    // Edição humana com link: aprovação recusa com motivo.
    const edited = await o.owner.patch(`/v1/campaigns/${c.id}/leads/${y.id}`, {
      text: `${y.text} Veja www.exemplo.com.br`,
    });
    expect(edited.body.review_notes).toContain('LINK');
    const ap = await o.owner.post(`/v1/campaigns/${c.id}/approval`, {
      campaign_lead_ids: [x.id, y.id],
      legal_basis: LEGAL,
    });
    expect(ap.status).toBe(200);
    expect(ap.body.approved).toEqual([x.id]);
    expect(ap.body.rejected).toMatchObject([{ id: y.id, code: 'DRAFT_INVALID' }]);

    const approvedLead = x.lead_id;
    const perm = await db.contactPermission.findFirstOrThrow({ where: { leadId: approvedLead } });
    expect(perm).toMatchObject({
      legalBasis: 'LEGITIMATE_INTEREST',
      recordedByUserId: o.users.owner.id,
      evidenceType: 'CAMPAIGN_B2B_LEGITIMATE_INTEREST',
    });
    expect(perm.evidence).toContain('opção de sair');
    expect((await db.lead.findUniqueOrThrow({ where: { id: approvedLead } })).status).toBe('CONTACT_ALLOWED');
    expect(await db.auditLog.count({ where: { organizationId: o.org.id, action: 'campaign.approved' } })).toBe(1);
    const camp = await db.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(camp).toMatchObject({ status: 'APPROVED', approvedByUserId: o.users.owner.id });
    expect(camp.legalBasisNote).toBe(LEGAL.justification);
    // Agendar duas vezes é idempotente.
    expect((await o.owner.post(`/v1/campaigns/${c.id}/schedule`, {}, key())).body.status).toBe('SCHEDULED');
    expect((await o.owner.post(`/v1/campaigns/${c.id}/schedule`, {}, key())).body.status).toBe('SCHEDULED');
  });
});

describe('envio pelo worker (canal simulado)', () => {
  it('janelas, intervalo mínimo, teto por janela e diário; um por vez; revalidação no envio', async () => {
    const o = await org();
    for (const [n, s] of [
      ['Padarias', 90],
      ['Padarias', 85],
      ['Barbearias', 80],
      ['Barbearias', 75],
    ] as const)
      await lead(o.org.id, n, s);
    const c = await ready(o, { daily_cap: 2, min_interval_seconds: 180 });
    const status = async () => (await o.owner.get(`/v1/campaigns/${c.id}`)).body;

    expect(await tickFor(c.id, at('08:30'))).toEqual([]); // antes da janela
    const first = await tickFor(c.id, at('09:00'));
    expect(first).toHaveLength(1); // um por ciclo
    expect(await tickFor(c.id, at('09:01'))).toEqual([]); // intervalo mínimo
    expect(await tickFor(c.id, at('09:10'))).toEqual([]); // teto da janela (2/dia = 1 de manhã)
    expect(await tickFor(c.id, at('12:30'))).toEqual([]); // almoço
    // Antes da tarde: opt-out do próximo da fila → revalidação no envio pula, sem enviar.
    const victim = await db.campaignLead.findFirstOrThrow({
      where: { campaignId: c.id, status: 'APPROVED' },
      orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }],
      include: { lead: true },
    });
    await db.contactSuppression.create({
      data: {
        organizationId: o.org.id,
        leadId: victim.leadId,
        companyId: victim.lead.companyId,
        source: 'CONTACT_REQUEST',
      },
    });
    expect(await tickFor(c.id, at('14:00'))).toEqual([]);
    expect(await tickFor(c.id, at('14:05'))).toHaveLength(1);
    expect(await tickFor(c.id, at('15:00'))).toEqual([]); // teto diário
    const d = await status();
    expect(d.leads.filter((l: any) => l.status === 'SENT')).toHaveLength(2);
    expect(d.leads.find((l: any) => l.id === victim.id).failure_code).toBe('SKIPPED_SUPPRESSED');
    // Envio passou pelo caminho de envio: mensagem do aprovador, lead CONTACTED.
    const sentRow = d.leads.find((l: any) => l.status === 'SENT');
    const msg = await db.message.findFirstOrThrow({
      where: { organizationId: o.org.id, direction: 'OUTBOUND', body: sentRow.text },
    });
    expect(msg).toMatchObject({ authorKind: 'HUMAN', authorUserId: o.users.owner.id, channel: 'SIMULATED' });
    expect((await db.lead.findUniqueOrThrow({ where: { id: sentRow.lead_id } })).status).toBe('CONTACTED');

    // Resposta do lead cai em Conversas como hoje (e aparece no painel do dia).
    const conv = await db.conversation.findFirstOrThrow({ where: { leadId: sentRow.lead_id } });
    expect(
      (await o.owner.post(`/v1/conversations/${conv.id}/simulated-inbound`, { text: 'Oi, quanto custa?' }, key()))
        .status,
    ).toBe(201);
    expect((await status()).leads.find((l: any) => l.id === sentRow.id).replied).toBe(true);
    await o.owner.post(`/v1/campaigns/${c.id}/pause`, {});
  });

  it('conversa em humano no momento do envio bloqueia', async () => {
    const o = await org();
    await lead(o.org.id, 'Padarias', 90);
    const c = await ready(o, { filters: { niches: ['Padarias'] } });
    await db.conversation.create({
      data: {
        organizationId: o.org.id,
        leadId: c.leads[0]!.lead_id,
        channel: 'SIMULATED',
        state: 'HUMAN_PENDING',
        isSimulated: true,
      },
    });
    expect(await tickFor(c.id, at('10:00', '2026-11-17'))).toEqual([]);
    expect((await o.owner.get(`/v1/campaigns/${c.id}`)).body.leads[0].failure_code).toBe('SKIPPED_HUMAN_CONVERSATION');
  });
});

describe('envio manual', () => {
  it('worker não envia; o dono marca como enviado depois de mandar pelo app; teto diário vale', async () => {
    const o = await org();
    await lead(o.org.id, 'Padarias', 90);
    await lead(o.org.id, 'Padarias', 80);
    const c = await ready(o, { send_mode: 'MANUAL', daily_cap: 1, filters: { niches: ['Padarias'] } });
    expect(await tickFor(c.id, at('10:00', '2026-11-18'))).toEqual([]);
    const [a, b] = c.leads;
    const r = await o.owner.post(`/v1/campaigns/${c.id}/leads/${a!.id}/manual-sent`, {}, key());
    expect(r.status).toBe(200);
    expect((await db.lead.findUniqueOrThrow({ where: { id: a!.lead_id } })).status).toBe('CONTACTED');
    expect(await db.message.count({ where: { organizationId: o.org.id } })).toBe(0); // nada passou pelo canal
    const again = await o.owner.post(`/v1/campaigns/${c.id}/leads/${b!.id}/manual-sent`, {}, key());
    expect(again.body.code).toBe('DAILY_CAP_REACHED');
  });
});

describe('gateway WhatsApp falso: envio real simulado, pausa automática', () => {
  let o: Awaited<ReturnType<typeof org>>;
  beforeAll(async () => {
    o = await org();
    app.get<AppConfig>(APP_CONFIG).GATEWAY_ORGANIZATION_ID = o.org.id;
  });

  it('envia pela autorização assinada com reconfirmação (kind AUTOMATIC) e registra o external id', async () => {
    gwState = 'open';
    gwRefuse = null;
    await lead(o.org.id, 'Padarias', 90);
    const c = await ready(o, { filters: { niches: ['Padarias'] } });
    expect((await db.campaign.findUniqueOrThrow({ where: { id: c.id } })).channel).toBe('WHATSAPP');
    expect(await tickFor(c.id, at('10:00', '2026-11-19'))).toHaveLength(1);
    const msg = await db.message.findFirstOrThrow({ where: { organizationId: o.org.id, direction: 'OUTBOUND' } });
    expect(msg).toMatchObject({ channel: 'WHATSAPP', status: 'SENT', isSimulated: false });
    expect(msg.externalMessageId).toMatch(/^wamid-/);
    const issued = await db.auditLog.findFirstOrThrow({
      where: { action: 'messaging.send_authorization.issued', targetId: msg.id },
    });
    expect(issued.payload).toMatchObject({ kind: 'AUTOMATIC' });
    expect(gwSends.at(-1)!.body.text).toBe(c.leads[0]!.text);
  });

  it('WhatsApp desconectado pausa a campanha e nada é enviado', async () => {
    gwState = 'logged_out';
    await lead(o.org.id, 'Barbearias', 90);
    const c = await ready(o, { filters: { niches: ['Barbearias'] } });
    const before = gwSends.length;
    expect(await tickFor(c.id, at('10:30', '2026-11-19'))).toEqual([]);
    expect(gwSends.length).toBe(before);
    expect(await db.campaign.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      pauseReason: 'WHATSAPP_DISCONNECTED',
    });
    gwState = 'open';
  });

  it('erros/bloqueios acima do limite do dia pausam automaticamente; retomar zera a contagem', async () => {
    gwState = 'open';
    gwRefuse = 'BLOCKED_RATE_LIMITED';
    for (const s of [90, 89, 88]) await lead(o.org.id, 'Floriculturas', s);
    const c = await ready(o, { filters: { niches: ['Floriculturas'] }, per_niche_limit: 3, max_daily_failures: 2 });
    await tickFor(c.id, at('15:00', '2026-11-19'));
    await tickFor(c.id, at('15:01', '2026-11-19'));
    let row = await db.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.pausedAt).toBeNull();
    await tickFor(c.id, at('15:02', '2026-11-19'));
    row = await db.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.pauseReason).toBe('FAILURE_LIMIT');
    const failed = await db.campaignLead.findMany({ where: { campaignId: c.id, status: 'FAILED' } });
    expect(failed.map((f) => f.failureCode)).toEqual(['SEND_BLOCKED', 'SEND_BLOCKED']);
    // Recusado antes do provedor (certamente não saiu): pode voltar para revisão e nova aprovação.
    const back = await o.owner.patch(`/v1/campaigns/${c.id}/leads/${failed[0]!.id}`, { action: 'RESTORE' });
    expect(back.body.status).toBe('DRAFTED');
    expect(await db.notification.count({ where: { organizationId: o.org.id, resourceId: c.id } })).toBeGreaterThan(0);
    // Nunca reenvia o que falhou.
    gwRefuse = null;
    expect((await o.owner.post(`/v1/campaigns/${c.id}/resume`)).status).toBe(200);
    const sent = await tickFor(c.id, at('15:10', '2026-11-19'));
    expect(sent).toHaveLength(1);
    expect(await db.campaignLead.count({ where: { campaignId: c.id, status: 'FAILED' } })).toBe(1);
    // Resultado desconhecido nunca volta para a fila.
    await db.campaignLead.update({ where: { id: failed[1]!.id }, data: { failureCode: 'SEND_OUTCOME_UNKNOWN' } });
    expect((await o.owner.patch(`/v1/campaigns/${c.id}/leads/${failed[1]!.id}`, { action: 'RESTORE' })).status).toBe(
      409,
    );
  });
});

describe('assinatura e canal', () => {
  it('quem aprova precisa estar no texto (primeira pessoa): rascunho assinado por outro nome é recusado', async () => {
    const o = await org('Victor Alves');
    await lead(o.org.id, 'Padarias', 90);
    const admin = await login(server, o.users.admin.email); // nome do Perfil: "admin teste"
    const c = (await o.owner.post('/v1/campaigns', config())).body;
    await o.owner.post(`/v1/campaigns/${c.id}/drafts`);
    await campaigns.generateDrafts(o.org.id, c.id, o.users.owner.id);
    const row = (await o.owner.get(`/v1/campaigns/${c.id}`)).body.leads[0];
    const r = await admin.post(`/v1/campaigns/${c.id}/approval`, { campaign_lead_ids: [row.id], legal_basis: LEGAL });
    expect(r.body.rejected).toMatchObject([{ code: 'DRAFT_UNSIGNED' }]);
  });

  it('campanha criada no simulado não aprova nem envia depois que o servidor passa ao WhatsApp real', async () => {
    const o = await org();
    await lead(o.org.id, 'Padarias', 90);
    const c = await ready(o, { filters: { niches: ['Padarias'] } });
    expect((await db.campaign.findUniqueOrThrow({ where: { id: c.id } })).channel).toBe('SIMULATED');
    const cfg = app.get<AppConfig>(APP_CONFIG);
    const previous = cfg.GATEWAY_ORGANIZATION_ID;
    cfg.GATEWAY_ORGANIZATION_ID = o.org.id;
    try {
      expect(await tickFor(c.id, at('10:00', '2026-11-20'))).toEqual([]);
      expect(await db.campaign.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
        pauseReason: 'CHANNEL_CHANGED',
      });
      const r = await o.owner.post(`/v1/campaigns/${c.id}/approval`, {
        campaign_lead_ids: [c.leads[0]!.id],
        legal_basis: LEGAL,
      });
      expect(r.body.code).toBe('CAMPAIGN_CHANNEL_CHANGED');
    } finally {
      cfg.GATEWAY_ORGANIZATION_ID = previous;
    }
  });
});

describe('RBAC e isolamento entre organizações', () => {
  it('viewer só lê; sales não aprova nem agenda; outra organização não vê nem aprova', async () => {
    const o = await org();
    await lead(o.org.id, 'Padarias', 90);
    const viewer = await login(server, o.users.viewer.email);
    const sales = await login(server, o.users.sales.email);
    expect((await viewer.post('/v1/campaigns', config())).status).toBe(403);
    const c = (await sales.post('/v1/campaigns', config())).body;
    expect((await viewer.get(`/v1/campaigns/${c.id}`)).status).toBe(200);
    await sales.post(`/v1/campaigns/${c.id}/drafts`);
    await campaigns.generateDrafts(o.org.id, c.id, o.users.sales.id);
    const d = (await sales.get(`/v1/campaigns/${c.id}`)).body;
    const body = { campaign_lead_ids: [d.leads[0].id], legal_basis: LEGAL };
    expect((await sales.post(`/v1/campaigns/${c.id}/approval`, body)).status).toBe(403);
    expect((await sales.post(`/v1/campaigns/${c.id}/schedule`, {}, key())).status).toBe(403);

    const other = await org();
    expect((await other.owner.get(`/v1/campaigns/${c.id}`)).status).toBe(404);
    expect((await other.owner.post(`/v1/campaigns/${c.id}/approval`, body)).status).toBe(404);
    expect((await other.owner.get('/v1/campaigns')).body.items).toEqual([]);
    // Seleção nunca enxerga leads de outra organização.
    const prev = await other.owner.post('/v1/campaigns/preview', config());
    expect(prev.body.niches.every((n: any) => n.leads.length === 0)).toBe(true);
  });
});
