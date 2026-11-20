'use client';

import { useState } from 'react';
import { Building, Map as MapIcon, TriangleAlert } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { ScraperMode } from '@/lib/api/contracts';
import { cn } from '@/lib/utils';
import { NICHE_GROUPS } from '../lib/niches';
import { SCRAPER_TERMS_NOTICE } from '../lib/scraper';

export interface ScraperOptionsValue {
  mode: ScraperMode;
  enrich_contacts: boolean;
  read_reviews: boolean;
}

export const DEFAULT_SCRAPER_OPTIONS: ScraperOptionsValue = {
  mode: 'city',
  enrich_contacts: false,
  read_reviews: false,
};

const QUICK_NICHES = NICHE_GROUPS[0].items;
const QUICK_VISIBLE = 8;

/** Aviso fixo da coleta não oficial (decisão do dono): sempre visível quando a fonte é maps_scraper. */
export function ScraperTermsNotice({ className }: { className?: string }) {
  return (
    <p
      data-testid="scraper-terms"
      className={cn(
        'flex items-start gap-2 rounded-lg border border-attention bg-tint-attention px-3 py-2 text-sm',
        className,
      )}
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>
        <strong>{SCRAPER_TERMS_NOTICE}</strong> A coleta tem cota diária e intervalo mínimo entre
        buscas para conter o volume.
      </span>
    </p>
  );
}

/**
 * Opções da coleta maps_scraper (fluxo "Nova caçada" do Garimpo): nichos rápidos, modo de varredura e
 * as etapas opcionais (mais lentas), desligadas por padrão.
 */
export function ScraperOptions({
  value,
  onChange,
  segment,
  onPickNiche,
  neighborhoodEnabled,
}: {
  value: ScraperOptionsValue;
  onChange: (next: ScraperOptionsValue) => void;
  segment: string;
  onPickNiche: (niche: string) => void;
  neighborhoodEnabled: boolean;
}) {
  const [allNiches, setAllNiches] = useState(false);
  const niches = allNiches ? QUICK_NICHES : QUICK_NICHES.slice(0, QUICK_VISIBLE);
  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-2 text-sm font-medium">
          Nichos rápidos · {NICHE_GROUPS[0].label}
        </legend>
        <div className="flex flex-wrap gap-2">
          {niches.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={segment === n}
              onClick={() => onPickNiche(n)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                segment === n
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border-strong bg-card hover:bg-subtle',
              )}
            >
              {n}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setAllNiches((v) => !v)}
            aria-expanded={allNiches}
            className="rounded-md px-2 py-1 text-xs font-medium text-link underline underline-offset-2"
          >
            {allNiches ? 'Menos nichos' : `Ver todos (${QUICK_NICHES.length})`}
          </button>
        </div>
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <span id="mode-label" className="text-sm font-medium">
          Modo de varredura
        </span>
        <ToggleGroup
          type="single"
          variant="outline"
          aria-labelledby="mode-label"
          aria-describedby={neighborhoodEnabled ? undefined : 'mode-hint'}
          value={value.mode}
          onValueChange={(v) => v && onChange({ ...value, mode: v as ScraperMode })}
          className="w-full"
        >
          <ToggleGroupItem value="city" className="flex-1">
            <Building aria-hidden="true" /> Cidade inteira
          </ToggleGroupItem>
          <ToggleGroupItem value="neighborhoods" className="flex-1" disabled={!neighborhoodEnabled}>
            <MapIcon aria-hidden="true" /> Bairro a bairro
          </ToggleGroupItem>
        </ToggleGroup>
        {!neighborhoodEnabled && (
          <p id="mode-hint" className="text-xs text-muted-foreground">
            Bairro a bairro está desligado no servidor: multiplica as buscas no Google Maps e foge
            da contenção de volume. Peça ao admin se precisar.
          </p>
        )}
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">
          Etapas opcionais (deixam a busca mais lenta)
        </legend>
        <div className="flex items-start gap-2">
          <Checkbox
            id="opt-contacts"
            checked={value.enrich_contacts}
            onCheckedChange={(c) => onChange({ ...value, enrich_contacts: c === true })}
            aria-describedby="opt-contacts-hint"
          />
          <div className="flex flex-col">
            <Label htmlFor="opt-contacts">E-mails &amp; redes</Label>
            <span id="opt-contacts-hint" className="text-xs text-muted-foreground">
              Visita o site de cada empresa atrás de e-mails e redes sociais
            </span>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <Checkbox
            id="opt-reviews"
            checked={value.read_reviews}
            onCheckedChange={(c) => onChange({ ...value, read_reviews: c === true })}
            aria-describedby="opt-reviews-hint"
          />
          <div className="flex flex-col">
            <Label htmlFor="opt-reviews">Ler avaliações</Label>
            <span id="opt-reviews-hint" className="text-xs text-muted-foreground">
              Lê até 5 avaliações por empresa
            </span>
          </div>
        </div>
      </fieldset>
    </div>
  );
}
