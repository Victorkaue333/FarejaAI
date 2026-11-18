import type { Tx } from '../../infra/infra.module';
import { foldText } from '../compliance/opt-out-detector';

/**
 * Pós-venda (B3, Fase 1.4): cliente com negócio ganho não volta ao funil de prospecção nem recebe
 * rascunho comercial da IA; a mensagem vai para atendimento humano. Ver DESIGN-B.md.
 */

/** Cliente = lead WON ou com alguma oportunidade WON (o lead pode ter saído de WON só por opt-out). */
export async function clientFacts(tx: Tx, organizationId: string, leadId: string) {
  const lead = await tx.lead.findFirst({
    where: { id: leadId, organizationId },
    select: { status: true, opportunities: { where: { stage: 'WON' }, select: { id: true } } },
  });
  const wonOpportunityIds = lead?.opportunities.map((o) => o.id) ?? [];
  return { client: lead?.status === 'WON' || wonOpportunityIds.length > 0, wonOpportunityIds };
}

export interface PhoneMatch {
  leadId: string;
  /** Não dá para saber qual lead é o remetente: humano confirma; nada automático (funil, IA). */
  ambiguous: boolean;
  candidateLeadIds: string[];
}

/**
 * Lead do número (E.164 com "+"). Candidatos: leads com conversa WHATSAPP neste número (dado próprio do
 * canal, sobrevive à retenção da Google) e leads cuja empresa tem este telefone. Escolha determinística:
 * conversa aberta mais recente → conversa encerrada mais recente → cliente → lead atualizado por último → id.
 * Ambíguo só quando há dúvida real: o escolhido nunca conversou neste número, ou outro candidato é cliente
 * ou tem conversa aberta nele. Empresas que só compartilham o telefone não travam o funil de quem conversa.
 */
export async function resolveLeadByPhone(tx: Tx, organizationId: string, phone: string): Promise<PhoneMatch | null> {
  const convs = await tx.conversation.findMany({
    where: { organizationId, channel: 'WHATSAPP', contactAddress: phone },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { leadId: true, state: true },
    take: 50,
  });
  const byCompany = (
    await tx.lead.findMany({
      where: { organizationId, company: { normalizedPhone: phone } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
      take: 50,
    })
  ).map((l) => l.id);
  const all = [...new Set([...convs.map((c) => c.leadId), ...byCompany])];
  if (all.length === 0) return null;
  const clients = new Set(
    (
      await tx.lead.findMany({
        where: {
          organizationId,
          id: { in: all },
          OR: [{ status: 'WON' }, { opportunities: { some: { stage: 'WON' } } }],
        },
        select: { id: true },
      })
    ).map((l) => l.id),
  );
  const open = convs.filter((c) => c.state !== 'CLOSED').map((c) => c.leadId);
  const talked = convs.map((c) => c.leadId);
  const candidateLeadIds = [
    ...new Set([...open, ...talked, ...byCompany.filter((id) => clients.has(id)), ...byCompany]),
  ];
  const [leadId, ...others] = candidateLeadIds as [string, ...string[]];
  const ambiguous =
    others.length > 0 && (!talked.includes(leadId) || others.some((id) => clients.has(id) || open.includes(id)));
  return { leadId, ambiguous, candidateLeadIds };
}

export type PostSaleCategory = 'SUPPORT' | 'NEW_SERVICE' | 'PROJECT_CHANGE' | 'GENERAL';

// shortcut: palavras-chave fixas em pt-BR, só para orientar o humano; trocar pelas categorias da
// classificação da IA quando o Agente C entregar (DESIGN-B.md §6). Opt-out é do detector, antes disto.
const CATEGORY_RULES: readonly [PostSaleCategory, RegExp][] = [
  [
    'SUPPORT',
    /\b(nao (funciona|abre|carrega|aparece|esta funcionando)|fora do ar|caiu|erro|problema|bug|travad[oa]|quebrad[oa]|suporte|senha|acesso)\b/,
  ],
  [
    'NEW_SERVICE',
    /\b(orcamento|novo servico|outro (site|servico|projeto)|loja virtual|contratar|tambem (quero|queria|gostaria)|quanto custa)\b/,
  ],
  [
    'PROJECT_CHANGE',
    /\b(mudar|alterar|trocar|atualizar|editar|corrigir|incluir|adicionar|tirar|remover|alteracao|mudanca|troca)\b/,
  ],
];

export const POST_SALE_LABEL: Record<PostSaleCategory, string> = {
  SUPPORT: 'suporte',
  NEW_SERVICE: 'interesse em novo serviço',
  PROJECT_CHANGE: 'alteração de projeto',
  GENERAL: 'atendimento pós-venda',
};

export function postSaleCategory(text: string | null): PostSaleCategory {
  if (!text) return 'GENERAL';
  const t = foldText(text);
  return CATEGORY_RULES.find(([, re]) => re.test(t))?.[0] ?? 'GENERAL';
}
