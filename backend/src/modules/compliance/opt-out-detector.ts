import {
  COMMAND_TOKENS,
  OPT_OUT_GUARDS,
  OPT_OUT_MESSAGE_CAPS,
  OPT_OUT_RULES,
  type OptOutVerdict,
  POLITENESS_TOKENS,
  SOFT_COMMAND_TOKENS,
  TOKEN_ALIASES,
} from './opt-out-rules';

export type { OptOutVerdict } from './opt-out-rules';

/**
 * Detector determinístico de pedido de opt-out (independente do AI Engine/RAG).
 * OPT_OUT = pedido explícito (o chamador cria supressão); POSSIBLE_OPT_OUT = revisão humana, sem
 * supressão automática; NONE = nada. `normalized` é para teste/depuração: não registrar em log
 * (é o texto do contato); persistir só `matched_rule`.
 */
export interface OptOutDetection {
  verdict: OptOutVerdict;
  matched_rule: string | null;
  normalized: string;
}

/** Texto do contato é ilimitado na origem: limita o custo olhando só começo e fim (onde vai o pedido). */
const MAX_INPUT = 4000;
const BOUNDARY = '|';

/** NFKC + minúsculas + sem acentos + sem caracteres invisíveis (formato Cf). */
export function foldText(text: string): string {
  const capped = text.length > MAX_INPUT ? `${text.slice(0, MAX_INPUT / 2)}\n${text.slice(-MAX_INPUT / 2)}` : text;
  return capped
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\p{Cf}/gu, '');
}

export function normalizeForOptOut(text: string): string {
  const s = foldText(text)
    .replace(/\+/g, ' mais ')
    .replace(/[.,;!?¿¡\n\r\p{Zl}\p{Zp}]+/gu, ` ${BOUNDARY} `)
    .replace(/[^\p{L}\p{N}|]+/gu, ' ') // emojis, símbolos e o resto da pontuação
    .replace(/(\p{L})\1{2,}/gu, '$1'); // "paaaare" → "pare" (preserva rr/ss)
  const tokens = s
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((t) => (TOKEN_ALIASES[t] ?? t).split(' '));
  // Fronteiras repetidas/nas pontas não carregam informação.
  const out: string[] = [];
  for (const t of tokens) if (t !== BOUNDARY || (out.length && out.at(-1) !== BOUNDARY)) out.push(t);
  if (out.at(-1) === BOUNDARY) out.pop();
  return out.join(' ');
}

const RANK: Record<OptOutVerdict, number> = { NONE: 0, POSSIBLE_OPT_OUT: 1, OPT_OUT: 2 };

function wholeMessageCommand(normalized: string): OptOutDetection | null {
  const words = normalized.split(' ').filter((t) => t !== BOUNDARY && !POLITENESS_TOKENS.has(t));
  if (!words.length) return null;
  const isStop = (w: string) => /^stop+$/.test(w);
  if (!words.every((w) => isStop(w) || COMMAND_TOKENS.has(w) || SOFT_COMMAND_TOKENS.has(w))) return null;
  const strong = words.some((w) => isStop(w) || COMMAND_TOKENS.has(w));
  return {
    verdict: strong ? 'OPT_OUT' : 'POSSIBLE_OPT_OUT',
    matched_rule: strong ? 'command.whole_message' : 'command.soft_whole_message',
    normalized,
  };
}

export function detectOptOut(text: string): OptOutDetection {
  const normalized = normalizeForOptOut(text);
  const command = wholeMessageCommand(normalized);
  if (command) return command;

  let best: OptOutDetection = { verdict: 'NONE', matched_rule: null, normalized };
  for (const clause of normalized.split(` ${BOUNDARY} `)) {
    const guard = OPT_OUT_GUARDS.find((g) => g.pattern.test(clause));
    if (guard?.verdict === 'NONE') continue;
    const rule = OPT_OUT_RULES.find((r) => r.pattern.test(clause));
    if (!rule) continue;
    const capped = guard && rule.verdict === 'OPT_OUT';
    const verdict: OptOutVerdict = capped ? 'POSSIBLE_OPT_OUT' : rule.verdict;
    if (RANK[verdict] > RANK[best.verdict])
      best = { verdict, matched_rule: capped ? `${rule.id}+${guard.id}` : rule.id, normalized };
    if (best.verdict === 'OPT_OUT') break;
  }
  const cap = best.verdict === 'OPT_OUT' && OPT_OUT_MESSAGE_CAPS.find((c) => c.pattern.test(normalized));
  return cap ? { verdict: 'POSSIBLE_OPT_OUT', matched_rule: `${best.matched_rule}+${cap.id}`, normalized } : best;
}
