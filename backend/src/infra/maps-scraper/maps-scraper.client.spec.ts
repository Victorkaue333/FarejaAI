import { describe, expect, it } from 'vitest';

import { PlacesApiError } from '../google-places/places.client';
import {
  businessStatusOf,
  MapsScraperClient,
  openHoursText,
  parseScrapedRow,
  ScraperBlockedError,
  type ScrapeTick,
} from './maps-scraper.client';

const TOKEN = 't'.repeat(40);
const JOB = '0b2c9b9e-6f0a-4c1e-9d55-1f9d3c1b7a11';

/** Linha como o motor devolve em /download?format=json: todo valor é texto. */
const row = (n: number, extra: Record<string, string> = {}) => ({
  input_id: 'dentista em Contagem',
  title: `Clínica ${n}`,
  category: 'Dentista',
  address: `Rua ${n}, 10 - Contagem - MG`,
  phone: '(31) 3333-000' + n,
  website: '',
  review_count: '57',
  review_rating: '4.7',
  latitude: '-19.93',
  longitude: '-44.05',
  place_id: `ChIJ_${n}`,
  data_id: `0x1:0x${n}`,
  link: `https://www.google.com/maps/search/?api=1&query=x&query_place_id=ChIJ_${n}`,
  open_hours: '{"segunda-feira": ["08:00–18:00"], "domingo": []}',
  status: 'Aberto ⋅ Fecha às 18:00',
  emails: '',
  ...extra,
});

interface Step {
  job: Record<string, unknown>;
  rows?: unknown[];
}

/** Serviço falso: devolve os passos em ordem a cada GET do job; registra as chamadas. */
function fakeService(steps: Step[], opts: { createStatus?: number } = {}) {
  const calls: { method: string; path: string; body?: any; key?: string }[] = [];
  let i = 0;
  const f = (async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname + new URL(url).search;
    const method = init.method ?? 'GET';
    calls.push({
      method,
      path,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      key: (init.headers as Record<string, string>)['X-API-Key'],
    });
    if (method === 'POST') {
      if (opts.createStatus)
        return Response.json({ code: opts.createStatus, message: `ruim ${TOKEN}` }, { status: opts.createStatus });
      return Response.json({ id: JOB }, { status: 201 });
    }
    if (method === 'DELETE') return Response.json({ message: 'deleted' });
    if (path.endsWith('/download?format=json')) {
      const s = steps[Math.max(0, i - 1)]!;
      return s.rows ? Response.json(s.rows) : Response.json({ code: 404, message: 'no results' }, { status: 404 });
    }
    const s = steps[Math.min(i, steps.length - 1)]!;
    i++;
    return Response.json({ ID: JOB, Status: 'working', Error: '', Progress: {}, ...s.job });
  }) as typeof fetch;
  return { f, calls };
}

const client = (f: typeof fetch) =>
  new MapsScraperClient({ url: 'http://maps-scraper:8791/', token: TOKEN, fetch: f, sleep: async () => {}, pollMs: 1 });
const REQ = {
  name: 'dentista em Contagem',
  keywords: ['dentista em Contagem'],
  maxResults: 40,
  enrichContacts: false,
  readReviews: false,
  maxTimeS: 600,
};

describe('parseScrapedRow (payload do motor → candidato)', () => {
  it('converte campos de texto para os do candidato', () => {
    const p = parseScrapedRow(
      row(1, {
        website: 'https://instagram.com/clinica1',
        emails: 'Contato@Clinica.com.br, lixo, contato@clinica.com.br',
        instagram: 'https://instagram.com/clinica1',
        facebook: 'javascript:alert(1)',
      }),
    )!;
    expect(p).toMatchObject({
      id: 'ChIJ_1',
      displayName: 'Clínica 1',
      formattedAddress: 'Rua 1, 10 - Contagem - MG',
      location: { lat: -19.93, lng: -44.05 },
      types: ['Dentista'],
      businessStatus: 'OPERATIONAL',
      websiteUri: 'https://instagram.com/clinica1',
      nationalPhoneNumber: '(31) 3333-0001',
      rating: 4.7,
      userRatingCount: 57,
      photoCount: null,
    });
    expect(p.extras).toEqual({
      category: 'Dentista',
      maps_url: 'https://www.google.com/maps/search/?api=1&query=x&query_place_id=ChIJ_1',
      open_hours: 'segunda-feira: 08:00–18:00 · domingo: fechado',
      emails: ['contato@clinica.com.br'],
      socials: { instagram: 'https://instagram.com/clinica1' },
    });
  });

  it('descarta linha sem place_id utilizável (data_id não é chave) e tolera campos vazios', () => {
    expect(parseScrapedRow(row(2, { place_id: '' }))).toBeNull();
    expect(parseScrapedRow(row(2, { place_id: '0x1:0x2' }))).toBeNull();
    const p = parseScrapedRow(
      row(3, {
        address: '',
        complete_address: '{"street": "Av. X, 5", "city": "Contagem", "state": "MG"}',
        latitude: 'x',
        review_count: '',
        review_rating: '9',
        phone: '',
      }),
    )!;
    expect(p).toMatchObject({
      formattedAddress: 'Av. X, 5, Contagem, MG',
      location: null,
      userRatingCount: null,
      rating: null,
      nationalPhoneNumber: null,
    });
  });

  it('situação e horário', () => {
    expect(businessStatusOf('Fechado permanentemente')).toBe('CLOSED_PERMANENTLY');
    expect(businessStatusOf('Temporarily closed')).toBe('CLOSED_TEMPORARILY');
    expect(businessStatusOf('')).toBeNull();
    expect(openHoursText('texto livre')).toBe('texto livre');
    expect(openHoursText('')).toBeNull();
  });
});

