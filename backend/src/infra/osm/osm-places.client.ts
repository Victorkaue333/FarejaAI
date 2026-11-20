import { setTimeout as sleep } from 'node:timers/promises';

import {
  type LatLng,
  PlacesApiError,
  type PlaceDetails,
  type PlacesClient,
  type PlaceSummary,
  type SearchPage,
  type SearchTextRequest,
} from '../google-places/places.client';

/**
 * Prospecção gratuita com dados abertos do OpenStreetMap (ODbL): Nominatim geocodifica a cidade e Overpass
 * busca as empresas num raio. Sem custo e sem chave. Atribuição obrigatória: "© OpenStreetMap contributors"
 * (o mapa Leaflet do frontend a exibe). OSM não tem nota, avaliações nem fotos: esses campos ficam nulos.
 *
 * Identificador estável: `osm:node/123`, `osm:way/456`, `osm:relation/789` em place_id (dedup por place_id
 * continua valendo). O prefixo `osm:` também é o que isenta a empresa da retenção de 24 h da Google.
 */
export const OSM_PREFIX = 'osm:';
export const isOsmPlace = (placeId: string | null | undefined) => Boolean(placeId?.startsWith(OSM_PREFIX));

/** "SKU" e campos gravados em search_runs/lead_sources (auditoria). Sem custo. */
export const OSM_SKU = 'OpenStreetMap Overpass (sem custo)';
export const OSM_FIELDS = [
  'name',
  'addr:*',
  'phone',
  'contact:phone',
  'contact:whatsapp',
  'website',
  'contact:website',
  'contact:instagram',
  'contact:facebook',
] as const;
/**
 * Prazo de revalidação do conteúdo OSM. ODbL permite guardar (exige atribuição); não há dever de apagar.
 * 30 dias = só marca quando o "detalhes" volta a consultar a Overpass; o job de retenção nunca apaga OSM.
 */
export const OSM_REVALIDATE_MS = 30 * 24 * 3_600_000;

export const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
/** Política do Nominatim/Overpass: User-Agent identificável; genérico, sem e-mail pessoal. */
export const OSM_USER_AGENT = 'FarejaAI/0.1 (prospeccao local)';
const NOMINATIM_INTERVAL_MS = 1_000;
/** Tags que indicam empresa; usadas na busca por nome (segmento desconhecido). */
const BUSINESS_KEYS = ['shop', 'amenity', 'office', 'craft', 'healthcare', 'leisure', 'tourism'] as const;
const NAME_FALLBACK_LIMIT = 200;
const MAX_ELEMENTS = 2_000;

/** pt-BR sem acento/caixa/pontuação, espaços colapsados. */
export const normalizeSegment = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

interface SegmentRule {
  label: string;
  match: RegExp;
  /** Filtros Overpass (cada um vira um `nwr...(around)` na união). */
  filters: string[];
  /** Termo extra procurado no nome, restrito a tags de empresa (heurística). */
  name?: string;
}

/**
 * Segmento → tags OSM. Ordem importa: o primeiro que casar vence (específicos antes dos genéricos, ex.:
 * "clínica odontológica" antes de "clínica", "salão de festas" antes de "salão", "estética automotiva" antes
 * de "estética"). Plurais e variações pelos próprios padrões.
 */
