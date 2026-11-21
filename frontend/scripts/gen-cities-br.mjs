// Gera src/features/prospeccao/lib/cities-br.ts com todos os municípios do Brasil (nome + UF).
// Fonte: IBGE — API de Localidades. Rodar só quando o IBGE criar/renomear municípios:
//   node scripts/gen-cities-br.mjs && pnpm exec prettier --write src/features/prospeccao/lib/cities-br.ts
// (dentro de frontend/)
import { writeFileSync } from 'node:fs';

const SOURCE = 'https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado';
const OUT = new URL('../src/features/prospeccao/lib/cities-br.ts', import.meta.url);

const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`IBGE respondeu ${res.status}`);
const rows = await res.json();
if (!Array.isArray(rows) || rows.length < 5000)
  throw new Error(`Lista inesperada (${rows?.length})`);

const byUf = {};
for (const r of rows) {
  const name = r['municipio-nome'];
  const uf = r['UF-sigla'];
  if (!name || !/^[A-Z]{2}$/.test(uf) || name.includes('|')) {
    throw new Error(`Linha inválida: ${JSON.stringify(r)}`);
  }
  (byUf[uf] ??= []).push(name);
}
const collator = new Intl.Collator('pt-BR');
const ufs = Object.keys(byUf).sort();
// JSON.stringify: nomes com apóstrofo (Pau D'Arco) saem entre aspas duplas, já escapados.
const body = ufs
  .map((uf) => `  ${uf}: ${JSON.stringify(byUf[uf].sort(collator.compare).join('|'))},`)
  .join('\n');

const today = new Date().toISOString().slice(0, 10);
writeFileSync(
  OUT,
  `/**
 * Municípios do Brasil por UF (${rows.length} nomes, separados por "|", em ordem alfabética).
 * Fonte: IBGE — API de Localidades (${SOURCE}).
 * Gerado em ${today} (em frontend/) por:
 *   node scripts/gen-cities-br.mjs && pnpm exec prettier --write src/features/prospeccao/lib/cities-br.ts
 * Não editar à mão.
 * Carregado só sob demanda (import dinâmico no campo Cidade).
 */
export const CITIES_BY_UF: Record<string, string> = {
${body}
};
`,
);
console.log(`${rows.length} municípios em ${ufs.length} UFs`);
