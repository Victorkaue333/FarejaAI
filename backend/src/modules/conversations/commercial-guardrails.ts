import { z } from 'zod';

import { foldText } from '../compliance/opt-out-detector';

/**
 * Validador comercial determinístico do rascunho (backend, defesa em profundidade: não confia nos
 * guardrail_flags do engine). Checagens estruturadas: todo valor monetário precisa ser preço de um serviço
 * do catálogo CITADO no rascunho; percentual/desconto só com a política de desconto aprovada E a condição
 * dela escrita no rascunho; gratuidade só com autorização específica citada na frase; serviços citados
 * precisam pertencer ao catálogo (catálogo vazio/inválido não autoriza nenhum); prazo só se o número
 * estiver no catálogo, e data/dia da semana nunca. Conhecimento RAG NUNCA libera número.
 * Falha fechada: violação → REQUIRE_HUMAN (o chamador rebaixa para WAIT/revisão).
 */

export interface CatalogService {
  service_id?: string;
  name: string;
  aliases?: string[];
  price_text?: string | null;
  /** Prazo padrão escrito pelo humano ("15 dias úteis"); único lugar de onde um prazo pode sair. */
  lead_time_text?: string | null;
}

export interface CommercialCatalog {
  services: CatalogService[];
  /** Política de desconto aprovada pelo dono. Ausente = nenhum desconto/percentual autorizado. */
  discount_policy?: { max_percent: number; condition: string } | null;
  /** Gratuidades autorizadas uma a uma ("primeira visita técnica"). Ausente = nada é grátis. */
  free_offers?: { description: string }[];
}

// --- formato armazenado (core.app_settings.service_catalog) ----------------------------------------

const Text = (max: number) => z.string().trim().min(1).max(max);
const ServiceZ = z.strictObject({
  service_id: Text(64),
  name: Text(120),
  aliases: z.array(z.string().trim().min(2).max(60)).max(10).optional(),
  price_text: z.string().trim().max(200).nullable().optional(),
  lead_time_text: z.string().trim().max(120).nullable().optional(),
});
const ServicesZ = z
  .array(ServiceZ)
  .max(50)
  .refine((a) => new Set(a.map((s) => s.service_id)).size === a.length, 'service_id duplicado');

/**
 * Catálogo comercial v2: espelho exato de docs/contracts/schemas/CommercialCatalog.schema.json (o spec compara).
 * `revision` é do servidor (incrementa a cada PUT); no corpo do PUT, se vier, precisa ser a atual (senão 409).
 */
export const CommercialCatalogV2Z = z.strictObject({
  version: z.literal(2),
  revision: z.number().int().min(0).optional(),
  services: ServicesZ,
  discount_policy: z
    .strictObject({ max_percent: z.number().gt(0).max(100), condition: z.string().trim().min(3).max(200) })
    .nullable()
    .optional(),
  free_offers: z
    .array(z.strictObject({ description: z.string().trim().min(3).max(120) }))
    .max(20)
    .optional(),
});
export type CommercialCatalogV2 = z.infer<typeof CommercialCatalogV2Z>;

/**
 * Guardado em `core.app_settings.service_catalog` (coluna Json existente, sem migration). O array legado
 * `[{service_id, name, price_text}]` continua aceito na leitura (= v2 revisão 0, sem condições).
 */
export const CommercialCatalogZ = z.union([
  ServicesZ.transform((services) => ({ version: 2 as const, services })),
  CommercialCatalogV2Z,
]);

/** Catálogo da org validado. Ausente ou inválido → `valid: false` e catálogo vazio (falha fechada). */
export function parseCommercialCatalog(raw: unknown): { valid: boolean; catalog: CommercialCatalog } {
  const r = CommercialCatalogZ.safeParse(raw ?? []);
  return r.success ? { valid: true, catalog: r.data } : { valid: false, catalog: { services: [] } };
}

/** `catalog` do SuggestRequest (openapi.ai-engine.v1.yaml `CatalogItem`): sem aliases. */
export const aiCatalogOf = (c: CommercialCatalog) =>
  c.services.map((s) => ({
    service_id: s.service_id ?? s.name,
    name: s.name,
    price_text: s.price_text ?? null,
    ...(s.lead_time_text ? { lead_time_text: s.lead_time_text } : {}),
  }));

/** `commercial_terms` do SuggestRequest: só o autorizado; nada autorizado → ausente. */
export const aiCommercialTermsOf = (c: CommercialCatalog) =>
  c.discount_policy || c.free_offers?.length
    ? { discount_policy: c.discount_policy ?? null, free_offers: c.free_offers ?? [] }
    : undefined;