export const SEGMENT_RULES: readonly SegmentRule[] = [
  {
    label: 'lava-jato',
    match: /\b(lava ?jatos?|lava ?rapidos?|lavagem (automotiva|de (carros?|veiculos?)))\b/,
    filters: ['["amenity"="car_wash"]'],
  },
  {
    label: 'estética automotiva',
    match: /\b(estetica automotiva|polimento|martelinho)/,
    // shortcut: estética automotiva não tem tag própria no OSM; usa car_wash + oficina com nome sugestivo.
    filters: ['["amenity"="car_wash"]', '["shop"="car_repair"]["name"~"estetica|estética|polimento|detail",i]'],
  },
  {
    label: 'funilaria',
    match: /\b(funilari\w*|lanternagem|pintura automotiva)/,
    filters: ['["craft"="car_painter"]', '["shop"="car_repair"]'],
  },
  { label: 'autopeças', match: /\b(auto ?pecas?|autopecas?)\b/, filters: ['["shop"="car_parts"]'] },
  {
    label: 'oficina mecânica',
    match: /\b(oficinas?|mecanic\w*|auto ?centers?|centro automotivo|borracharia\w*)\b/,
    filters: ['["shop"="car_repair"]', '["shop"="car_parts"]', '["shop"="tyres"]'],
  },
  {
    label: 'dentista',
    match: /\b(dentist\w*|odonto\w*|ortodont\w*|implantes? dentari\w*)/,
    filters: ['["amenity"="dentist"]', '["healthcare"="dentist"]'],
  },
  {
    label: 'estética',
    match: /\b(estetica|harmonizacao( facial)?|depilacao|micropigmentacao|sobrancelhas?|spa)\b/,
    // shortcut: clínica de estética não tem tag única; beauty/cosmetics + clinic com especialidade estética.
    filters: [
      '["shop"="beauty"]',
      '["shop"="cosmetics"]',
      '["amenity"="clinic"]["healthcare:speciality"~"cosmetic|aesthetic|dermatology"]',
      '["healthcare"="clinic"]["healthcare:speciality"~"cosmetic|aesthetic|dermatology"]',
    ],
  },
  {
    label: 'barbearia',
    match: /\bbarbear\w*/,
    // shortcut: muita barbearia é só shop=hairdresser; o nome "barb..." completa (heurística).
    filters: ['["shop"="hairdresser"]["hairdresser"="barber"]', '["shop"="hairdresser"]["name"~"barb",i]'],
  },
  {
    label: 'buffet e eventos',
    match: /\b(buffets?|bufe|eventos?|festas?|cerimonia\w*|casas? de festas?)\b/,
    filters: ['["amenity"="events_venue"]', '["shop"="party"]', '["craft"="caterer"]'],
  },
  {
    label: 'salão de beleza',
    match: /\b(saloes?|salao|cabeleireir\w*|manicures?|unhas?|esmalteri\w*)\b/,
    filters: ['["shop"="hairdresser"]', '["shop"="beauty"]'],
  },
  {
    label: 'fisioterapia',
    match: /\bfisioterap\w*/,
    filters: ['["healthcare"="physiotherapist"]', '["healthcare:speciality"~"physiotherapy"]'],
  },
  {
    label: 'psicologia',
    match: /\b(psicolog\w*|psicoterap\w*|terapeutas?|psicanalis\w*)/,
    filters: ['["healthcare"="psychotherapist"]', '["healthcare"="counselling"]'],
  },
  { label: 'veterinário', match: /\bveterinari\w*/, filters: ['["amenity"="veterinary"]'] },
  {
    label: 'pet shop',
    match: /\b(pet ?shops?|pet ?centers?|racao|racoes|banho e tosa)\b/,
    filters: ['["shop"="pet"]', '["shop"="pet_grooming"]'],
  },
  {
    label: 'clínica médica',
    match:
      /\b(clinicas?|medic[oa]s?|consultorios?|dermatolog\w*|pediatr\w*|cardiolog\w*|ginecolog\w*|ortoped\w*|oftalmolog\w*|nutricionist\w*|laboratorios?)\b/,
    filters: ['["amenity"="doctors"]', '["healthcare"="doctor"]', '["amenity"="clinic"]', '["healthcare"="clinic"]'],
  },
  {
    label: 'academia e pilates',
    match: /\b(academias?|pilates|crossfit|musculacao|treino funcional)\b/,
    filters: [
      '["leisure"="fitness_centre"]',
      '["sport"="pilates"]',
      '["leisure"="sports_centre"]["sport"~"fitness|pilates|crossfit"]',
    ],
  },
  { label: 'advocacia', match: /\b(advoca\w*|advogad\w*|juridic\w*)/, filters: ['["office"="lawyer"]'] },
  {
    label: 'contabilidade',
    match: /\b(contab\w*|contador\w*)/,
    filters: ['["office"="accountant"]', '["office"="tax_advisor"]'],
  },
  {
    label: 'imobiliária',
    match: /\b(imobiliari\w*|corretor\w* de imove\w*|corretoras?|imoveis)\b/,
    filters: ['["office"="estate_agent"]', '["shop"="estate_agent"]'],
  },
  {
    label: 'design de interiores',
    match: /\b(design(er)? de interiores|designers? de interiores|interiores|decoracao)\b/,
    // shortcut: design de interiores não tem tag consolidada; usa decoração + arquiteto com "interior" no nome.
    filters: ['["shop"="interior_decoration"]', '["office"="architect"]["name"~"interior",i]'],
  },
  { label: 'arquitetura', match: /\b(arquitet\w*|urbanism\w*)/, filters: ['["office"="architect"]'] },
  {
    label: 'energia solar',
    match: /\b(energia solar|solar|fotovolt\w*|placas? solar\w*)\b/,
    // shortcut: tags de energia solar variam (craft=solar/photovoltaic, shop=solar, office=energy_supplier); nome completa.
    filters: ['["craft"~"^(solar|photovoltaic)$"]', '["shop"="solar"]', '["office"="energy_supplier"]'],
    name: 'solar',
  },
  {
    label: 'materiais de construção',
    match: /\b(materia(l|is) de construcao|home centers?|depositos? de construcao)\b/,
    filters: ['["shop"="doityourself"]', '["shop"="hardware"]'],
  },
  {
    label: 'construtora',
    match: /\b(construtor\w*|construcao|construcoes|empreiteir\w*|engenharia)\b/,
    filters: ['["office"="construction_company"]', '["craft"="builder"]', '["office"="engineer"]'],
  },
  {
    label: 'reformas e marcenaria',
    match: /\b(reformas?|marcenari\w*|marceneir\w*|moveis planejados|planejados|cozinhas? planejad\w*)\b/,
    filters: ['["craft"="carpenter"]', '["shop"="furniture"]', '["shop"="kitchen"]', '["craft"="builder"]'],
  },
  {
    label: 'escola e curso',
    match: /\b(escolas?|cursos?|colegios?|idiomas?|ingles|auto ?escolas?|faculdades?|ensino|preparatorios?)\b/,
    // shortcut: amenity=school inclui escolas públicas (não são clientes); o vendedor filtra.
    filters: [
      '["amenity"="school"]',
      '["amenity"="language_school"]',
      '["amenity"="driving_school"]',
      '["amenity"="college"]',
      '["amenity"="music_school"]',
    ],
  },
  {
    label: 'hotel e pousada',
    match: /\b(hote(l|is)|pousadas?|hostels?|motel|moteis|hospedage\w*)\b/,
    filters: ['["tourism"="hotel"]', '["tourism"="guest_house"]', '["tourism"="hostel"]', '["tourism"="motel"]'],
  },
  { label: 'pizzaria', match: /\bpizza\w*/, filters: ['["amenity"~"^(restaurant|fast_food)$"]["cuisine"~"pizza"]'] },
  { label: 'padaria', match: /\b(padarias?|panificador\w*)\b/, filters: ['["shop"="bakery"]'] },
  {
    label: 'confeitaria',
    match: /\b(confeitari\w*|docerias?|bolos?|doces)\b/,
    filters: ['["shop"="confectionery"]', '["shop"="pastry"]'],
  },
  {
    label: 'lanchonete',
    match: /\b(lanchonetes?|hamburguer\w*|fast ?food|lanches?)\b/,
    filters: ['["amenity"="fast_food"]'],
  },
  { label: 'cafeteria', match: /\b(cafeterias?|cafes?)\b/, filters: ['["amenity"="cafe"]'] },
  {
    label: 'restaurante',
    match: /\b(restaurantes?|churrascari\w*|self ?service|comida)\b/,
    filters: ['["amenity"="restaurant"]'],
  },
  {
    label: 'bar',
    match: /\b(bar|bares|botecos?|botequins?|pubs?|choperi\w*)\b/,
    filters: ['["amenity"="bar"]', '["amenity"="pub"]'],
  },
  {
    label: 'farmácia',
    match: /\b(farmacias?|drogari\w*)\b/,
    filters: ['["amenity"="pharmacy"]', '["shop"="chemist"]'],
  },
  { label: 'ótica', match: /\boticas?\b/, filters: ['["shop"="optician"]'] },
  {
    label: 'loja de roupas',
    match: /\b(roupas?|vestuario|moda|boutiques?|confecc\w*)\b/,
    filters: ['["shop"="clothes"]', '["shop"="boutique"]'],
  },
  {
    label: 'mercado',
    match: /\b(supermercad\w*|mercad\w*|mercearia\w*|hortifruti|sacolao|minimercad\w*)\b/,
    filters: ['["shop"="supermarket"]', '["shop"="convenience"]', '["shop"="greengrocer"]'],
  },
  { label: 'floricultura', match: /\b(floricultur\w*|flores)\b/, filters: ['["shop"="florist"]'] },
  { label: 'açougue', match: /\bacougue\w*/, filters: ['["shop"="butcher"]'] },
  { label: 'sorveteria', match: /\bsorveteri\w*/, filters: ['["amenity"="ice_cream"]', '["shop"="ice_cream"]'] },
];

