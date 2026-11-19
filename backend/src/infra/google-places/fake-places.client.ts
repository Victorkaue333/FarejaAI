import { createHash } from 'node:crypto';

import {
  type LatLng,
  PAGE_SIZE,
  type PlaceDetails,
  type PlacesClient,
  type PlaceSummary,
  type SearchPage,
  type SearchTextRequest,
} from './places.client';

/**
 * Places simulada: usada sempre que GOOGLE_PLACES_API_KEY está vazia (dev e testes; SDD §13: nenhuma
 * chamada real). Empresas fictícias em pt-BR; todo place_id começa com `sim_` e todo nome termina em
 * "(fictícia)" para a UI rotular, e `lead_sources.source` grava `simulated_places`.
 *
 * Casos de deduplicação embutidos:
 * - Padaria Boa Massa aparece em "padaria" e "confeitaria" e em Recife e Olinda (mesmo place_id);
 * - Barbearia Navalha de Ouro tem dois place_id com o mesmo nome e endereço (identidade incerta);
 * - Pet Feliz tem duas unidades com o mesmo domínio e telefone (identidade média no Place Details).
 */
export interface FakeBusiness {
  id: string;
  name: string;
  address: string;
  location: LatLng;
  types: string[];
  niches: string[];
  cities: string[];
  website?: string;
  phone?: string;
  rating?: number;
  reviews?: number;
  photos?: number;
}

