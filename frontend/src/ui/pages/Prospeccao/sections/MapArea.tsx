'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/ui/skeleton';
import type { LeadCandidate } from '@/lib/api/contracts';
import { GOOGLE_MAPS_API_KEY } from '@/lib/env';
import { cn } from '@/lib/utils';
import { markerStyle } from '@/features/prospeccao/lib/display';

// Mapas só são baixados nesta rota (DESIGN §12): Google com chave e fonte Google; senão Leaflet + OSM.
const ProspectMap = dynamic(() => import('@/features/prospeccao/components/prospect-map'), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-none" />,
});
const OsmMap = dynamic(() => import('@/features/prospeccao/components/osm-map'), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-none" />,
});

export const hasMapsKey = () => GOOGLE_MAPS_API_KEY.length > 0;

/** Legenda contada sobre os mesmos pinos do mapa (só os com localização), com a forma de cada pino. */
function MapLegend({ candidates }: { candidates: LeadCandidate[] }) {
  const groups = new Map<string, { className: string; count: number }>();
  for (const c of candidates) {
    if (!c.location) continue;
    const s = markerStyle(c);
    const g = groups.get(s.label) ?? { className: s.className, count: 0 };
    g.count += 1;
    groups.set(s.label, g);
  }
  if (groups.size === 0) return null;
  return (
    <div className="absolute top-3 right-3 z-[1000] rounded-lg border border-border bg-card p-3 text-xs shadow-card">
      <p className="mb-2 text-sm font-medium">Empresas no mapa</p>
      <ul className="flex flex-col gap-1">
        {[...groups].map(([label, g]) => (
          <li key={label} className="flex items-center gap-2">
            <span aria-hidden="true" className={cn('size-3 shrink-0 border-2', g.className)} />
            {label} <span className="tabular ml-auto pl-2 text-muted-foreground">{g.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MapArea({
  candidates,
  selectedId,
  onSelect,
  osm = false,
  scraper = false,
  fitKey,
}: {
  candidates: LeadCandidate[];
  selectedId: string | null;
  onSelect: (placeId: string) => void;
  /** Fonte OpenStreetMap: mapa Leaflet mesmo com chave Google. */
  osm?: boolean;
  /** Fonte maps_scraper: sempre Leaflet (não é conteúdo da Places API), com aviso da origem. */
  scraper?: boolean;
  /** Pinos chegando ao vivo: enquadra uma vez por chave. */
  fitKey?: string;
}) {
  const google = hasMapsKey() && !osm && !scraper;
  return (
    <section
      aria-label="Mapa de resultados"
      // isolate: o z-index interno do Leaflet (400+) não passa por cima do Sheet nem dos menus.
      // Altura fixa por breakpoint: o mapa não estica com o formulário nem acompanha a rolagem.
      className="relative isolate h-72 w-full min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-card sm:h-96 xl:h-[32rem]"
    >
      {google ? (
        <ProspectMap candidates={candidates} selectedId={selectedId} onSelect={onSelect} />
      ) : (
        <OsmMap
          candidates={candidates}
          selectedId={selectedId}
          onSelect={onSelect}
          fitKey={fitKey}
        />
      )}
      <MapLegend candidates={candidates} />
      {scraper && (
        <p className="absolute bottom-6 left-2 z-[1000] max-w-[70%] rounded-md border border-border bg-card px-2 py-1 text-[11px] leading-tight shadow-card">
          Empresas: dados do Google Maps (coleta não oficial). Mapa base © OpenStreetMap.
        </p>
      )}
    </section>
  );
}