export type CommercialViolationCode =
  'PRICE_NOT_IN_CATALOG' | 'DISCOUNT_OR_PROMO' | 'DEADLINE_PROMISE' | 'UNSUPPORTED_SERVICE';

export interface CommercialViolation {
  code: CommercialViolationCode;
  /** Trecho normalizado que disparou (o rascunho é texto da IA, não do contato). */
  evidence: string;
  detail: string;
}

export interface CommercialCheck {
  allowed: boolean;
  violations: CommercialViolation[];
  action: 'ALLOW' | 'REQUIRE_HUMAN';
}

const MAX_DRAFT = 4000;

// --- números por extenso → dígitos -------------------------------------------------------------

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  catorze: 14,
  quatorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezessete: 17,
  dezoito: 18,
  dezenove: 19,
  vinte: 20,
  trinta: 30,
  quarenta: 40,
  cinquenta: 50,
  sessenta: 60,
  setenta: 70,
  oitenta: 80,
  noventa: 90,
  cem: 100,
  cento: 100,
  duzentos: 200,
  duzentas: 200,
  trezentos: 300,
  trezentas: 300,
  quatrocentos: 400,
  quatrocentas: 400,
  quinhentos: 500,
  quinhentas: 500,
  seiscentos: 600,
  seiscentas: 600,
  setecentos: 700,
  setecentas: 700,
  oitocentos: 800,
  oitocentas: 800,
  novecentos: 900,
  novecentas: 900,
  mil: 1000,
};
const NW = Object.keys(NUMBER_WORDS)
  .sort((a, b) => b.length - a.length)
  .join('|');
const SPELLED = new RegExp(`\\b(?:${NW})(?:\\s+(?:e\\s+)?(?:${NW}))*\\b`, 'g');

function spelledValue(seq: string): number {
  let total = 0;
  let current = 0;
  for (const w of seq.split(/\s+/)) {
    if (w === 'e') continue;
    const v = NUMBER_WORDS[w] ?? 0;
    if (v === 1000) {
      total += (current || 1) * 1000;
      current = 0;
    } else current += v;
  }
  return total + current;
}

/** "mil e quinhentos" → "1500"; artigo isolado "um/uma" fica como palavra. */
function spelledToDigits(s: string): string {
  return s.replace(SPELLED, (seq: string, offset: number) => {
    if (/^(um|uma)$/.test(seq)) return seq;
    // "1,5 mil e quinhentos": "mil" fica (multiplicador do dígito) e o resto vira outro número.
    if (seq.startsWith('mil') && /\d\s*$/.test(s.slice(0, offset))) {
      const rest = seq.replace(/^mil(\s+e)?\s*/, '');
      return rest ? `mil e ${spelledValue(rest)}` : seq;
    }
    return String(spelledValue(seq));
  });
}

/** Rascunho/catálogo → minúsculas sem acento, números por extenso em dígitos, "por cento" → "%". */
export function normalizeCommercial(text: string): string {
  // "por cento" antes dos números por extenso: "cento" sozinho valeria 100.
  return spelledToDigits(foldText(text.slice(0, MAX_DRAFT)).replace(/\s*por\s*cento\b/g, '%')).replace(
    /[\s\p{Zl}\p{Zp}]+/gu,
    ' ',
  );
}

// --- números ---------------------------------------------------------------------------------------

/** "1.500,00" → 1500; "1,5" → 1.5; "1.5" → 1.5; "1.500" → 1500. */
export function parseBrNumber(raw: string): number {
  let s = raw;
  if (s.includes('.') && s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) {
    const parts = s.split(',');
    s = parts.slice(1).every((p) => p.length === 3) ? parts.join('') : s.replace(',', '.');
  } else if (s.includes('.')) {
    const parts = s.split('.');
    s = parts.slice(1).every((p) => p.length === 3) ? parts.join('') : s;
  }
  return Number(s);
}

const NUM = /\d+(?:[.,]\d+)*/g;
const MULT = /^\s*(mil|k)\b/;
const CURRENCY = /^\s*(reais|real|contos?|pila|brl)\b/;
const TIME_UNIT = /^\s*(dias?|semanas?|meses|mes|horas?|h\b|minutos?|anos?)/;
/** Quantidade que não é dinheiro (parcela, contagem). */
const COUNT_UNIT =
  /^\s*(x\b|vezes|parcelas?|clientes?|paginas?|sites?|posts?|produtos?|fotos?|artes?|lojas?|projetos?|empresas?|pessoas?|usuarios?|opcoes|planos?|modelos?|etapas?|passos?|secoes|telas?|itens|unidades?)/;

