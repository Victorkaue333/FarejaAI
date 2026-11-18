'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  Map,
  useMap,
  type AdvancedMarkerProps,
} from '@vis.gl/react-google-maps';
import { MarkerClusterer, type Marker } from '@googlemaps/markerclusterer';
import type { LeadCandidate } from '@/lib/api/contracts';
import { GOOGLE_MAPS_API_KEY, GOOGLE_MAPS_MAP_ID } from '@/lib/env';
import { cn } from '@/lib/utils';
import { MARKER_STYLE, mapMarkerKind } from '../lib/display';

/**
 * Mapa Google (FR-PROS-004). Carregado por import dinâmico só nesta rota e só quando
 * NEXT_PUBLIC_GOOGLE_MAPS_API_KEY existe; o estilo vem do Map ID, não do código.
 * A atribuição exigida é desenhada pelo próprio Maps JavaScript API.
 * shortcut: este caminho não foi exercitado sem chave real; validar com chave de dev.
 */
export default function ProspectMap({
  candidates,
  selectedId,
  onSelect,
}: {
  candidates: LeadCandidate[];
  selectedId: string | null;
  onSelect: (placeId: string) => void;
}) {
  const located = candidates.filter((c) => c.location);
  const center = located[0]?.location ?? { lat: -15.78, lng: -47.93 };
  return (
    <APIProvider apiKey={GOOGLE_MAPS_API_KEY} language="pt-BR" region="BR">
      <Map
        mapId={GOOGLE_MAPS_MAP_ID || undefined}
        defaultCenter={center}
        defaultZoom={12}
        gestureHandling="cooperative"
        className="h-full w-full"
        reuseMaps
      >
        <ClusteredMarkers candidates={located} selectedId={selectedId} onSelect={onSelect} />
      </Map>
    </APIProvider>
  );
}

function ClusteredMarkers({
  candidates,
  selectedId,
  onSelect,
}: {
  candidates: LeadCandidate[];
  selectedId: string | null;
  onSelect: (placeId: string) => void;
}) {
  const map = useMap();
  const [markers, setMarkers] = useState<Record<string, Marker>>({});
  const clusterer = useRef<MarkerClusterer | null>(null);

  useEffect(() => {
    if (!map) return;
    clusterer.current = new MarkerClusterer({ map });
    return () => clusterer.current?.clearMarkers();
  }, [map]);

  useEffect(() => {
    clusterer.current?.clearMarkers();
    clusterer.current?.addMarkers(Object.values(markers));
  }, [markers]);

  const refs = useMemo(
    () =>
      Object.fromEntries(
        candidates.map((c) => [
          c.place_id,
          ((marker: Marker | null) =>
            setMarkers((prev) => {
              if ((marker && prev[c.place_id]) || (!marker && !prev[c.place_id])) return prev;
              if (marker) return { ...prev, [c.place_id]: marker };
              const next = { ...prev };
              delete next[c.place_id];
              return next;
            })) as AdvancedMarkerProps['ref'],
        ]),
      ),
    [candidates],
  );

  return (
    <>
      {candidates.map((c) => (
        <AdvancedMarker
          key={c.place_id}
          ref={refs[c.place_id]}
          position={c.location!}
          title={`${c.display_name} — ${MARKER_STYLE[mapMarkerKind(c)].label}, score ${c.score}`}
          onClick={() => onSelect(c.place_id)}
        >
          <span
            className={cn(
              'tabular flex h-7 min-w-9 items-center justify-center rounded-full border-2 border-card px-1.5 text-xs font-semibold shadow-card',
              MARKER_STYLE[mapMarkerKind(c)].className,
              selectedId === c.place_id && 'ring-2 ring-ring ring-offset-2',
            )}
          >
            {c.score}
          </span>
        </AdvancedMarker>
      ))}
    </>
  );
}
