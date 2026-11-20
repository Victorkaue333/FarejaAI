/**
 * "O que inclui" de cada serviço do catálogo, lido do documento de pacotes da base de conhecimento
 * (docs/comercial/pacotes.md, kind SERVICE): seção `## N. Nome — preço` casada pelo nome ou apelido do
 * serviço; itens = linhas "- " da seção. Só preenche o formulário: a pessoa revisa antes de gerar.
 */

export interface ServiceRef {
  service_id: string;
  name: string;
  aliases?: string[];
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const clean = (s: string) => s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();

export function extractIncludes(markdown: string, services: ServiceRef[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const sections = markdown.split(/^## /m).slice(1);
  for (const section of sections) {
    const [heading = '', ...rest] = section.split('\n');
    // "1. Landing Page — R$ 897" → "landing page"; "Google Meu Negócio (avulso)" → "google meu negocio"
    const title = norm(
      heading
        .replace(/^\d+\.\s*/, '')
        .split(/\s[—–-]\s/)[0]!
        .replace(/\(.*?\)/g, ''),
    );
    if (!title) continue;
    const names = (s: ServiceRef) => [s.name, ...(s.aliases ?? [])].map(norm);
    // exato antes de prefixo: "site completo" é apelido exato de um serviço e prefixo de outro
    const service =
      services.find((s) => names(s).includes(title)) ??
      services.find((s) => names(s).some((n) => n.startsWith(`${title} `)));
    if (!service || out[service.service_id]) continue;
    const items = rest
      .filter((l) => /^\s*-\s+/.test(l))
      .map((l) => clean(l.replace(/^\s*-\s+/, '')))
      .filter(Boolean)
      .slice(0, 30);
    if (items.length) out[service.service_id] = items;
  }
  return out;
}