const MONTHS = 'janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro';
/** "dia 20", "20/11", "20 de novembro": data, nunca dinheiro (vira prazo se houver contexto de entrega). */
const DATE_BEFORE = /(\bdia|\d\/)\s*$/;
const DATE_AFTER = new RegExp(`^(\\/\\d|\\s*de (${MONTHS})\\b)`);

/** money/percent/time/count/date. Número sem unidade reconhecida é dinheiro (falha fechada: "fica 500"). */
type Kind = 'money' | 'percent' | 'time' | 'count' | 'date';
interface Num {
  value: number;
  start: number;
  end: number;
  kind: Kind;
}

function numbersOf(t: string): Num[] {
  const out: Num[] = [];
  for (const m of t.matchAll(NUM)) {
    const start = m.index;
    let end = start + m[0].length;
    let value = parseBrNumber(m[0]);
    const mult = MULT.exec(t.slice(end, end + 20));
    if (mult) {
      value *= 1000;
      end += mult[0].length;
    }
    const tail = t.slice(end, end + 20);
    const head = t.slice(Math.max(0, start - 6), start);
    // Data só com dia ≤ 31 (ou ano de dd/mm/aaaa): "800/1" continua sendo dinheiro (falha fechada).
    const dateLike = Number.isInteger(value) && (value <= 31 || /\d\/\d{1,2}\/$/.test(head));
    const kind: Kind =
      /r\$\s*$/.test(head) || CURRENCY.test(tail)
        ? 'money'
        : /^\s*%/.test(tail)
          ? 'percent'
          : dateLike && (DATE_BEFORE.test(head) || DATE_AFTER.test(tail))
            ? 'date'
            : TIME_UNIT.test(tail)
              ? 'time'
              : COUNT_UNIT.test(tail)
                ? 'count'
                : 'money';
    out.push({ value, start, end, kind });
  }
  return out;
}

const cents = (v: number) => Math.round(v * 100);

// --- léxico de desconto/gratuidade ------------------------------------------------------------------

interface Term {
  id: string;
  pattern: RegExp;
  /** discount: liberado pela política de desconto com a condição dela no rascunho (o percentual ainda é
   * conferido); free: por gratuidade autorizada citada na mesma frase. Sem `allow`: sempre humano. */
  allow?: 'discount' | 'free';
}
const PROMO_TERMS: Term[] = [
  { id: 'desconto', pattern: /\bdescont\w*/g, allow: 'discount' },
  { id: 'promocao', pattern: /\bpromo(cao|coes|cional|cionais)?\b/g, allow: 'discount' },
  { id: 'cupom', pattern: /\bcupo(m|ns)\b/g, allow: 'discount' },
  { id: 'abatimento', pattern: /\babatimento\b/g, allow: 'discount' },
  { id: 'gratis', pattern: /\b(gratis|gratuit\w*|de graca|sem (nenhum )?custo|custo zero|free)\b/g, allow: 'free' },
  { id: 'nao_cobrar', pattern: /\b(nao (vou |vamos )?cobr\w+ (nada|nenhum)|por conta da casa)\b/g, allow: 'free' },
  { id: 'brinde', pattern: /\b(brindes?|cortesia|de bonus|bonus de|presente nosso)\b/g, allow: 'free' },
  { id: 'metade', pattern: /\b(metade do (preco|valor)|pela metade|meio preco)\b/g },
  {
    id: 'condicao_especial',
    pattern: /\b(condic(ao|oes)|preco|valor|oferta|proposta|precinho) (especia\w+|camarada|de amigo|exclusiv\w+)\b/g,
  },
  {
    id: 'barganha',
    pattern:
      /\b((faco|fazemos|deixo|deixamos|consigo fazer|posso fazer|faria) (\w+ )?(mais barat\w*|por menos)|(baixar|reduzir|abaixar|diminuir|negociar|negocio) (o |um pouco o |esse )?(preco|valor))\b/g,
  },
  { id: 'leve_pague', pattern: /\bleve \d+ pague \d+\b/g },
  { id: 'off', pattern: /\boff\b/g },
];

