'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/ui/skeleton';
import type { LeadCandidate } from '@/lib/api/contracts';
import { GOOGLE_MAPS_API_KEY } from '@/lib/env';
import { cn } from '@/lib/utils';
import { MARKER_STYLE, mapMarkerKind, type MapMarkerKind } from '@/features/prospeccao/lib/display';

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

/** Legenda contada sobre os mesmos pinos do mapa (só os com localização). */
function MapLegend({ candidates }: { candidates: LeadCandidate[] }) {
  const counts: Record<MapMarkerKind, number> = { potential: 0, no_site: 0, previous: 0, other: 0 };
  for (const c of candidates) if (c.location) counts[mapMarkerKind(c)] += 1;
  const kinds = (Object.keys(MARKER_STYLE) as MapMarkerKind[]).filter((k) => counts[k] > 0);
  if (kinds.length === 0) return null;
  return (
    <div className="absolute top-3 right-3 z-[1000] rounded-lg border border-border bg-card p-3 text-xs shadow-card">
      <p className="mb-1.5 text-sm font-semibold">Empresas no mapa</p>
      <ul className="flex flex-col gap-1">
        {kinds.map((k) => (
          <li key={k} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                'size-3 rounded-full border border-border-strong',
                MARKER_STYLE[k].className,
              )}
            />
            {MARKER_STYLE[k].label} ({counts[k]})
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
}: {
  candidates: LeadCandidate[];
  selectedId: string | null;
  onSelect: (placeId: string) => void;
  /** Fonte OpenStreetMap: mapa Leaflet mesmo com chave Google. */
  osm?: boolean;
}) {
  const MapView = hasMapsKey() && !osm ? ProspectMap : OsmMap;
  return (
    <section
      aria-label="Mapa de resultados"
      // isolate: o z-index interno do Leaflet (400+) não passa por cima do Sheet nem dos menus.
      className="relative isolate h-72 w-full min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-card sm:h-96 xl:h-full xl:min-h-96"
    >
      <MapView candidates={candidates} selectedId={selectedId} onSelect={onSelect} />
      <MapLegend candidates={candidates} />
    </section>
  );
}