const F = ' (fictícia)';
export const FAKE_BUSINESSES: readonly FakeBusiness[] = [
  {
    id: 'sim_padaria_boa_massa',
    name: `Padaria Boa Massa${F}`,
    address: 'Rua da Aurora, 100 - Boa Vista, Recife - PE',
    location: { lat: -8.0601, lng: -34.8812 },
    types: ['bakery', 'food'],
    niches: ['padaria', 'confeitaria'],
    cities: ['recife', 'olinda'],
    phone: '(81) 3222-1100',
    rating: 4.6,
    reviews: 120,
    photos: 5,
  },
  {
    id: 'sim_padaria_pao_quente',
    name: `Padaria Pão Quente${F}`,
    address: 'Av. Conde da Boa Vista, 250 - Boa Vista, Recife - PE',
    location: { lat: -8.0598, lng: -34.8901 },
    types: ['bakery'],
    niches: ['padaria'],
    cities: ['recife'],
    website: 'https://instagram.com/paoquente.ficticia',
    phone: '(81) 98888-1200',
    rating: 4.1,
    reviews: 35,
    photos: 2,
  },
  {
    id: 'sim_panificadora_trigo_dourado',
    name: `Panificadora Trigo Dourado${F}`,
    address: 'Rua do Hospício, 45 - Boa Vista, Recife - PE',
    location: { lat: -8.0571, lng: -34.8869 },
    types: ['bakery'],
    niches: ['padaria'],
    cities: ['recife'],
    website: 'https://trigodourado.example',
    phone: '(81) 3333-4545',
    rating: 3.8,
    reviews: 8,
    photos: 3,
  },
  {
    id: 'sim_confeitaria_doce_mel',
    name: `Confeitaria Doce Mel${F}`,
    address: 'Rua da Hora, 300 - Espinheiro, Recife - PE',
    location: { lat: -8.0462, lng: -34.8935 },
    types: ['bakery', 'cafe'],
    niches: ['confeitaria'],
    cities: ['recife'],
    phone: '(81) 99777-3000',
    rating: 4.9,
    reviews: 64,
    photos: 4,
  },
  {
    id: 'sim_padaria_sol_de_olinda',
    name: `Padaria Sol de Olinda${F}`,
    address: 'Rua do Sol, 12 - Carmo, Olinda - PE',
    location: { lat: -8.0137, lng: -34.8486 },
    types: ['bakery'],
    niches: ['padaria'],
    cities: ['olinda'],
    rating: 4.2,
    reviews: 15,
    photos: 1,
  },
  {
    id: 'sim_barbearia_navalha_de_ouro',
    name: `Barbearia Navalha de Ouro${F}`,
    address: 'Rua Sete de Setembro, 77 - Boa Vista, Recife - PE',
    location: { lat: -8.0612, lng: -34.8822 },
    types: ['barber_shop'],
    niches: ['barbearia'],
    cities: ['recife'],
    website: 'https://facebook.com/navalhadeouro.ficticia',
    phone: '(81) 98123-7777',
    rating: 4.7,
    reviews: 210,
    photos: 6,
  },
  {
    id: 'sim_barbearia_navalha_de_ouro_2',
    name: `Barbearia Navalha de Ouro${F}`,
    address: 'Rua Sete de Setembro, 77 - Boa Vista, Recife - PE',
    location: { lat: -8.0612, lng: -34.8823 },
    types: ['beauty_salon'],
    niches: ['salao de beleza'],
    cities: ['recife'],
    rating: 4.0,
    reviews: 3,
    photos: 0,
  },
  {
    id: 'sim_salao_bela_flor',
    name: `Salão Bela Flor${F}`,
    address: 'Rua das Creoulas, 90 - Graças, Recife - PE',
    location: { lat: -8.0481, lng: -34.9012 },
    types: ['beauty_salon'],
    niches: ['salao de beleza'],
    cities: ['recife'],
    phone: '(81) 3011-2020',
    rating: 4.4,
    reviews: 48,
    photos: 3,
  },
  {
    id: 'sim_pet_feliz_boa_viagem',
    name: `Pet Feliz Boa Viagem${F}`,
    address: 'Av. Boa Viagem, 1500 - Boa Viagem, Recife - PE',
    location: { lat: -8.1192, lng: -34.8961 },
    types: ['pet_store'],
    niches: ['pet shop'],
    cities: ['recife'],
    website: 'https://petfeliz.example/boa-viagem',
    phone: '(81) 3456-7890',
    rating: 4.5,
    reviews: 90,
    photos: 8,
  },
  {
    id: 'sim_pet_feliz_banho_e_tosa',
    name: `Pet Feliz Banho e Tosa${F}`,
    address: 'Rua Barão de Souza Leão, 200 - Boa Viagem, Recife - PE',
    location: { lat: -8.1301, lng: -34.9055 },
    types: ['pet_store'],
    niches: ['pet shop', 'banho e tosa'],
    cities: ['recife'],
    website: 'https://www.petfeliz.example/banho',
    phone: '+55 81 3456-7890',
    rating: 4.3,
    reviews: 22,
    photos: 2,
  },
  {
    id: 'sim_oficina_motor_forte',
    name: `Oficina Motor Forte${F}`,
    address: 'Av. Agamenon Magalhães, 800 - Maurício de Nassau, Caruaru - PE',
    location: { lat: -8.2801, lng: -35.9702 },
    types: ['car_repair'],
    niches: ['oficina mecanica'],
    cities: ['caruaru'],
    website: 'https://motorforte-fora-do-ar.example',
    phone: '(81) 3721-4040',
    rating: 3.9,
    reviews: 30,
    photos: 2,
  },
  {
    id: 'sim_restaurante_sabor_do_agreste',
    name: `Restaurante Sabor do Agreste${F}`,
    address: 'Rua Vigário Freire, 150 - Centro, Caruaru - PE',
    location: { lat: -8.2833, lng: -35.9761 },
    types: ['restaurant'],
    niches: ['restaurante'],
    cities: ['caruaru'],
    phone: '(81) 99123-0001',
    rating: 4.8,
    reviews: 340,
    photos: 12,
  },
];

const CITIES: Record<string, LatLng> = {
  recife: { lat: -8.0476, lng: -34.877 },
  olinda: { lat: -8.0089, lng: -34.8553 },
  caruaru: { lat: -8.276, lng: -35.9819 },
  'sao paulo': { lat: -23.5505, lng: -46.6333 },
};