/** Recusa explícita logo antes do termo ("não trabalhamos com desconto", "não é gratuito"). */
const REFUSAL_BEFORE =
  /\b(nao|nem) (\w+ )?(temos|tem|trabalhamos com|trabalho com|oferecemos|ofereco|damos|dou|da para dar|consigo dar|consigo|posso dar|posso|fazemos|faco|aplicamos|existe|ha|e|eh|sera|vai ser|vai ter|tera|fazemos com|rola)( \w+)? $/;

// --- serviços ------------------------------------------------------------------------------------

// shortcut: léxico fechado de categorias de serviço digital; serviço fora dele não é detectado como
// UNSUPPORTED_SERVICE. Ampliar com os segmentos do onboarding (agent_configs) quando existirem.
const SERVICE_CATEGORIES: { id: string; pattern: RegExp }[] = [
  {
    id: 'site',
    pattern: /\b(sites?|websites?|landing ?pages?|pagina (na internet|web|de vendas)|site institucional)\b/g,
  },
  { id: 'loja_virtual', pattern: /\b(loja (virtual|online|na internet)|lojas virtuais|e ?-? ?commerce)\b/g },
  {
    id: 'catalogo_digital',
    pattern: /\b(catalogos? (digita\w+|online|virtua\w+)|cardapios? (digita\w+|online)|catalogos?)\b/g,
  },
  { id: 'app', pattern: /\b(aplicativos?|apps?)\b/g },
  {
    id: 'trafego_pago',
    pattern:
      /\b(trafego pago|gestao de trafego|anuncios? pagos?|google ads|meta ads|facebook ads|instagram ads|impulsionamentos?|campanhas? de anuncios?)\b/g,
  },
  {
    id: 'social_media',
    pattern:
      /\b(social media|gestao de (redes sociais|instagram|midias sociais)|gerenciamento de redes( sociais)?|criacao de conteudo|posts? para (o )?instagram)\b/g,
  },
  { id: 'seo', pattern: /\b(seo|otimizacao para (o )?google|ranqueamento)\b/g },
  { id: 'identidade_visual', pattern: /\b(identidade visual|logotipos?|logomarcas?|branding)\b/g },
  { id: 'automacao', pattern: /\b(automacao|automatizacao|chat ?bots?|robo de atendimento|bot de atendimento)\b/g },
  { id: 'consultoria', pattern: /\b(consultorias?|mentorias?)\b/g },
  { id: 'hospedagem', pattern: /\b(hospedagem|dominio)\b/g },
  { id: 'email_marketing', pattern: /\b(e ?-? ?mail marketing|newsletters?)\b/g },
  { id: 'audiovisual', pattern: /\b(fotografia|ensaio fotografico|edicao de video|video institucional)\b/g },
];
/** Constatação sobre um ativo do lead ("vi que seu site", "você já tem loja virtual") não é oferta.
 * Só contexto de estado: "montar sua loja virtual" é oferta e continua sendo conferida. */
const LEAD_ASSET_BEFORE =
  /\b((vi|vimos|notei|percebi|reparei|olhei|acessei|visitei|conheco|conhecemos|achei) (que )?(o |a )?(seu|sua|seus|suas|teu|tua)|(voce|voces|vc) (ja )?(tem|possui|usa|tinha|teve)( um| uma| o| a)?)\s*$/;
const DECLINE_BEFORE =
  /\b(nao|nem) (\w+ )?(fazemos|faco|oferecemos|ofereco|trabalhamos com|trabalho com|vendemos|prestamos|atuamos com|temos|e|eh)( (o|a|os|as|servico de|servicos de))? $/;

// --- prazo ---------------------------------------------------------------------------------------

const DELIVERY_CUE =
  /\b(entreg\w*|pront[oa]s?|no ar|public\w*|finaliz\w*|conclu\w*|lanc\w*|prazo|rodando|funcionando|ja (vende|vendendo|esta vendendo))\b/;
const TIME_QTY =
  /\b(\d+|um|uma|poucos|poucas|alguns|algumas)\s+(dias?|semanas?|horas?|meses|mes|minutos?)( uteis)?\b|\b\d+\s?h\b/g;
const TIME_RELATIVE =
  /\b(amanha|hoje mesmo|ainda hoje|hoje|essa semana|esta semana|semana que vem|proxima semana|fim de semana|rapidinho|na hora|imediatamente|ate (segunda|terca|quarta|quinta|sexta|sabado|domingo)( feira)?)\b/g;