describe('MapsScraperClient.run (fetch mockado, sem scraping real)', () => {
  it('cria o job com token, acompanha o progresso com linhas parciais e apaga o job no fim', async () => {
    const { f, calls } = fakeService([
      { job: { Status: 'pending', Progress: { stage: 'queued', places: 0 } } },
      { job: { Progress: { stage: 'search', percent: 0, places: 1 } }, rows: [row(1)] },
      {
        job: { Progress: { stage: 'websites', percent: 100, places: 2 } },
        rows: [row(1), row(2), row(2), row(9, { place_id: '' })],
      },
      { job: { Status: 'ok', Progress: { stage: 'done', places: 2 } }, rows: [row(1), row(2)] },
    ]);
    const ticks: ScrapeTick[] = [];
    const last = await client(f).run({ ...REQ, maxResults: 30, enrichContacts: true, readReviews: true }, async (t) => {
      ticks.push(t);
    });
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/api/v1/jobs',
      key: TOKEN,
      body: {
        keywords: ['dentista em Contagem'],
        lang: 'pt',
        country: 'br',
        depth: 2,
        max_time: 600,
        email: true,
        socials: true,
        reviews_max: 5,
      },
    });
    expect(calls[0]!.body).not.toHaveProperty('proxies');
    expect(ticks.map((t) => [t.stage, t.places.length])).toEqual([
      ['queued', 0],
      ['map', 1],
      ['websites', 2],
      ['done', 2],
    ]);
    expect(ticks[2]!.skipped).toBe(1);
    expect(last.percent).toBe(100);
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: `/api/v1/jobs/${JOB}` });
    expect(calls.every((c) => c.key === TOKEN)).toBe(true);
  });

  it('teto de resultados por busca', async () => {
    const rows = Array.from({ length: 12 }, (_, n) => row(n + 1));
    const { f } = fakeService([{ job: { Status: 'ok', Progress: { stage: 'done' } }, rows }]);
    const last = await client(f).run({ ...REQ, maxResults: 5 }, async () => {});
    expect(last.places).toHaveLength(5);
  });

  it('captcha/tráfego incomum: para, entrega as linhas já coletadas e lança ScraperBlockedError (job apagado)', async () => {
    const { f, calls } = fakeService([
      { job: { Progress: { stage: 'search', places: 1 } }, rows: [row(1)] },
      {
        job: {
          Status: 'ok',
          Error:
            'Google answered with its unusual-traffic page: this IP is rate-limited for now. Wait, or add proxies. The rows found before that are kept',
          Progress: { stage: 'done', places: 1, blocked: true },
        },
        rows: [row(1)],
      },
    ]);
    const ticks: ScrapeTick[] = [];
    await expect(client(f).run(REQ, async (t) => void ticks.push(t))).rejects.toBeInstanceOf(ScraperBlockedError);
    expect(ticks.at(-1)).toMatchObject({ stage: 'blocked', blocked: true });
    expect(ticks.at(-1)!.places).toHaveLength(1);
    expect(calls.at(-1)!.method).toBe('DELETE');
  });

  it('bloqueio reconhecido também só pelo texto do erro (job failed)', async () => {
    const { f } = fakeService([{ job: { Status: 'failed', Error: 'captcha shown by Google', Progress: {} } }]);
    await expect(client(f).run(REQ, async () => {})).rejects.toBeInstanceOf(ScraperBlockedError);
  });

  it('falha comum vira PlacesApiError; erro do serviço nunca vaza o token', async () => {
    const { f } = fakeService([{ job: { Status: 'failed', Error: 'Chrome did not start', Progress: {} } }]);
    await expect(client(f).run(REQ, async () => {})).rejects.toThrow(/Chrome did not start/);
    const bad = fakeService([], { createStatus: 401 });
    const err = await client(bad.f)
      .run(REQ, async () => {})
      .catch((e) => e);
    expect(err).toBeInstanceOf(PlacesApiError);
    expect(err.status).toBe(401);
    expect(err.message).not.toContain(TOKEN);
  });

  it('serviço fora do ar = PlacesApiError status 0', async () => {
    const down = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    const err = await client(down)
      .run(REQ, async () => {})
      .catch((e) => e);
    expect(err).toMatchObject({ status: 0 });
  });

  it('para quando a execução foi encerrada (shouldStop) e apaga o job', async () => {
    const { f, calls } = fakeService([{ job: { Progress: { stage: 'search' } } }]);
    await expect(
      client(f).run(
        REQ,
        async () => {},
        async () => true,
      ),
    ).rejects.toMatchObject({ status: 499 });
    expect(calls.at(-1)!.method).toBe('DELETE');
  });

  it('bairros: sem provedor ou com falha = lista vazia', async () => {
    const { f } = fakeService([]);
    expect(await client(f).neighborhoods('Contagem', 5000, 5)).toEqual([]);
    const c = new MapsScraperClient({
      url: 'http://x:1',
      token: TOKEN,
      fetch: f,
      neighborhoods: () => Promise.reject(new Error('overpass fora')),
    });
    expect(await c.neighborhoods('Contagem', 5000, 5)).toEqual([]);
  });
});
