import { CITIES_BY_UF } from './cities-br';
import { foldText } from './niches';

/**
 * Sugestões do campo "Cidade". Este módulo (e a lista do IBGE que ele importa) só é carregado por
 * import dinâmico, quando o campo recebe foco: não entra no bundle inicial da tela.
 */

export type City = { name: string; uf: string };

/** Texto que vai para a busca: mesmo formato "Cidade - UF" do valor padrão e do geocode do backend. */
export const cityValue = (c: City) => `${c.name} - ${c.uf}`;
/** Texto mostrado na lista. */
export const cityLabel = (c: City) => `${c.name} — ${c.uf}`;

/**
 * Capitais e maiores cidades, aproximadamente por população: desempate quando várias começam igual.
 * shortcut: lista curta à mão, sem população dos 5.571 municípios; ampliar se o desempate incomodar.
 */
export const BIG_CITIES = [
  'São Paulo|SP',
  'Rio de Janeiro|RJ',
  'Brasília|DF',
  'Salvador|BA',
  'Fortaleza|CE',
  'Belo Horizonte|MG',
  'Manaus|AM',
  'Curitiba|PR',
  'Recife|PE',
  'Goiânia|GO',
  'Belém|PA',
  'Porto Alegre|RS',
  'Guarulhos|SP',
  'Campinas|SP',
  'São Luís|MA',
  'Maceió|AL',
  'Campo Grande|MS',
  'São Gonçalo|RJ',
  'Teresina|PI',
  'João Pessoa|PB',
  'São Bernardo do Campo|SP',
  'Duque de Caxias|RJ',
  'Nova Iguaçu|RJ',
  'Natal|RN',
  'Santo André|SP',
  'Osasco|SP',
  'Sorocaba|SP',
  'Uberlândia|MG',
  'Ribeirão Preto|SP',
  'São José dos Campos|SP',
  'Cuiabá|MT',
  'Jaboatão dos Guararapes|PE',
  'Contagem|MG',
  'Joinville|SC',
  'Feira de Santana|BA',
  'Aracaju|SE',
  'Londrina|PR',
  'Juiz de Fora|MG',
  'Florianópolis|SC',
  'Aparecida de Goiânia|GO',
  'Serra|ES',
  'Campos dos Goytacazes|RJ',
  'Belford Roxo|RJ',
  'Niterói|RJ',
  'São José do Rio Preto|SP',
  'Ananindeua|PA',
  'Vila Velha|ES',
  'Caxias do Sul|RS',
  'Porto Velho|RO',
  'Mogi das Cruzes|SP',
  'Jundiaí|SP',
  'Macapá|AP',
  'São João de Meriti|RJ',
  'Piracicaba|SP',
  'Campina Grande|PB',
  'Santos|SP',
  'Mauá|SP',
  'Montes Claros|MG',
  'Boa Vista|RR',
  'Betim|MG',
  'Maringá|PR',
  'Anápolis|GO',
  'Diadema|SP',
  'Carapicuíba|SP',
  'Petrolina|PE',
  'Bauru|SP',
  'Caruaru|PE',
  'Vitória da Conquista|BA',
  'Itaquaquecetuba|SP',
  'Rio Branco|AC',
  'Blumenau|SC',
  'Ponta Grossa|PR',
  'Caucaia|CE',
  'Cariacica|ES',
  'Franca|SP',
  'Olinda|PE',
  'Praia Grande|SP',
  'Cascavel|PR',
  'Canoas|RS',
  'Uberaba|MG',
  'Santarém|PA',
  'Pelotas|RS',
  'Vitória|ES',
  'Palmas|TO',
];
const BIG_RANK = new Map(BIG_CITIES.map((k, i) => [k, i]));

/** Sem acento/caixa; vírgula ou travessão entre cidade e UF vira " - " (aceita "Aracaju, SE"). */
const fold = (s: string) =>
  foldText(s)
    .replace(/\s*[,—–]\s*|\s+-\s+/g, ' - ')
    .replace(/\s+/g, ' ');

const CITIES: readonly (City & { name_f: string; value_f: string; rank: number })[] =
  Object.entries(CITIES_BY_UF).flatMap(([uf, names]) =>
    names.split('|').map((name) => ({
      name,
      uf,
      name_f: fold(name),
      value_f: fold(`${name} - ${uf}`),
      rank: BIG_RANK.get(`${name}|${uf}`) ?? BIG_CITIES.length,
    })),
  );

const collator = new Intl.Collator('pt-BR');

/**
 * Até `limit` cidades para o texto digitado (mínimo 2 letras): primeiro as que começam com o texto
 * (incluindo o valor já preenchido, "Aracaju - SE"), depois as que o contêm; empate vai para capitais
 * e cidades grandes, depois ordem alfabética. Ranqueia tudo antes de cortar.
 */
export function suggestCities(query: string, limit = 8): City[] {
  const q = fold(query);
  if (q.length < 2) return [];
  return CITIES.flatMap((c) => {
    const tier = c.value_f.startsWith(q) ? 0 : c.name_f.includes(q) ? 1 : -1;
    return tier < 0 ? [] : [{ c, tier }];
  })
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        a.c.rank - b.c.rank ||
        collator.compare(a.c.name, b.c.name) ||
        a.c.uf.localeCompare(b.c.uf),
    )
    .slice(0, limit)
    .map(({ c }) => ({ name: c.name, uf: c.uf }));
}
