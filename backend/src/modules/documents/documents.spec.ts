import { readFileSync } from 'node:fs';
import * as path from 'node:path';

import { describe, expect, it } from 'vitest';

import { type ContractFields, contractClauses, missingForIssue, revisionsFrom } from './contract';
import { extractIncludes } from './includes';
import { formatBRL, installments, isRecurringPrice, parsePriceText, paymentLabel, totals } from './money';
import { formatDocNumber, yearIn } from './numbering';
import { type BrandData, renderContractPdf, renderProposalPdf } from './pdf';
import { checkProposalLines } from './proposal-rules';

const COMERCIAL = path.join(__dirname, '..', '..', '..', '..', 'docs', 'comercial');
const catalog = JSON.parse(readFileSync(path.join(COMERCIAL, 'catalogo-fareja.json'), 'utf8'));

describe('valores (centavos)', () => {
  it('lê preço do catálogo só quando há exatamente um valor', () => {
    expect(parsePriceText('R$ 897')).toBe(89_700);
    expect(parsePriceText('R$ 1.497')).toBe(149_700);
    expect(parsePriceText('R$ 89 por mês')).toBe(8_900);
    expect(parsePriceText('R$ 1.234,56')).toBe(123_456);
    expect(parsePriceText('R$ 1.500 ou 12x de R$ 125')).toBeNull();
    expect(parsePriceText('sob consulta')).toBeNull();
    expect(parsePriceText(null)).toBeNull();
  });

  it('total com desconto e parcelas que somam exatamente o total', () => {
    const t = totals(
      [
        { quantity: 1, unit_price_cents: 149_700 },
        { quantity: 1, unit_price_cents: 29_700 },
      ],
      10,
    );
    expect(t).toEqual({ subtotal_cents: 179_400, discount_cents: 17_940, total_cents: 161_460, monthly_cents: 0 });
    // mensalidade fica fora do total do projeto e do desconto
    expect(
      totals(
        [
          { quantity: 1, unit_price_cents: 149_700 },
          { quantity: 1, unit_price_cents: 8_900, recurring: true },
        ],
        0,
      ),
    ).toEqual({
      subtotal_cents: 149_700,
      discount_cents: 0,
      total_cents: 149_700,
      monthly_cents: 8_900,
    });
    expect(isRecurringPrice('R$ 89 por mês')).toBe(true);
    expect(isRecurringPrice('R$ 1.497')).toBe(false);
    for (const t of ['R$ 89/mês', 'R$ 89 ao mês', 'Mensal: R$ 89', 'R$ 89 de mensalidade', 'R$ 89 mensais'])
      expect(isRecurringPrice(t)).toBe(true);
    for (const t of ['R$ 1.497 sem mensalidade', 'R$ 600 por semestre', 'R$ 1.497 (mesmo valor à vista)'])
      expect(isRecurringPrice(t)).toBe(false);
    for (const n of [2, 3, 7, 12]) {
      const parts = installments(100_000, { method: 'PARCELADO', installments: n });
      expect(parts).toHaveLength(n);
      expect(parts.reduce((s, p) => s + p.amount_cents, 0)).toBe(100_000);
    }
    expect(installments(100_000, { method: 'PARCELADO', installments: 3 }).map((p) => p.amount_cents)).toEqual([
      33_334, 33_333, 33_333,
    ]);
    const es = installments(149_700, { method: 'ENTRADA_SALDO', entry_percent: 50 });
    expect(es.map((p) => p.amount_cents)).toEqual([74_850, 74_850]);
    expect(installments(89_700, { method: 'A_VISTA' })).toEqual([{ label: 'À vista', amount_cents: 89_700 }]);
  });

  it('rótulos em pt-BR', () => {
    expect(formatBRL(149_700)).toBe('R$ 1.497,00');
    expect(paymentLabel(149_700, { method: 'ENTRADA_SALDO', entry_percent: 50 })).toBe(
      '50% de entrada e 50% na entrega',
    );
    expect(paymentLabel(149_700, { method: 'PARCELADO', installments: 3 })).toBe('3x de R$ 499,00');
  });
});

