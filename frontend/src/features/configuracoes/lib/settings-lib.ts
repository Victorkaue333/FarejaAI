import qrcode from 'qrcode-generator';
import { z } from 'zod';
import type { CommercialCatalog } from '../api/configuracoes';

/**
 * Matriz do QR como um único path SVG (1 unidade = 1 módulo), gerada no navegador a partir da string do
 * gateway: a credencial nunca vai para serviço externo nem vira arquivo. Nível M: folga de leitura na tela.
 */
export function qrMatrixPath(text: string): { size: number; path: string } {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  let path = '';
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) if (qr.isDark(r, c)) path += `M${c} ${r}h1v1h-1z`;
  return { size, path };
}

/** "ABCD1234" → "ABCD-1234", como o WhatsApp mostra; outros formatos ficam como vieram. */
export const formatPairingCode = (code: string) =>
  /^[A-Z0-9]{8}$/i.test(code)
    ? `${code.slice(0, 4)}-${code.slice(4)}`.toUpperCase()
    : code.toUpperCase();

/**
 * "+55 (11) 98765-4321" → "+5511987654321". Sem o "+" digitado devolve só os dígitos, que falham no E.164:
 * "11 98765-4321" não pode virar "+1198…" (DDI 1, outro país).
 */
export const normalizePhone = (raw: string) => {
  const digits = raw.replace(/\D/g, '');
  return raw.trim().startsWith('+') && digits ? `+${digits}` : digits;
};
export const E164 = /^\+[1-9]\d{7,14}$/;

export const NameSchema = z
  .string()
  .trim()
  .min(2, 'Use pelo menos 2 caracteres.')
  .max(120, 'Use até 120 caracteres.');

export const WebsiteSchema = z
  .string()
  .trim()
  .max(2048, 'Endereço longo demais.')
  .refine(
    (v) => v === '' || /^https?:\/\/[^\s]+\.[^\s]+/.test(v),
    'Informe o endereço completo, com https://.',
  );

// Espelho de docs/contracts/schemas/CommercialCatalog.schema.json (o backend revalida com o mesmo formato).
const text = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .min(min, `${label}: mínimo de ${min} caractere${min > 1 ? 's' : ''}.`)
    .max(max, `${label}: máximo de ${max} caracteres.`);
const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label}: máximo de ${max} caracteres.`)
    .transform((v) => (v === '' ? null : v));

export const CatalogSchema = z.object({
  version: z.literal(2),
  services: z
    .array(
      z.object({
        service_id: text(1, 64, 'Identificador'),
        name: text(1, 120, 'Nome do serviço'),
        aliases: z.array(text(2, 60, 'Apelido')).max(10, 'No máximo 10 apelidos por serviço.'),
        price_text: optionalText(200, 'Preço'),
        lead_time_text: optionalText(120, 'Prazo'),
      }),
    )
    .max(50, 'No máximo 50 serviços.')
    .refine(
      (a) => new Set(a.map((s) => s.service_id.trim())).size === a.length,
      'Identificador repetido.',
    ),
  discount_policy: z
    .object({
      max_percent: z
        .number('Teto: informe um número.')
        .gt(0, 'Teto: maior que 0.')
        .max(100, 'Teto: até 100.'),
      condition: text(3, 200, 'Condição do desconto'),
    })
    .nullable(),
  free_offers: z
    .array(z.object({ description: text(3, 120, 'Gratuidade') }))
    .max(20, 'No máximo 20 gratuidades.'),
});

/** Primeira mensagem de erro de um safeParse, para mostrar perto do botão salvar. */
export const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? 'Dados inválidos.';

/** Rascunho da tela → corpo do PUT (sem revision: o servidor incrementa). */
export function toCatalogBody(c: z.output<typeof CatalogSchema>): CommercialCatalog {
  return {
    version: 2,
    services: c.services.map((s) => ({
      ...s,
      aliases: s.aliases.length ? s.aliases : undefined,
    })),
    discount_policy: c.discount_policy,
    free_offers: c.free_offers,
  };
}

/** Identificador estável a partir do nome ("Site institucional" → "site-institucional"). */
export const slugify = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
