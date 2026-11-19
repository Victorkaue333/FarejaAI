'use client';

import 'leaflet/dist/leaflet.css';
import { divIcon, latLngBounds } from 'leaflet';
import { useEffect, useMemo } from 'react';
import { MapContainer, Marker, TileLayer, useMap } from 'react-leaflet';
import type { LeadCandidate } from '@/lib/api/contracts';
import { cn } from '@/lib/utils';
import { MARKER_STYLE, mapMarkerKind } from '../lib/display';

const BRAZIL = { lat: -15.78, lng: -47.93 };

/** Enquadra os pinos quando a lista muda. */
function FitBounds({ candidates }: { candidates: LeadCandidate[] }) {
  const map = useMap();
  useEffect(() => {
    if (candidates.length === 0) return;
    const bounds = latLngBounds(candidates.map((c) => [c.location!.lat, c.location!.lng]));
    map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 });
  }, [map, candidates]);
  return null;
}

/**
 * Mapa sem Google (FR-PROS-004 com dados abertos): Leaflet + tiles do OpenStreetMap, atribuição
 * "© OpenStreetMap contributors" sempre visível (exigida pela ODbL e pela política de tiles).
 * Pinos com as mesmas cores e rótulos do mapa Google (MARKER_STYLE).
 * shortcut: tiles do servidor público tile.openstreetmap.org (uso leve); trocar por provedor próprio se o volume crescer.
 */
export default function OsmMap({
  candidates,
  selectedId,
  onSelect,
}: {
  candidates: LeadCandidate[];
  selectedId: string | null;
  onSelect: (placeId: string) => void;
}) {
  const located = useMemo(() => candidates.filter((c) => c.location), [candidates]);
  const center = located[0]?.location ?? BRAZIL;
  return (
    <MapContainer
      center={[center.lat, center.lng]}
      zoom={located.length ? 13 : 4}
      scrollWheelZoom={false}
      className="h-full w-full"
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
      />
      <FitBounds candidates={located} />
      {located.map((c) => {
        const kind = mapMarkerKind(c);
        const pill = cn(
          'tabular flex h-7 min-w-9 items-center justify-center rounded-full border-2 border-card px-1.5 text-xs font-semibold shadow-card',
          MARKER_STYLE[kind].className,
          selectedId === c.place_id && 'ring-2 ring-ring ring-offset-2',
        );
        return (
          <Marker
            key={c.place_id}
            position={[c.location!.lat, c.location!.lng]}
            title={`${c.display_name} — ${MARKER_STYLE[kind].label}, score ${c.score}`}
            alt={`${c.display_name} — ${MARKER_STYLE[kind].label}, score ${c.score}`}
            keyboard
            // divIcon com className vazio: usa o mesmo pino em pílula do mapa Google (sem imagens do Leaflet).
            icon={divIcon({
              className: '',
              html: `<span class="${pill}">${c.score}</span>`,
              iconSize: [36, 28],
              iconAnchor: [18, 14],
            })}
            eventHandlers={{ click: () => onSelect(c.place_id) }}
          />
        );
      })}
    </MapContainer>
  );
}
