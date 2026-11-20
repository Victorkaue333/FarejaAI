import { createRequire } from 'node:module';
import * as path from 'node:path';

import pdfmake from 'pdfmake';

import { CONTRACT_DISCLAIMER, type ContractFields, contractClauses, formatTaxId } from './contract';
import { formatBRL, type Payment } from './money';

/**
 * PDF A4 no backend com pdfmake (pdfkit, sem navegador). Fonte Roboto embutida no pacote: acentuação
 * pt-BR completa. Nenhum recurso externo: URL e disco bloqueados, exceto as fontes do próprio pdfmake.
 */
const FONT_DIR = path.join(path.dirname(createRequire(__filename).resolve('pdfmake/package.json')), 'fonts', 'Roboto');
pdfmake.setFonts({
  Roboto: {
    normal: path.join(FONT_DIR, 'Roboto-Regular.ttf'),
    bold: path.join(FONT_DIR, 'Roboto-Medium.ttf'),
    italics: path.join(FONT_DIR, 'Roboto-Italic.ttf'),
    bolditalics: path.join(FONT_DIR, 'Roboto-MediumItalic.ttf'),
  },
});
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((p) => path.resolve(p).startsWith(FONT_DIR));

export interface BrandData {
  legal_name: string | null;
  trade_name: string | null;
  tax_id: string | null;
  city: string | null;
  state: string | null;
  email: string | null;
  whatsapp: string | null;
  website: string | null;
  pix_key: string | null;
  primary_color: string;
  logo: { mime: string; data: Buffer } | null;
}

export interface ProposalPdfData {
  number: string;
  issued_at: Date;
  valid_until: Date;
  title: string;
  client: { name: string; contact_name: string | null; phone: string | null; email: string | null };
  lines: {
    description: string;
    includes: string[];
    lead_time_text: string | null;
    quantity: number;
    unit_price_cents: number;
    recurring?: boolean;
  }[];
  discount_percent: number;
  discount_condition: string | null;
  subtotal_cents: number;
  discount_cents: number;
  total_cents: number;
  monthly_cents: number;
  payment: Payment;
  installments: { label: string; amount_cents: number }[];
  payment_label: string;
  notes: string | null;
}

const DATE = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' });
export const formatDate = (d: Date) => DATE.format(d);

/** Texto do cabeçalho legível sobre a cor principal (luminância relativa). */
const onColor = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!) > 0.45 ? '#111111' : '#FFFFFF';
};

const issuerName = (b: BrandData) => b.trade_name || b.legal_name || 'Empresa (configure a marca)';

function header(b: BrandData, docTitle: string, number: string) {
  const contact = [
    b.trade_name && b.legal_name && b.legal_name !== b.trade_name ? b.legal_name : null,
    formatTaxId(b.tax_id),
    [b.city, b.state].filter(Boolean).join('/') || null,
    b.email,
    b.whatsapp && `WhatsApp ${b.whatsapp}`,
    b.website,
  ].filter(Boolean);
  const logo = b.logo
    ? { image: `data:${b.logo.mime};base64,${b.logo.data.toString('base64')}`, fit: [120, 56], width: 120 }
    : { text: '', width: 0 };
  return [
    {
      columns: [
        logo,
        {
          width: '*',
          stack: [
            { text: issuerName(b), bold: true, fontSize: 13 },
            ...contact.map((t) => ({ text: t, fontSize: 8, color: '#555555' })),
          ],
          alignment: 'right',
        },
      ],
      columnGap: 12,
    },
    { canvas: [{ type: 'rect', x: 0, y: 8, w: 515, h: 3, color: b.primary_color }], margin: [0, 0, 0, 14] },
    {
      columns: [
        { text: docTitle, width: '*', fontSize: 18, bold: true, color: b.primary_color },
        { text: number, width: 'auto', alignment: 'right', fontSize: 11, bold: true, margin: [0, 5, 0, 0] },
      ],
    },
  ];
}