export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Segmento e cidade de "segmento em cidade" (o texto que o executor monta). */
function splitQuery(textQuery: string) {
  const q = fold(textQuery);
  const at = q.lastIndexOf(' em ');
  return at < 0 ? { segment: q, city: '' } : { segment: q.slice(0, at), city: q.slice(at + 4) };
}

/** Empresas geradas para segmento/cidade sem fixture (dev): 25, para exercitar a paginação. */
function generated(segment: string, city: string): FakeBusiness[] {
  const h = createHash('sha256').update(`${segment}|${city}`).digest('hex').slice(0, 8);
  const center = CITIES[city] ?? { lat: -8.05, lng: -34.9 };
  const label = segment.replace(/\b\w/g, (c) => c.toUpperCase());
  return Array.from({ length: 25 }, (_, i) => ({
    id: `sim_gen_${h}_${i + 1}`,
    name: `${label} Exemplo ${i + 1}${F}`,
    address: `Rua Fictícia, ${100 + i} - Centro, ${city || 'Cidade Fictícia'}`,
    location: { lat: center.lat + i * 0.001, lng: center.lng - i * 0.001 },
    types: ['point_of_interest'],
    niches: [segment],
    cities: [city],
    ...(i % 3 === 0 ? {} : { phone: `(81) 3000-${String(1000 + i)}` }),
    ...(i % 4 === 0 ? { website: `https://exemplo-${h}-${i + 1}.example` } : {}),
    rating: 3 + (i % 20) / 10,
    reviews: i * 7,
    photos: i % 5,
  }));
}

const toSummary = (b: FakeBusiness): PlaceSummary => ({
  id: b.id,
  displayName: b.name,
  formattedAddress: b.address,
  location: b.location,
  types: b.types,
  businessStatus: 'OPERATIONAL',
});

/** Determinística: mesma consulta → mesmas páginas; o locationBias não muda o resultado. */
export class FakePlacesClient implements PlacesClient {
  readonly simulated = true;
  readonly source = 'simulated_places' as const;
  private readonly byId = new Map<string, FakeBusiness>(FAKE_BUSINESSES.map((b) => [b.id, b]));

  geocode(text: string): Promise<LatLng | null> {
    return Promise.resolve(CITIES[fold(text)] ?? null);
  }

  searchText(req: SearchTextRequest): Promise<SearchPage> {
    const { segment, city } = splitQuery(req.textQuery);
    let list = FAKE_BUSINESSES.filter(
      (b) => b.cities.includes(city) && b.niches.some((n) => segment.includes(n) || n.includes(segment)),
    );
    if (list.length === 0) {
      list = generated(segment, city);
      for (const b of list) this.byId.set(b.id, b);
    }
    const offset = Number(/^sim-page-(\d+)$/.exec(req.pageToken ?? '')?.[1] ?? 0);
    const page = list.slice(offset, offset + PAGE_SIZE);
    const next = offset + PAGE_SIZE < list.length ? `sim-page-${offset + PAGE_SIZE}` : null;
    return Promise.resolve({ places: page.map(toSummary), nextPageToken: next });
  }

  details(placeId: string): Promise<PlaceDetails | null> {
    const b = this.byId.get(placeId);
    if (!b) return Promise.resolve(null);
    return Promise.resolve({
      ...toSummary(b),
      websiteUri: b.website ?? null,
      nationalPhoneNumber: b.phone ?? null,
      rating: b.rating ?? null,
      userRatingCount: b.reviews ?? null,
      photoCount: b.photos ?? null,
    });
  }
}

/** Verificação de site simulada: nada sai para a rede; domínios com "fora-do-ar" respondem como fora. */
export const simulatedWebsiteReachable = (url: string) => Promise.resolve(!url.includes('fora-do-ar'));
