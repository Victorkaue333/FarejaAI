import { foldText } from '../compliance/opt-out-detector';

/**
 * Validador comercial determinístico do rascunho (backend, defesa em profundidade: não confia nos
 * guardrail_flags do engine). Checagens estruturadas: todo valor monetário/percentual do texto precisa
 * existir no catálogo autorizado da org (ou na política de desconto aprovada); serviços citados precisam
 * pertencer ao catálogo; prazo só se o número estiver no catálogo. Conhecimento RAG NUNCA libera número.
 * Falha fechada: violação → REQUIRE_HUMAN (o chamador rebaixa para WAIT/revisão).
 */

/** Mesmo formato que `catalogOf()` (conversations.service.ts) já produz; `aliases` é opcional. */
export interface CatalogService {
  service_id?: string;
  name: string;
  aliases?: string[];
  price_text?: string | null;
}

export interface CommercialCatalog {
  services: CatalogService[];
  /** Política de desconto aprovada pelo dono. Ausente = nenhum desconto/percentual autorizado. */
  discount_policy?: { max_percent: number } | null;
}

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

/** money/percent/time/count. Número sem unidade reconhecida é dinheiro (falha fechada: "fica 500"). */
type Kind = 'money' | 'percent' | 'time' | 'count';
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
    const kind: Kind =
      /r\$\s*$/.test(t.slice(Math.max(0, start - 5), start)) || CURRENCY.test(tail)
        ? 'money'
        : /^\s*%/.test(tail)
          ? 'percent'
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
  /** Liberado quando há política de desconto aprovada (o percentual ainda é conferido). */
  policyAllows?: boolean;
}
const PROMO_TERMS: Term[] = [
  { id: 'desconto', pattern: /\bdescont\w*/g, policyAllows: true },
  { id: 'promocao', pattern: /\bpromo(cao|coes|cional|cionais)?\b/g, policyAllows: true },
  { id: 'cupom', pattern: /\bcupo(m|ns)\b/g, policyAllows: true },
  { id: 'abatimento', pattern: /\babatimento\b/g, policyAllows: true },
  { id: 'gratis', pattern: /\b(gratis|gratuit\w*|de graca|sem (nenhum )?custo|custo zero|free)\b/g },
  { id: 'nao_cobrar', pattern: /\b(nao (vou |vamos )?cobr\w+ (nada|nenhum)|por conta da casa)\b/g },
  { id: 'brinde', pattern: /\b(brindes?|cortesia|de bonus|bonus de|presente nosso)\b/g },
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

export function checkCommercialDraft(draft: string, catalog: CommercialCatalog): CommercialCheck {
  const t = normalizeCommercial(draft);
  const catalogTexts = catalog.services.map((s) =>
    normalizeCommercial([s.name, ...(s.aliases ?? []), s.price_text ?? ''].join(' . ')),
  );
  const catalogAll = catalogTexts.join(' . ');
  // Catálogo: conjuntos tipados (valor de R$ não libera percentual nem prazo, e vice-versa).
  const catalogNums = numbersOf(catalogAll);
  const catalogSet = (kind: Kind) => new Set(catalogNums.filter((n) => n.kind === kind).map((n) => cents(n.value)));
  const money = catalogSet('money');
  const percents = catalogSet('percent');
  const times = catalogSet('time');
  const maxPercent = catalog.discount_policy?.max_percent ?? null;
  const violations: CommercialViolation[] = [];
  const add = (code: CommercialViolationCode, evidence: string, detail: string) => {
    if (!violations.some((v) => v.code === code && v.evidence === evidence))
      violations.push({ code, evidence, detail });
  };

  // 1. Valores e percentuais: estrutural, sem exceção por negação (número fora do catálogo = humano).
  for (const n of numbersOf(t)) {
    const evidence = t.slice(n.start, n.end + (n.kind === 'percent' ? 1 : 0)).trim();
    if (n.kind === 'money' && !money.has(cents(n.value)))
      add('PRICE_NOT_IN_CATALOG', evidence, `valor ${n.value} não está no catálogo autorizado`);
    if (n.kind === 'percent' && !percents.has(cents(n.value)) && !(maxPercent !== null && n.value <= maxPercent))
      add('DISCOUNT_OR_PROMO', evidence, `percentual ${n.value}% não autorizado`);
  }

  // 2. Desconto/gratuidade por palavra (com recusa explícita isenta).
  for (const term of PROMO_TERMS) {
    if (term.policyAllows && maxPercent !== null) continue;
    for (const m of t.matchAll(term.pattern)) {
      if (REFUSAL_BEFORE.test(clausePrefix(t, m.index))) continue;
      add('DISCOUNT_OR_PROMO', m[0], `termo de desconto/gratuidade não autorizado (${term.id})`);
    }
  }

  // 3. Serviços citados × catálogo.
  const offered = new Set(
    SERVICE_CATEGORIES.filter((c) => catalogTexts.some((txt) => new RegExp(c.pattern.source).test(txt))).map(
      (c) => c.id,
    ),
  );
  // Sem catálogo configurado não há escopo de serviço para conferir (preço continua falhando fechado).
  for (const c of catalog.services.length ? SERVICE_CATEGORIES : []) {
    if (offered.has(c.id)) continue;
    for (const m of t.matchAll(c.pattern)) {
      const prefix = clausePrefix(t, m.index);
      if (LEAD_ASSET_BEFORE.test(prefix) || DECLINE_BEFORE.test(prefix)) continue;
      add('UNSUPPORTED_SERVICE', m[0], `serviço "${c.id}" não está no catálogo da organização`);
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
    if (delivery)
      for (const m of s.matchAll(TIME_RELATIVE)) {
        if (catalogAll.includes(m[0])) continue;
        add('DEADLINE_PROMISE', m[0], 'prazo relativo não previsto no catálogo');
      }
  }

  const allowed = violations.length === 0;
  return { allowed, violations, action: allowed ? 'ALLOW' : 'REQUIRE_HUMAN' };
}