describe('validação contra o catálogo', () => {
  const policy = { max_percent: 10, condition: 'pagamento à vista' };
  it('serviço precisa existir e preço precisa ser o do catálogo', () => {
    expect(checkProposalLines(catalog, [{ service_id: 'landing-page', unit_price_cents: 89_700 }], 0)).toBeNull();
    expect(checkProposalLines(catalog, [{ service_id: 'nao-existe', unit_price_cents: 1 }], 0)?.code).toBe(
      'CATALOG_SERVICE_UNKNOWN',
    );
    expect(checkProposalLines(catalog, [{ service_id: 'landing-page', unit_price_cents: 50_000 }], 0)?.code).toBe(
      'PRICE_NOT_IN_CATALOG',
    );
    // item livre: preço digitado por humano
    expect(checkProposalLines(catalog, [{ service_id: null, unit_price_cents: 12_345 }], 0)).toBeNull();
  });
  it('desconto só dentro da política do catálogo', () => {
    expect(checkProposalLines(catalog, [], 5)?.code).toBe('DISCOUNT_NOT_ALLOWED');
    const withPolicy = { ...catalog, discount_policy: policy };
    expect(checkProposalLines(withPolicy, [], 10)).toBeNull();
    expect(checkProposalLines(withPolicy, [], 10.5)?.code).toBe('DISCOUNT_NOT_ALLOWED');
  });
});

describe('numeração', () => {
  it('formato PROP-AAAA-NNNN e ano no fuso da organização', () => {
    expect(formatDocNumber('PROP', 2026, 1)).toBe('PROP-2026-0001');
    expect(formatDocNumber('CONT', 2026, 12_345)).toBe('CONT-2026-12345');
    // 31/12 23h em São Paulo = 01/01 02h UTC: ainda é 2026 para a organização
    expect(yearIn(new Date('2027-01-01T02:00:00Z'))).toBe(2026);
  });
});

describe('"o que inclui" a partir de pacotes.md', () => {
  it('casa as seções com os serviços do catálogo', () => {
    const md = readFileSync(path.join(COMERCIAL, 'pacotes.md'), 'utf8');
    const inc = extractIncludes(md, catalog.services);
    expect(Object.keys(inc).sort()).toEqual(
      ['google-meu-negocio', 'landing-page', 'manutencao-mensal', 'site-completo', 'site-profissional'].sort(),
    );
    expect(inc['landing-page']).toContain('Botão fixo de WhatsApp com mensagem pronta.');
    expect(inc['site-profissional']!.some((i) => i.includes('3 rodadas de revisão'))).toBe(true);
    expect(revisionsFrom(inc['site-profissional']!)).toBe(3);
    expect(revisionsFrom(inc['landing-page']!)).toBe(2);
  });
});

const brand: BrandData = {
  legal_name: 'VK Software Ltda (fictícia)',
  trade_name: 'VK Software',
  tax_id: '12345678000195',
  city: 'São José do Rio Preto',
  state: 'SP',
  email: 'contato@vk.exemplo',
  whatsapp: '(17) 99999-0000',
  website: 'https://vk.exemplo',
  pix_key: 'contato@vk.exemplo',
  primary_color: '#1F6F5C',
  logo: null,
};

/** Texto do PDF sem compressão: a fonte embutida mapeia glifos → Unicode (ToUnicode) com ç/ã/é. */
const pdfText = (b: Buffer) => b.toString('latin1');
const hasGlyphs = (b: Buffer, ...cps: number[]) =>
  cps.every((cp) => new RegExp(cp.toString(16).padStart(4, '0'), 'i').test(pdfText(b)));