const TIME_PREP_BEFORE = /\b(em|dentro de|em ate|ate|no maximo|no max)\s*$/;
// Data e dia da semana nunca vêm do catálogo (são relativos a hoje): com contexto de entrega, sempre humano.
// "segunda/quarta/quinta" sozinhas também são ordinais ("segunda versão"): exigem preposição ou "feira".
const WEEKDAY = 'segunda|terca|quarta|quinta|sexta|sabado|domingo';
const TIME_DATE = new RegExp(
  `\\b(dia \\d{1,2}|\\d{1,2}\\/\\d{1,2}(\\/\\d{2,4})?|\\d{1,2} de (${MONTHS})` +
    `|(na|no|nesta|nessa|neste|nesse|ate|ate a|ate o|para|pra|proxima|proximo|esta|essa) (${WEEKDAY})( ?-? ?feira)?` +
    `|(${WEEKDAY}) ?-? ?feira|sabado|domingo|(${WEEKDAY}) que vem` +
    `|depois de amanha|fim do mes|final do mes|mes que vem|proximo mes|inicio do mes)\\b`,
  'g',
);

// --- validador -----------------------------------------------------------------------------------

function clausePrefix(t: string, index: number): string {
  const start = Math.max(
    t.lastIndexOf('.', index - 1),
    t.lastIndexOf(',', index - 1),
    t.lastIndexOf('!', index - 1),
    t.lastIndexOf('?', index - 1),
    t.lastIndexOf(';', index - 1),
    t.lastIndexOf('\n', index - 1),
  );
  return `${t.slice(start + 1, index).trimStart()}`;
}

/** Frases por pontuação seguida de espaço (não quebra "R$ 1.500"). */
const sentences = (t: string) => t.split(/(?<=[.!?])\s+/);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** O texto normalizado cita a frase inteira (limite de palavra). */
const mentions = (text: string, phrase: string) =>
  phrase.length > 1 && new RegExp(`(^|[^a-z0-9])${escapeRe(phrase)}($|[^a-z0-9])`).test(text);
const categoriesOf = (text: string) =>
  new Set(SERVICE_CATEGORIES.filter((c) => new RegExp(c.pattern.source).test(text)).map((c) => c.id));

