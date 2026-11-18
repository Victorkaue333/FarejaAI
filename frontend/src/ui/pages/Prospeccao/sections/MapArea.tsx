'use client';

import dynamic from 'next/dynamic';
import { MapPinOff } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import type { LeadCandidate } from '@/lib/api/contracts';
import { GOOGLE_MAPS_API_KEY } from '@/lib/env';

// Mapa só é baixado nesta rota e só quando há chave (DESIGN §12).
const ProspectMap = dynamic(() => import('@/features/prospeccao/components/prospect-map'), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-none" />,
});

export const hasMapsKey = () => GOOGLE_MAPS_API_KEY.length > 0;

export function MapArea({
  candidates,
  selectedId,
  onSelect,
}: {
  candidates: LeadCandidate[];
  selectedId: string | null;
  onSelect: (placeId: string) => void;
}) {
  return (
    <section
      aria-label="Mapa de resultados"
      className="relative h-72 min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-card sm:h-80 xl:h-full xl:min-h-80"
    >
      {hasMapsKey() ? (
        <ProspectMap candidates={candidates} selectedId={selectedId} onSelect={onSelect} />
      ) : (
        <div
          data-testid="map-placeholder"
          className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center [background:var(--map-placeholder)]"
        >
          <span className="flex size-12 items-center justify-center rounded-full bg-card shadow-card">
            <MapPinOff className="size-6" aria-hidden="true" />
          </span>
          <p className="rounded-md bg-card px-3 py-1 font-semibold">
            Mapa indisponível — chave não configurada
          </p>
          <p className="max-w-md rounded-md bg-card px-3 py-1 text-sm text-muted-foreground">
            Placeholder de desenvolvimento: defina NEXT_PUBLIC_GOOGLE_MAPS_API_KEY e
            NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID em frontend/.env.local. Dados da Places API só aparecem
            sobre o mapa Google, com atribuição.
          </p>
        </div>
      )}
    </section>
  );
}