export const segmentRule = (segment: string) => {
  const n = normalizeSegment(segment);
  return SEGMENT_RULES.find((r) => r.match.test(n)) ?? null;
};

/** Texto do usuário como regex literal dentro de string Overpass ("..."): escapa regex e depois aspas/barra. */
export function overpassLiteral(text: string) {
  const regex = text
    .replace(/[\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return regex.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Consulta Overpass QL do segmento num raio. Desconhecido → busca por nome restrita a tags de empresa. */
export function buildOverpassQuery(segment: string, center: LatLng, radiusM: number, timeoutS = 60) {
  const around = `(around:${Math.round(radiusM)},${center.lat.toFixed(6)},${center.lng.toFixed(6)})`;
  const rule = segmentRule(segment);
  const byName = (term: string) => BUSINESS_KEYS.map((k) => `["name"~"${overpassLiteral(term)}",i]["${k}"]`);
  // shortcut: segmento fora da tabela vira busca por nome (heurística, até 200 resultados); ampliar a tabela.
  const filters = rule ? [...rule.filters, ...(rule.name ? byName(rule.name) : [])] : byName(segment);
  const body = filters.map((f) => `  nwr${f.includes('["name"') ? f : `${f}["name"]`}${around};`).join('\n');
  const limit = rule ? MAX_ELEMENTS : NAME_FALLBACK_LIMIT;
  return `[out:json][timeout:${timeoutS}];\n(\n${body}\n);\nout center tags ${limit};`;
}

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

const first = (v: string | undefined) => v?.split(';')[0]?.trim() || null;

/** Site com esquema; Instagram/Facebook como handle viram URL (a regra "só rede social" lê o host). */
export function osmWebsite(tags: Record<string, string>): string | null {
  const url = (raw: string | null) => (raw ? (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) : null);
  const site = first(tags.website) ?? first(tags['contact:website']) ?? first(tags.url);
  if (site) return url(site);
  for (const [key, host] of [
    ['contact:instagram', 'instagram.com'],
    ['contact:facebook', 'facebook.com'],
  ] as const) {
    const v = first(tags[key]);
    if (!v) continue;
    if (/^https?:\/\//i.test(v) || v.includes(`${host}/`)) return url(v);
    return `https://${host}/${v.replace(/^@/, '')}`;
  }
  return null;
}

export const osmPhone = (tags: Record<string, string>) =>
  first(tags.phone) ?? first(tags['contact:phone']) ?? first(tags['contact:mobile']) ?? first(tags['contact:whatsapp']);

/** "Rua, nº - Bairro, Cidade - UF" (mesmo formato que a lista usa para extrair a cidade). */
export function osmAddress(tags: Record<string, string>): string | null {
  const line = [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(', ');
  const area = [tags['addr:suburb'], tags['addr:city']].filter(Boolean).join(', ');
  return [line, area, tags['addr:state']].filter(Boolean).join(' - ') || null;
}

export function osmToPlace(e: OsmElement): PlaceDetails | null {
  const tags = e.tags ?? {};
  const name = tags.name?.trim();
  if (!name || !['node', 'way', 'relation'].includes(e.type) || !Number.isSafeInteger(e.id)) return null;
  const lat = e.lat ?? e.center?.lat;
  const lng = e.lon ?? e.center?.lon;
  return {
    id: `${OSM_PREFIX}${e.type}/${e.id}`,
    displayName: name,
    formattedAddress: osmAddress(tags),
    location: typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null,
    types: BUSINESS_KEYS.map((k) => tags[k]).filter((v): v is string => Boolean(v) && v !== 'yes'),
    businessStatus: null,
    websiteUri: osmWebsite(tags),
    nationalPhoneNumber: osmPhone(tags),
    // OSM não tem nota, avaliações nem fotos: nulo, nunca inventado.
    rating: null,
    userRatingCount: null,
    photoCount: null,
  };
}

const distance2 = (a: LatLng, b: LatLng) => {
  const dx = (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180);
  const dy = a.lat - b.lat;
  return dx * dx + dy * dy;
};

const summary = ({
  id,
  displayName,
  formattedAddress,
  location,
  types,
  businessStatus,
}: PlaceDetails): PlaceSummary => ({
  id,
  displayName,
  formattedAddress,
  location,
  types,
  businessStatus,
});

export interface OsmPlacesOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
  overpassUrl?: string;
  timeoutMs?: number;
}

/**
 * Cliente OSM com a mesma interface da Places. Uma tentativa por chamada (API pública: sem retentativa
 * agressiva); 429/504 viram erro claro. A grade de busca usa só o ponto central (o raio já cobre a área).
 */
export class OsmPlacesClient implements PlacesClient {
  readonly simulated = false;
  readonly source = 'openstreetmap' as const;
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<unknown>;
  private readonly now: () => number;
  private readonly overpassUrl: string;
  private readonly timeoutMs: number;
  // shortcut: cache de geocodificação em memória do processo (sem TTL); mover para Redis se houver vários workers.
  private readonly geocodeCache = new Map<string, LatLng | null>();
  private nextNominatimAt = 0;

  constructor(opts: OsmPlacesOptions = {}) {
    this.fetch = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? sleep;
    this.now = opts.now ?? Date.now;
    this.overpassUrl = opts.overpassUrl ?? DEFAULT_OVERPASS_URL;
    // A Overpass pública enfileira consultas: 50 s medidos no smoke de BH (raio 1,5 km); 90 s de margem.
    this.timeoutMs = opts.timeoutMs ?? 90_000;
  }

  async geocode(text: string): Promise<LatLng | null> {
    const key = normalizeSegment(text);
    if (this.geocodeCache.has(key)) return this.geocodeCache.get(key)!;
    // Máx. 1 req/s: reserva o horário antes de esperar (chamadas concorrentes ficam em fila).
    const wait = this.nextNominatimAt - this.now();
    this.nextNominatimAt = Math.max(this.now(), this.nextNominatimAt) + NOMINATIM_INTERVAL_MS;
    if (wait > 0) await this.sleep(wait);
    const url = `${NOMINATIM_URL}?${new URLSearchParams({ q: text, format: 'jsonv2', countrycodes: 'br', limit: '1' })}`;
    const data = await this.request('Nominatim', url, { method: 'GET' });
    const hit = Array.isArray(data) ? data[0] : null;
    const lat = Number(hit?.lat);
    const lng = Number(hit?.lon);
    const result = hit && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    this.geocodeCache.set(key, result);
    return result;
  }

  async searchText(req: SearchTextRequest): Promise<SearchPage> {
    if (!req.bias) {
      // Nunca busca o país inteiro: sem centro (cidade não achada ou Nominatim fora), a busca para aqui.
      throw new PlacesApiError(422, 'OpenStreetMap: cidade não localizada no Nominatim; confira o nome da cidade');
    }
    const segment = req.segment ?? req.textQuery.replace(/\s+em\s+(?!.*\s+em\s+).*$/i, '');
    const center = { lat: req.bias.lat, lng: req.bias.lng };
    const places = (await this.overpass(buildOverpassQuery(segment, center, req.bias.radiusM)))
      .filter((p) => p.location)
      // Overpass devolve por id; o teto de resultados deve ficar com as empresas mais próximas do centro.
      .sort((a, b) => distance2(a.location!, center) - distance2(b.location!, center));
    return { places: places.map(summary), nextPageToken: null };
  }

  async details(placeId: string): Promise<PlaceDetails | null> {
    const m = /^osm:(node|way|relation)\/(\d{1,20})$/.exec(placeId);
    if (!m) return null;
    const [found] = await this.overpass(`[out:json][timeout:25];\n${m[1]}(${m[2]});\nout center tags;`);
    return found ?? null;
  }

  /** Nomes de bairros (place=suburb|neighbourhood|quarter) no raio; usado pelo modo "bairro a bairro" do maps_scraper. */
  async neighborhoods(center: LatLng, radiusM: number, limit: number): Promise<string[]> {
    const q =
      `[out:json][timeout:25];\nnode["place"~"^(suburb|neighbourhood|quarter)$"]["name"]` +
      `(around:${Math.round(radiusM)},${center.lat},${center.lng});\nout tags ${Math.max(1, limit * 3)};`;
    const data = await this.request('Overpass', this.overpassUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: q }).toString(),
    });
    const names = (Array.isArray(data?.elements) ? data.elements : [])
      .map((e: { tags?: Record<string, string> }) => e.tags?.name?.trim())
      .filter((n: unknown): n is string => typeof n === 'string' && n.length > 1 && n.length <= 80);
    return [...new Set<string>(names)].slice(0, limit);
  }

  private async overpass(query: string): Promise<PlaceDetails[]> {
    const data = await this.request('Overpass', this.overpassUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: query }).toString(),
    });
    // Overpass pode responder 200 com "remark" de erro (ex.: timeout de execução).
    if (typeof data?.remark === 'string' && /error|timed out|timeout/i.test(data.remark)) {
      throw new PlacesApiError(
        504,
        'OpenStreetMap (Overpass): consulta excedeu o tempo; reduza o raio ou tente mais tarde',
      );
    }
    const elements: OsmElement[] = Array.isArray(data?.elements) ? data.elements : [];
    const seen = new Set<string>();
    return elements.map(osmToPlace).filter((p): p is PlaceDetails => {
      if (!p || seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON público do OSM, validado em osmToPlace
  private async request(service: string, url: string, init: RequestInit): Promise<any> {
    let res: Response;
    try {
      res = await this.fetch(url, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string>),
          'User-Agent': OSM_USER_AGENT,
          'Accept-Language': 'pt-BR',
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new PlacesApiError(0, `OpenStreetMap (${service}) indisponível: ${(err as Error).name}`);
    }
    if (res.status === 429)
      throw new PlacesApiError(
        429,
        `OpenStreetMap (${service}) 429: limite da API pública atingido; tente em alguns minutos`,
      );
    if (res.status === 502 || res.status === 503 || res.status === 504)
      throw new PlacesApiError(
        res.status,
        `OpenStreetMap (${service}) ${res.status}: servidor sobrecarregado; reduza o raio ou tente mais tarde`,
      );
    if (!res.ok) throw new PlacesApiError(res.status, `OpenStreetMap (${service}) ${res.status}`);
    return res.json().catch(() => {
      throw new PlacesApiError(502, `OpenStreetMap (${service}): resposta inválida`);
    });
  }
}
