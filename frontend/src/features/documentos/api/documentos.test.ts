import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Lead } from '@/lib/api/provisional';
import { buildProposal, downloadPdf, issueContract, pdfPath, uploadLogo } from './documentos';

// Modo api: rota, verbo, corpo e Idempotency-Key conforme o openapi.backend.v1.yaml.
vi.mock('@/lib/env', async (orig) => ({
  ...(await orig<typeof import('@/lib/env')>()),
  isMock: () => false,
}));
vi.mock('@/features/crm/api/crm', async (orig) => ({
  ...(await orig<typeof import('@/features/crm/api/crm')>()),
  listOpportunities: async () => [{ id: 'opp-1', lead_id: 'lead-1', stage: 'INTERESTED' }],
}));

afterEach(() => vi.unstubAllGlobals());

function capture(response: () => Response) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] =
    [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL, init: RequestInit) => {
      calls.push({
        url: new URL(url).pathname + new URL(url).search,
        method: init.method ?? 'GET',
        headers: init.headers as Record<string, string>,
        body:
          init.body instanceof FormData
            ? init.body
            : init.body
              ? JSON.parse(String(init.body))
              : undefined,
      });
      return response();
    }),
  );
  return calls;
}

const lead = {
  id: 'lead-1',
  identity_source: 'confirmed',
  confirmed_name: 'Oficina (fictícia)',
} as Lead;

describe('api de Documentos (modo api)', () => {
  it('monta a proposta na oportunidade aberta do lead', async () => {
    const calls = capture(() => new Response(JSON.stringify({ id: 'p1' }), { status: 201 }));
    await buildProposal(lead, {
      client: { name: null, contact_name: null, phone: null, email: null },
      lines: [
        {
          service_id: 'landing-page',
          description: 'Landing Page',
          includes: [],
          lead_time_text: null,
          quantity: 1,
          unit_price_cents: 89_700,
          recurring: false,
        },
      ],
      discount_percent: 0,
      payment: { method: 'A_VISTA' },
      valid_days: 15,
      notes: null,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: '/v1/proposals', method: 'POST' });
    // Repetir depois de perder a resposta não duplica a proposta (POST idempotente no backend).
    expect(calls[0]!.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[0]!.body).toMatchObject({
      opportunity_id: 'opp-1',
      payment: { method: 'A_VISTA' },
    });
  });

  it('emitir contrato manda Idempotency-Key; logo vai como multipart', async () => {
    const calls = capture(() => new Response('{}', { status: 200 }));
    await issueContract('c1');
    expect(calls[0]).toMatchObject({ url: '/v1/contracts/c1/issue', method: 'POST' });
    expect(calls[0]!.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);

    await uploadLogo(new File([new Uint8Array([0x89, 0x50])], 'logo.png', { type: 'image/png' }));
    expect(calls[1]).toMatchObject({ url: '/v1/settings/brand/logo', method: 'POST' });
    expect((calls[1]!.body as FormData).get('file')).toBeInstanceOf(File);
    await expect(
      uploadLogo(new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' })),
    ).rejects.toMatchObject({
      problem: { code: 'LOGO_TYPE_INVALID' },
    });
  });

  it('baixar PDF: busca com cookie e salva com o número; erro vira ApiError', async () => {
    const calls = capture(() => new Response(new Blob(['%PDF-1.7']), { status: 200 }));
    const createObjectURL = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await downloadPdf(pdfPath.contract('c1', 2), 'CONT-2026-0001-v2.pdf');
    expect(calls[0]!.url).toBe('/v1/contracts/c1/pdf?version=2');
    expect(click).toHaveBeenCalled();

    capture(
      () => new Response(JSON.stringify({ code: 'NOT_FOUND', detail: 'x' }), { status: 404 }),
    );
    await expect(downloadPdf(pdfPath.proposal('p1'), 'x.pdf')).rejects.toMatchObject({
      problem: { status: 404, code: 'NOT_FOUND' },
    });
  });
});