const footer = (left: string) => (page: number, pages: number) => ({
  columns: [
    { text: left, fontSize: 7, color: '#777777' },
    { text: `Página ${page} de ${pages}`, alignment: 'right', fontSize: 7, color: '#777777' },
  ],
  margin: [40, 10, 40, 0],
});

const sectionTitle = (text: string, color: string) => ({
  text,
  bold: true,
  fontSize: 11,
  color,
  margin: [0, 14, 0, 4],
});

// O pdfmake troca os itens de `ul` por objetos de layout (muta o array): sempre passe cópias.
const render = (doc: object) =>
  pdfmake
    .createPdf({
      pageSize: 'A4',
      pageMargins: [40, 40, 40, 50],
      defaultStyle: { font: 'Roboto', fontSize: 9.5, lineHeight: 1.25 },
      ...doc,
    })
    .getBuffer();

export function renderProposalPdf(p: ProposalPdfData, b: BrandData, opts: { compress?: boolean } = {}) {
  const head = onColor(b.primary_color);
  const rows = p.lines.map((l) => [
    {
      stack: [
        { text: l.description, bold: true },
        ...(l.includes.length ? [{ ul: [...l.includes], fontSize: 8.5, color: '#333333', margin: [0, 3, 0, 0] }] : []),
      ],
    },
    { text: l.lead_time_text ?? '—', fontSize: 8.5 },
    { text: String(l.quantity), alignment: 'center' },
    { text: `${formatBRL(l.quantity * l.unit_price_cents)}${l.recurring ? '/mês' : ''}`, alignment: 'right' },
  ]);
  const totalRows: object[][] = [[{ text: 'Subtotal' }, { text: formatBRL(p.subtotal_cents), alignment: 'right' }]];
  if (p.discount_cents > 0)
    totalRows.push([
      { text: `Desconto (${p.discount_percent}%${p.discount_condition ? ` — ${p.discount_condition}` : ''})` },
      { text: `- ${formatBRL(p.discount_cents)}`, alignment: 'right' },
    ]);
  totalRows.push([
    { text: 'Total', bold: true, fontSize: 12 },
    { text: formatBRL(p.total_cents), bold: true, fontSize: 12, alignment: 'right' },
  ]);
  if (p.monthly_cents > 0)
    totalRows.push([
      { text: 'Mensalidade (a partir da publicação)' },
      { text: `${formatBRL(p.monthly_cents)}/mês`, alignment: 'right' },
    ]);
  const client = [
    p.client.name,
    p.client.contact_name && `A/C ${p.client.contact_name}`,
    p.client.phone,
    p.client.email,
  ].filter(Boolean);

  return render({
    compress: opts.compress ?? true,
    info: { title: `${p.number} — ${p.title}`, author: issuerName(b) },
    footer: footer(`${p.number} · Proposta válida até ${formatDate(p.valid_until)}`),
    content: [
      ...header(b, 'Proposta comercial', p.number),
      { text: p.title, fontSize: 11, margin: [0, 2, 0, 0] },
      {
        columns: [
          {
            stack: [
              { text: 'Para', bold: true, fontSize: 8, color: '#777777' },
              ...client.map((t, i) => ({ text: t, bold: i === 0 })),
            ],
          },
          {
            stack: [
              { text: `Emitida em ${formatDate(p.issued_at)}`, alignment: 'right' },
              { text: `Válida até ${formatDate(p.valid_until)}`, alignment: 'right', bold: true },
            ],
          },
        ],
        margin: [0, 12, 0, 6],
      },
      sectionTitle('Serviços', b.primary_color),
      {
        table: {
          headerRows: 1,
          widths: ['*', 90, 28, 72],
          body: [
            ['Serviço e o que inclui', 'Prazo', 'Qtd.', 'Valor'].map((t, i) => ({
              text: t,
              bold: true,
              color: head,
              fillColor: b.primary_color,
              alignment: i >= 2 ? (i === 2 ? 'center' : 'right') : 'left',
            })),
            ...rows,
          ],
        },
        layout: { hLineColor: () => '#DDDDDD', vLineWidth: () => 0, paddingTop: () => 5, paddingBottom: () => 5 },
      },
      { table: { widths: ['*', 100], body: totalRows }, layout: 'noBorders', margin: [220, 8, 0, 0] },
      sectionTitle('Forma de pagamento', b.primary_color),
      { text: p.payment_label },
      ...(p.installments.length > 1
        ? [{ ul: p.installments.map((i) => `${i.label}: ${formatBRL(i.amount_cents)}`), margin: [0, 3, 0, 0] }]
        : []),
      ...(b.pix_key ? [{ text: `Pix: ${b.pix_key}`, margin: [0, 3, 0, 0] }] : []),
      {
        text: 'Prazos contados a partir do recebimento do material (textos, logotipo, fotos e informações).',
        fontSize: 8,
        color: '#555555',
        margin: [0, 6, 0, 0],
      },
      // título e texto juntos: nunca título sozinho no pé da página
      ...(p.notes
        ? [{ stack: [sectionTitle('Observações', b.primary_color), { text: p.notes }], unbreakable: true }]
        : []),
      {
        text: `Para aprovar, basta responder a esta proposta. Depois do aceite, enviamos o contrato de prestação de serviços.`,
        margin: [0, 18, 0, 0],
        italics: true,
        color: '#444444',
      },
    ],
  });
}

