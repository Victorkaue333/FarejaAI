import { z } from 'zod';
import type { CampaignConfig, CampaignLead, Gap, SendWindow } from '../api/campanhas';

/** Padrões da campanha diária (decisão do dono, 2026-11-19): 5 por nicho, 20/dia, 09–12 e 14–18, 3 min. */
export const DEFAULT_CONFIG: CampaignConfig = {
  name: '',
  filters: {
    niches: [],
    statuses: ['NEW', 'RESEARCHED', 'QUALIFIED'],
    website: 'ANY',
    min_score: 0,
  },
  per_niche_limit: 5,
  daily_cap: 20,
  send_windows: [
    { start: 540, end: 720 },
    { start: 840, end: 1080 },
  ],
  min_interval_seconds: 180,
  send_mode: 'AUTO',
  recontact_days: 30,
  max_daily_failures: 3,
};

export const fmtMinute = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const fmtWindows = (ws: SendWindow[]) =>
  ws.map((w) => `${fmtMinute(w.start)}–${fmtMinute(w.end)}`).join(' e ');

/** "09:00-12:00, 14:00-18:00" → janelas em minutos, em ordem; null se inválido ou sobreposto (como o backend). */
export function parseWindows(text: string): SendWindow[] | null {
  const parts = text
    .split(/[,;]|\be\b/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out: SendWindow[] = [];
  for (const p of parts) {
    const m = /^(\d{1,2}):(\d{2})\s*[-–a]\s*(\d{1,2}):(\d{2})$/.exec(p);
    if (!m) return null;
    const [h1, m1, h2, m2] = m.slice(1).map(Number) as [number, number, number, number];
    const start = h1 * 60 + m1;
    const end = h2 * 60 + m2;
    if (m1 > 59 || m2 > 59 || start >= end || end > 1440) return null;
    out.push({ start, end });
  }
  out.sort((a, b) => a.start - b.start);
  if (out.some((w, i) => i > 0 && out[i - 1]!.end > w.start)) return null;
  return out.length >= 1 && out.length <= 4 ? out : null;
}

/** O que a campanha seleciona: nichos ou a lista explícita de leads. */
export const campaignScope = (f: CampaignConfig['filters']) =>
  f.lead_ids?.length
    ? `${f.lead_ids.length} ${f.lead_ids.length === 1 ? 'lead escolhido' : 'leads escolhidos'}`
    : (f.niches ?? []).join(', ');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Máximo do contrato para lista explícita (filters.lead_ids). */
export const MAX_LEAD_LIST = 100;

/** `?leads=a,b,c` → ids válidos, sem repetição, até 100. */
export const parseLeadIds = (raw: string | null | undefined) =>
  [
    ...new Set(
      (raw ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => UUID.test(s)),
    ),
  ].slice(0, MAX_LEAD_LIST);

export const campaignFromLeadsHref = (ids: string[]) => `/campanhas?leads=${ids.join(',')}`;

/** Última seleção levada para campanha (Prospecção/CRM). Só conveniência deste navegador. */
export interface LeadSelection {
  lead_ids: string[];
  label: string;
  at: string;
}
const SELECTION_KEY = 'fareja:campaign-lead-selection';

export function saveLeadSelection(sel: LeadSelection) {
  try {
    localStorage.setItem(SELECTION_KEY, JSON.stringify(sel));
  } catch {
    // armazenamento bloqueado: a URL ainda leva a lista
  }
}

export function loadLeadSelection(): LeadSelection | null {
  try {
    const v = JSON.parse(
      localStorage.getItem(SELECTION_KEY) ?? 'null',
    ) as Partial<LeadSelection> | null;
    const ids = parseLeadIds(Array.isArray(v?.lead_ids) ? v.lead_ids.join(',') : '');
    return ids.length
      ? { lead_ids: ids, label: String(v?.label ?? ''), at: String(v?.at ?? '') }
      : null;
  } catch {
    return null;
  }
}

/** Nichos digitados separados por vírgula ou linha, sem repetição. */
export const parseNiches = (text: string) =>
  [
    ...new Set(
      text
        .split(/[,\n]/)
        .map((n) => n.trim())
        .filter((n) => n.length >= 2),
    ),
  ].slice(0, 8);

export const FormSchema = z.object({
  name: z.string().trim().min(3, 'Nome com pelo menos 3 caracteres.').max(120),
  niches: z.array(z.string()).min(1, 'Informe ao menos um nicho.').max(8, 'No máximo 8 nichos.'),
  windows: z
    .array(z.object({ start: z.number(), end: z.number() }))
    .nullable()
    .refine((w) => w !== null, 'Use o formato 09:00-12:00, 14:00-18:00.'),
  per_niche_limit: z.number().int().min(1).max(50),
  daily_cap: z.number().int().min(1).max(200),
  min_interval_minutes: z.number().min(1, 'Mínimo de 1 minuto.').max(1440),
  min_score: z.number().int().min(0).max(100),
});

/** Justificativa do interesse legítimo B2B (mínimo do backend: 30 caracteres). */
export const JUSTIFICATION_MIN = 30;
export const DEFAULT_JUSTIFICATION =
  'Contato B2B com empresa local sobre serviço de criação de site, relacionado à atividade dela; mensagem curta, sem insistência, com opção de sair.';

export const gapLabel: Record<Gap, string> = {
  NO_WEBSITE: 'Sem site',
  SOCIAL_ONLY: 'Só rede social',
  LOW_RATING: 'Nota baixa',
  FEW_REVIEWS: 'Poucas avaliações',
};

export const exclusionLabel: Record<string, string> = {
  NOT_FOUND: 'lead não encontrado',
  SUPPRESSED: 'opt-out ou supressão',
  NO_NICHE: 'sem nicho registrado (busca ou etiqueta)',
  DO_NOT_CONTACT: 'não contatar',
  CLIENT: 'já é cliente',
  STATUS_NOT_ALLOWED: 'status fora do filtro',
  HUMAN_CONVERSATION: 'conversa com humano',
  RECENTLY_CONTACTED: 'contatado há pouco',
  IN_OTHER_CAMPAIGN: 'em outra campanha',
  NO_VALID_PHONE: 'sem celular válido',
  NO_SCORE: 'sem score',
  BELOW_MIN_SCORE: 'abaixo do score mínimo',
  WEBSITE_FILTER: 'fora do filtro de site',
  CONTACT_PERMISSION_MISSING: 'sem base legal registrada',
};

export const noteLabel: Record<string, string> = {
  LINK: 'tem link (proibido na 1ª mensagem)',
  OPT_OUT_MISSING: 'falta a opção de sair',
  TOO_LONG: 'longa demais',
  COMMERCIAL: 'preço, prazo, desconto ou serviço fora do catálogo',
  UNSIGNED: 'sem o seu nome',
  AI_UNAVAILABLE: 'IA fora: texto por modelo',
  AI_REVIEW: 'a IA pediu revisão',
  PRICE_NOT_IN_CATALOG: 'preço fora do catálogo',
  DEADLINE_PROMISE: 'promessa de prazo',
  DISCOUNT_OR_PROMO: 'desconto ou promoção',
  UNSUPPORTED_CLAIM: 'afirmação sem base ou link',
  PERSONAL_DATA: 'dado pessoal',
};
/** Notas que impedem aprovar (o backend recusa): o humano precisa corrigir o texto. */
export const BLOCKING_NOTES = new Set(['LINK', 'OPT_OUT_MISSING', 'TOO_LONG', 'COMMERCIAL']);
export const isBlocked = (l: Pick<CampaignLead, 'review_notes'>) =>
  l.review_notes.some((n) => BLOCKING_NOTES.has(n));

export const pauseLabel = (reason: string | null) =>
  reason === 'FAILURE_LIMIT'
    ? 'limite de falhas do dia atingido'
    : reason === 'WHATSAPP_DISCONNECTED'
      ? 'WhatsApp desconectado'
      : reason === 'CHANNEL_CHANGED'
        ? 'o canal do servidor mudou depois da criação (crie uma nova campanha)'
        : reason === 'MANUAL' || !reason
          ? 'pausada por você'
          : reason;

export const failureLabel = (code: string) =>
  code.startsWith('SKIPPED_')
    ? `Pulado: ${exclusionLabel[code.slice(8)] ?? code.slice(8)}`
    : code === 'SEND_OUTCOME_UNKNOWN'
      ? 'Envio sem confirmação: confira no celular, não reenvie'
      : code === 'SEND_NOT_SENT'
        ? 'Conferido como não enviado (revisão do envio)'
        : `Falha no envio (${code})`;

/** Falha que certamente não saiu: pode voltar para revisão. Resultado desconhecido nunca volta. */
export const isRestorable = (l: Pick<CampaignLead, 'status' | 'failure_code'>) =>
  l.status === 'REJECTED' ||
  (l.status === 'FAILED' &&
    !['SEND_OUTCOME_UNKNOWN', 'SEND_ERROR', 'SEND_NOT_SENT'].includes(l.failure_code ?? ''));

/** Link do WhatsApp com o texto pronto (modo manual). */
export const waLink = (phone: string, text: string) =>
  `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
