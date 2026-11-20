import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEME_COLOR } from './theme-color';

/**
 * Verifica os tokens de cor (DESIGN §3, NFR-001): todo par texto/fundo dos dois temas
 * atinge WCAG AA e nenhum componente usa cor fora de tokens.css.
 */
const SRC = join(__dirname, '..');
const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Variáveis de todas as regras cuja lista de seletores contém `selector` (ex.: `:root, .x`). */
function block(selector: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const rule of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!rule[1]!.split(',').some((s) => s.trim() === selector)) continue;
    for (const m of rule[2]!.matchAll(/--([\w-]+):\s*([^;]+);/g)) vars[m[1]!] = m[2]!.trim();
  }
  return vars;
}

const light = block(':root');
const dark = { ...light, ...block('.dark') };
// Paleta local de Conversas (escopo `.conversas-theme`), por cima do tema do app
const conversasLight = { ...light, ...block('.conversas-theme') };
const conversasDark = { ...dark, ...block('.conversas-theme'), ...block('.dark .conversas-theme') };

function resolve(theme: Record<string, string>, name: string): string {
  let value = theme[name];
  for (let i = 0; value?.startsWith('var('); i++) {
    if (i > 10) throw new Error(`ciclo em --${name}`);
    value = theme[value.slice(6, -1)];
  }
  if (!value || !/^#[0-9a-f]{6}$/i.test(value))
    throw new Error(`--${name} não resolve para hex: ${value}`);
  return value;
}

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255]
    .map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    })
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
}

export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

const SURFACES = ['bg', 'surface', 'surface-subtle', 'surface-overlay', 'hover'];
const TINTS = ['tint-primary', 'tint-highlight', 'tint-attention', 'tint-info', 'tint-danger'];

// [texto, fundo, mínimo]
const pairs: [string, string, number][] = [
  ...[...SURFACES, ...TINTS].flatMap((bg): [string, string, number][] => [
    ['text', bg, 4.5],
    ['text-muted', bg, 4.5],
  ]),
  ['primary-foreground', 'primary', 4.5],
  ['highlight-foreground', 'highlight', 4.5],
  ['attention-foreground', 'attention', 4.5],
  ['info-foreground', 'info', 4.5],
  ['success-foreground', 'success', 4.5],
  ['danger-foreground', 'danger', 4.5],
  ['danger', 'surface', 4.5],
  ['danger', 'bg', 4.5],
  ['danger', 'tint-danger', 3],
  ['danger', 'surface-overlay', 4.5],
  ['link', 'bg', 4.5],
  ['link', 'surface', 4.5],
  ['link', 'surface-overlay', 4.5],
  ['sidebar-foreground', 'sidebar', 4.5],
  ['sidebar-muted', 'sidebar', 4.5],
  ['sidebar-active-foreground', 'sidebar-active', 4.5],
  ['sidebar-indicator', 'sidebar', 3],
  ['border-strong', 'bg', 3],
  ['border-strong', 'surface', 3],
  ['border-strong', 'surface-overlay', 3],
  ['focus-ring', 'bg', 3],
  ['focus-ring', 'surface', 3],
  ['focus-ring', 'surface-overlay', 3],
  ['primary', 'bg', 3],
  ['primary', 'surface', 3],
  ['chart-1', 'surface', 3],
  ['chart-2', 'surface', 3],
  ['chart-3', 'surface', 3],
];

// Tokens semânticos exigidos (shadcn + app) precisam resolver para cor nos dois temas.
const REQUIRED = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'muted',
  'muted-foreground',
  'border',
  'input',
  'primary',
  'primary-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'ring',
  'sidebar',
  'sidebar-foreground',
  'sidebar-active',
  'sidebar-active-foreground',
  'skeleton',
  'skeleton-highlight',
];

