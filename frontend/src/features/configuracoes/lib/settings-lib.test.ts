import { describe, expect, it } from 'vitest';
import {
  CatalogSchema,
  E164,
  formatPairingCode,
  normalizePhone,
  qrMatrixPath,
  slugify,
  toCatalogBody,
  WebsiteSchema,
} from './settings-lib';

describe('qrMatrixPath', () => {
  it('é determinístico, tem o padrão localizador no canto e muda com o conteúdo', () => {
    const value = '2@AbCdEf0123456789,NoiseKeyBase64==,IdentityKeyBase64==,AdvSecretBase64==';
    const a = qrMatrixPath(value);
    expect(a).toEqual(qrMatrixPath(value));
    expect(a.size).toBeGreaterThanOrEqual(21);
    expect((a.size - 17) % 4).toBe(0); // tamanho válido de QR: 17 + 4·versão
    // Localizador 7×7: linha superior escura de (0,0) a (6,0).
    for (let c = 0; c < 7; c++) expect(a.path).toContain(`M${c} 0h1v1h-1z`);
    expect(qrMatrixPath(value + 'x').path).not.toBe(a.path);
  });
});

describe('formatação e validação', () => {
  it('código de pareamento em dois blocos; telefone normalizado para E.164', () => {
    expect(formatPairingCode('abcd1234')).toBe('ABCD-1234');
    expect(formatPairingCode('ABCD-1234')).toBe('ABCD-1234');
    expect(normalizePhone('+55 (11) 98765-4321')).toBe('+5511987654321');
    expect(E164.test('+5511987654321')).toBe(true);
    expect(E164.test(normalizePhone('11 9876'))).toBe(false);
    expect(E164.test(normalizePhone('11 98765-4321'))).toBe(false); // sem DDI: não vira +1…
    expect(E164.test('+0511987654321')).toBe(false);
  });

  it('site: vazio apaga; só http/https com domínio', () => {
    expect(WebsiteSchema.safeParse('').success).toBe(true);
    expect(WebsiteSchema.safeParse('https://padaria.test').success).toBe(true);
    for (const v of ['padaria.test', 'javascript:alert(1)', 'ftp://x.test', 'https://semponto'])
      expect(WebsiteSchema.safeParse(v).success).toBe(false);
  });

  it('slug do serviço a partir do nome', () => {
    expect(slugify('Site Institucional — Básico')).toBe('site-institucional-basico');
  });
});

describe('CatalogSchema (espelho de CommercialCatalog.schema.json)', () => {
  const base = {
    version: 2 as const,
    services: [
      {
        service_id: 'site',
        name: 'Site',
        aliases: ['site'],
        price_text: '',
        lead_time_text: ' 15 dias ',
      },
    ],
    discount_policy: null,
    free_offers: [],
  };
  it('vazios viram null, aliases vazios somem do corpo', () => {
    const r = CatalogSchema.parse({ ...base, services: [{ ...base.services[0]!, aliases: [] }] });
    expect(toCatalogBody(r).services[0]).toEqual({
      service_id: 'site',
      name: 'Site',
      aliases: undefined,
      price_text: null,
      lead_time_text: '15 dias',
    });
  });
  it('recusa id repetido, desconto fora de (0,100], condição curta, apelido de 1 letra e mais de 50 serviços', () => {
    const bad = [
      { ...base, services: [base.services[0], base.services[0]] },
      { ...base, discount_policy: { max_percent: 0, condition: 'à vista' } },
      { ...base, discount_policy: { max_percent: 101, condition: 'à vista' } },
      { ...base, discount_policy: { max_percent: 10, condition: 'ok' } },
      { ...base, services: [{ ...base.services[0]!, aliases: ['s'] }] },
      {
        ...base,
        services: Array.from({ length: 51 }, (_, i) => ({
          ...base.services[0]!,
          service_id: `s${i}`,
        })),
      },
      { ...base, free_offers: [{ description: 'ab' }] },
    ];
    for (const b of bad) expect(CatalogSchema.safeParse(b).success).toBe(false);
    expect(
      CatalogSchema.safeParse({
        ...base,
        discount_policy: { max_percent: 10, condition: 'pagamento à vista' },
      }).success,
    ).toBe(true);
  });
});