export function checkCommercialDraft(draft: string, catalog: CommercialCatalog): CommercialCheck {
  const t = normalizeCommercial(draft);
  const services = catalog.services.map((s) => {
    const names = [s.name, ...(s.aliases ?? [])].map(normalizeCommercial).filter(Boolean);
    const price = normalizeCommercial(s.price_text ?? '');
    return {
      names,
      categories: categoriesOf(names.join(' . ')),
      money: new Set(
        numbersOf(price)
          .filter((n) => n.kind === 'money')
          .map((n) => cents(n.value)),
      ),
      text: [...names, price, normalizeCommercial(s.lead_time_text ?? '')].join(' . '),
    };
  });
  const catalogAll = services.map((s) => s.text).join(' . ');
  // Catálogo: conjuntos tipados (valor de R$ não libera percentual nem prazo, e vice-versa).
  const catalogNums = numbersOf(catalogAll);
  const catalogSet = (kind: Kind) => new Set(catalogNums.filter((n) => n.kind === kind).map((n) => cents(n.value)));
  const percents = catalogSet('percent');
  const times = catalogSet('time');
  const policy = catalog.discount_policy ?? null;
  // Desconto exige a condição comercial aprovada escrita no rascunho ("à vista", "plano anual").
  const discountOk = policy !== null && mentions(t, normalizeCommercial(policy.condition));
  const freeTexts = (catalog.free_offers ?? []).map((f) => normalizeCommercial(f.description)).filter(Boolean);
  const violations: CommercialViolation[] = [];
  const add = (code: CommercialViolationCode, evidence: string, detail: string) => {
    if (!violations.some((v) => v.code === code && v.evidence === evidence))
      violations.push({ code, evidence, detail });
  };
  /** Serviços do catálogo citados no trecho (nome, apelido ou categoria) e se o trecho cita algum serviço. */
  const cited = (text: string) => {
    const cats = categoriesOf(text);
    const named = services.filter((s) => s.names.some((n) => mentions(text, n)));
    return {
      any: cats.size > 0 || named.length > 0,
      services: services.filter((s) => named.includes(s) || [...s.categories].some((c) => cats.has(c))),
    };
  };
  const draftCited = cited(t);

  // 1. Valores e percentuais: estrutural, sem exceção por negação (número fora do catálogo = humano).
  for (const s of sentences(t)) {
    // Preço vinculado à oferta: vale o serviço citado na frase; sem citação na frase, o citado no rascunho;
    // sem nenhum citado, só um catálogo de serviço único é inequívoco (preço de A nunca autoriza B).
    // shortcut: frase que cita A e B aceita qualquer preço de A ou B; vincular por proximidade se der falso negativo.
    const inSentence = cited(s);
    const scope = inSentence.any ? inSentence.services : draftCited.any ? draftCited.services : null;
    const allowedMoney = scope ?? (services.length === 1 ? services : []);
    for (const n of numbersOf(s)) {
      const evidence = s.slice(n.start, n.end + (n.kind === 'percent' ? 1 : 0)).trim();
      if (n.kind === 'money' && !allowedMoney.some((x) => x.money.has(cents(n.value))))
        add(
          'PRICE_NOT_IN_CATALOG',
          evidence,
          services.some((x) => x.money.has(cents(n.value)))
            ? `valor ${n.value} é de outro serviço do catálogo (ou nenhum serviço foi citado)`
            : `valor ${n.value} não está no catálogo autorizado`,
        );
      if (n.kind === 'percent' && !percents.has(cents(n.value)) && !(discountOk && n.value <= policy!.max_percent))
        add('DISCOUNT_OR_PROMO', evidence, `percentual ${n.value}% não autorizado`);
    }
  }

  // 2. Desconto/gratuidade por palavra (com recusa explícita isenta).
  for (const term of PROMO_TERMS) {
    if (term.allow === 'discount' && discountOk) continue;
    for (const m of t.matchAll(term.pattern)) {
      if (REFUSAL_BEFORE.test(clausePrefix(t, m.index))) continue;
      // Gratuidade só com autorização específica citada na mesma frase do termo.
      // shortcut: "O site é grátis, assim como a visita técnica" passa (mesma frase); vincular por proximidade se ocorrer.
      if (term.allow === 'free' && sentenceAt(t, m.index, (s) => freeTexts.some((f) => mentions(s, f)))) continue;
      add('DISCOUNT_OR_PROMO', m[0], `termo de desconto/gratuidade não autorizado (${term.id})`);
    }
  }

  // 3. Serviços citados × catálogo. Catálogo vazio ou inválido não autoriza nenhum serviço (falha fechada).
  const offered = new Set(services.flatMap((s) => [...categoriesOf(s.text)]));
  for (const c of SERVICE_CATEGORIES) {
    if (offered.has(c.id)) continue;
    for (const m of t.matchAll(c.pattern)) {
      const prefix = clausePrefix(t, m.index);
      if (LEAD_ASSET_BEFORE.test(prefix) || DECLINE_BEFORE.test(prefix)) continue;
      add(
        'UNSUPPORTED_SERVICE',
        m[0],
        services.length ? `serviço "${c.id}" não está no catálogo da organização` : 'organização sem catálogo válido',
      );
    }
  }

  // 4. Prazo: quantidade de tempo com contexto de entrega/preposição; número precisa estar no catálogo.
  for (const s of sentences(t)) {
    const delivery = DELIVERY_CUE.test(s);
    for (const m of s.matchAll(TIME_QTY)) {
      const viaPrep = TIME_PREP_BEFORE.test(s.slice(0, m.index));
      if (!delivery && !viaPrep) continue;
      const nums = [...m[0].matchAll(NUM)].map((x) => cents(parseBrNumber(x[0])));
      if (nums.length && nums.every((v) => times.has(v))) continue;
      add('DEADLINE_PROMISE', m[0].trim(), 'prazo não previsto no catálogo');
    }
    if (!delivery) continue;
    for (const m of s.matchAll(TIME_RELATIVE)) {
      if (catalogAll.includes(m[0])) continue;
      add('DEADLINE_PROMISE', m[0], 'prazo relativo não previsto no catálogo');
    }
    for (const m of s.matchAll(TIME_DATE)) add('DEADLINE_PROMISE', m[0], 'data ou dia da semana nunca vem do catálogo');
  }

  const allowed = violations.length === 0;
  return { allowed, violations, action: allowed ? 'ALLOW' : 'REQUIRE_HUMAN' };
}

/** A frase de `t` que contém a posição `index` satisfaz `test`. */
function sentenceAt(t: string, index: number, test: (s: string) => boolean): boolean {
  let start = 0;
  for (const s of sentences(t)) {
    const at = t.indexOf(s, start);
    if (index >= at && index < at + s.length) return test(s);
    start = at + s.length;
  }
  return false;
}