describe('fundo da página', () => {
  it('é #FFFFFF no claro e #212328 no escuro, igual ao themeColor do navegador', () => {
    expect(resolve(light, 'background')).toBe('#ffffff');
    expect(resolve(dark, 'background')).toBe('#212328');
    expect(THEME_COLOR).toEqual({ light: '#ffffff', dark: '#212328' });
  });

  it('não recebe gradiente decorativo', () => {
    expect(light['page-glow']).toBe('none');
    expect(dark['page-glow']).toBe('none');
  });
});

describe.each([
  ['claro', light],
  ['escuro', dark],
])('tokens do tema %s', (_name, theme) => {
  it.each(REQUIRED)('--%s resolve para hex', (name) => {
    expect(() => resolve(theme, name)).not.toThrow();
  });

  it('esqueleto visível sobre o cartão mesmo parado, e com brilho distinguível', () => {
    expect(contrast(resolve(theme, 'skeleton'), resolve(theme, 'surface'))).toBeGreaterThan(1.15);
    expect(
      contrast(resolve(theme, 'skeleton'), resolve(theme, 'skeleton-highlight')),
    ).toBeGreaterThan(1.1);
  });

  it.each(pairs)('%s sobre %s atinge %s:1', (fg, bg, min) => {
    const ratio = contrast(resolve(theme, fg), resolve(theme, bg));
    expect(ratio, `${fg}/${bg} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(min);
  });
});

// Conversas: todos os pares do app + chat, balões, campo e chip ativo.
const conversasPairs: [string, string, number][] = [
  ...pairs,
  ...['chat-bg', 'bubble-in', 'field'].flatMap((bg): [string, string, number][] => [
    ['text', bg, 4.5],
    ['text-muted', bg, 4.5],
  ]),
  ['text', 'bubble-out', 4.5],
  ['bubble-out-muted', 'bubble-out', 4.5],
  ['chip-active-foreground', 'chip-active', 4.5],
  // erro da revisão de envio no balão verde vai sobre --tint-danger (danger/bubble-out = 3,3:1)
  ['danger', 'bubble-in', 4.5],
  ['focus-ring', 'chat-bg', 3],
  ['focus-ring', 'surface-subtle', 3],
];

describe.each([
  ['claro', conversasLight],
  ['escuro', conversasDark],
])('paleta de Conversas no tema %s', (_name, theme) => {
  it.each(REQUIRED)('--%s resolve para hex', (name) => {
    expect(() => resolve(theme, name)).not.toThrow();
  });

  it('esqueleto visível sobre o cartão', () => {
    expect(contrast(resolve(theme, 'skeleton'), resolve(theme, 'surface'))).toBeGreaterThan(1.15);
  });

  it.each(conversasPairs)('%s sobre %s atinge %s:1', (fg, bg, min) => {
    const ratio = contrast(resolve(theme, fg), resolve(theme, bg));
    expect(ratio, `${fg}/${bg} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(min);
  });
});

describe('cor só em tokens.css', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (
        /\.(tsx?|css)$/.test(entry) &&
        !entry.endsWith('.test.ts') &&
        !entry.endsWith('.test.tsx')
      )
        files.push(path);
    }
  };
  walk(SRC);

  it('nenhum hex, rgb()/hsl()/oklch() ou cor nomeada do Tailwind fora de tokens.css', () => {
    const offenders = files
      .filter((f) => !f.endsWith('tokens.css') && !f.endsWith('theme-color.ts'))
      .flatMap((f) => {
        const text = readFileSync(f, 'utf8');
        const hits = [
          ...text.matchAll(
            /#[0-9a-fA-F]{3,8}\b(?![-\w])|\b(?:rgba?|hsla?|oklch)\(|\b(?:bg|text|border|fill|stroke|ring)-(?:white|black|(?:red|green|blue|gray|zinc|slate|neutral|stone|amber|emerald|teal|cyan|orange|yellow|sky)-\d{2,3})\b/g,
          ),
        ];
        return hits.map((m) => `${relative(SRC, f)}: ${m[0]}`);
      })
      // ids de elemento como "#conteudo" não são cor
      .filter((hit) => !/#conteudo/.test(hit));
    expect(offenders).toEqual([]);
  });
});