describe('PDF', () => {
  it('proposta: PDF válido, não vazio, com acentos e logo PNG', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const buf = await renderProposalPdf(
      {
        number: 'PROP-2026-0001',
        issued_at: new Date('2026-11-19T12:00:00Z'),
        valid_until: new Date('2026-12-04T12:00:00Z'),
        title: 'Proposta — Padaria São João',
        client: { name: 'Padaria São João', contact_name: 'Joana', phone: null, email: null },
        lines: [
          {
            description: 'Site Profissional (até 5 páginas)',
            includes: ['Configuração de SEO local', 'Integração com Instagram'],
            lead_time_text: '10 dias úteis após receber o material',
            quantity: 1,
            unit_price_cents: 149_700,
          },
        ],
        discount_percent: 0,
        discount_condition: null,
        subtotal_cents: 149_700,
        discount_cents: 0,
        total_cents: 149_700,
        monthly_cents: 0,
        payment: { method: 'ENTRADA_SALDO', entry_percent: 50 },
        installments: installments(149_700, { method: 'ENTRADA_SALDO', entry_percent: 50 }),
        payment_label: '50% de entrada e 50% na entrega',
        notes: 'Inclui adequação à LGPD básica.',
      },
      { ...brand, logo: { mime: 'image/png', data: png } },
      { compress: false },
    );
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(5_000);
    // ç ã ú é ê
    expect(hasGlyphs(buf, 0xe7, 0xe3, 0xfa, 0xe9)).toBe(true);
    expect(pdfText(buf)).toMatch(/\/Subtype \/Image/);
  });

  it('contrato: tem o aviso de MODELO e todas as cláusulas', async () => {
    const fields: ContractFields = {
      contractor: {
        name: 'VK Software',
        tax_id: '12345678000195',
        address: null,
        city: 'São José do Rio Preto',
        state: 'SP',
        email: null,
        phone: null,
        representative: null,
      },
      client: {
        name: 'Padaria São João',
        tax_id: null,
        address: null,
        city: null,
        state: null,
        email: null,
        phone: null,
        representative: null,
      },
      object: 'criação de Site Profissional (até 5 páginas)',
      scope: ['Até 5 páginas', '3 rodadas de revisão'],
      lead_time_text: '10 dias úteis',
      revisions: 3,
      maintenance_text: null,
      forum_city: 'São José do Rio Preto',
      forum_state: 'SP',
      extra_clauses: null,
      proposal_number: 'PROP-2026-0001',
      total_cents: 149_700,
      payment: { method: 'PARCELADO', installments: 3 },
      installments: installments(149_700, { method: 'PARCELADO', installments: 3 }),
      payment_label: '3x de R$ 499,00',
      pix_key: null,
    };
    expect(missingForIssue(fields)).toEqual([]);
    expect(missingForIssue({ ...fields, forum_city: '', client: { ...fields.client, name: '' } })).toEqual([
      'client.name',
      'forum_city',
    ]);
    const titles = contractClauses(fields).map((c) => c.title);
    for (const t of [
      'Das partes',
      'Do objeto',
      'Do prazo',
      'Do valor e da forma de pagamento',
      'Das revisões',
      'Da propriedade',
      'Da hospedagem e da manutenção',
      'Do cancelamento',
      'Da proteção de dados (LGPD)',
      'Do foro',
    ])
      expect(titles).toContain(t);
    const buf = await renderContractPdf(
      { number: 'CONT-2026-0001', version: 1, issued_at: new Date(), fields },
      brand,
      {
        compress: false,
      },
    );
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(hasGlyphs(buf, 0xe7, 0xe3, 0x2014)).toBe(true);
    // o pdfmake muta arrays de `ul`: os campos guardados no banco continuam texto puro
    expect(fields.scope).toEqual(['Até 5 páginas', '3 rodadas de revisão']);
    // compressão padrão continua gerando PDF legível
    const packed = await renderContractPdf(
      { number: 'CONT-2026-0001', version: 0, issued_at: new Date(), fields },
      brand,
    );
    expect(packed.length).toBeLessThan(buf.length);
  });
});