export function renderContractPdf(
  c: { number: string; version: number; issued_at: Date; fields: ContractFields },
  b: BrandData,
  opts: { compress?: boolean } = {},
) {
  const draft = c.version === 0;
  const clauses = contractClauses(c.fields);
  const sign = (role: string, name: string) => ({
    stack: [
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 220, y2: 0, lineWidth: 0.7 }], margin: [0, 36, 0, 4] },
      { text: name, bold: true },
      { text: role, fontSize: 8, color: '#555555' },
    ],
  });
  return render({
    compress: opts.compress ?? true,
    info: { title: `${c.number} — Contrato de prestação de serviços`, author: issuerName(b) },
    ...(draft ? { watermark: { text: 'RASCUNHO', color: '#999999', opacity: 0.15, bold: true } } : {}),
    footer: footer(
      `${c.number} · ${draft ? 'rascunho (não emitido)' : `versão ${c.version}`} · ${CONTRACT_DISCLAIMER}`,
    ),
    content: [
      {
        text: CONTRACT_DISCLAIMER,
        bold: true,
        color: '#8A1C1C',
        fillColor: '#FCEAEA',
        alignment: 'center',
        margin: [0, 0, 0, 10],
      },
      ...header(b, 'Contrato de prestação de serviços', c.number),
      {
        text: draft
          ? 'Rascunho para conferência — ainda não emitido.'
          : `Versão ${c.version} emitida em ${formatDate(c.issued_at)}`,
        fontSize: 8.5,
        color: '#555555',
        margin: [0, 2, 0, 6],
      },
      ...clauses.flatMap((cl, i) => [
        sectionTitle(`Cláusula ${i + 1}ª — ${cl.title}`, b.primary_color),
        ...cl.paragraphs.map((t) => ({ text: t, margin: [0, 0, 0, 4] })),
        ...(cl.list?.length ? [{ ul: [...cl.list], margin: [8, 0, 0, 4] }] : []),
      ]),
      {
        text: `${c.fields.contractor.city || c.fields.forum_city}, ${formatDate(c.issued_at)}.`,
        margin: [0, 18, 0, 0],
      },
      {
        columns: [sign('CONTRATADO', c.fields.contractor.name), sign('CONTRATANTE', c.fields.client.name)],
        columnGap: 40,
        unbreakable: true,
      },
    ],
  });
}

/** Confere se o pdfmake desenha o logo (PNG/JPEG corrompido falha aqui, no upload). */
export const renderLogoProbe = (logo: { mime: string; data: Buffer }) =>
  render({ content: [{ image: `data:${logo.mime};base64,${logo.data.toString('base64')}`, fit: [40, 40] }] });
