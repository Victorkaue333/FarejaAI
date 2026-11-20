'use client';

import 'leaflet/dist/leaflet.css';
import { divIcon, latLngBounds, type DivIcon } from 'leaflet';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Marker, TileLayer, useMap } from 'react-leaflet';
import type { LeadCandidate } from '@/lib/api/contracts';
import { cn } from '@/lib/utils';
import { markerStyle } from '../lib/display';

const BRAZIL = { lat: -15.78, lng: -47.93 };

// Nome vem de texto coletado e entra em innerHTML do divIcon.
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/**
 * Enquadra os pinos quando a lista muda. Com `fitKey` (pinos chegando ao vivo) enquadra só uma vez por
 * chave, para não brigar com o zoom/arrasto de quem está olhando o mapa.
 */
function FitBounds({ candidates, fitKey }: { candidates: LeadCandidate[]; fitKey?: string }) {
  const map = useMap();
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    if (candidates.length === 0) return;
    if (fitKey !== undefined) {
      if (fitted.current === fitKey) return;
      fitted.current = fitKey;
    }
    const bounds = latLngBounds(candidates.map((c) => [c.location!.lat, c.location!.lng]));
    map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 });
  }, [map, candidates, fitKey]);
  return null;
}

/**
 * O Leaflet só recalcula o tamanho no resize da janela. Quando o contêiner muda sozinho (troca de
 * breakpoint, barra lateral recolhida, painel aberto) sobrava faixa cinza sem tiles e o mapa deslocado.
 */
function InvalidateOnResize() {
  const map = useMap();
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}

/**
 * Mapa sem Google (FR-PROS-004 com dados abertos): Leaflet + tiles do OpenStreetMap, atribuição
 * "© OpenStreetMap contributors" sempre visível (exigida pela ODbL e pela política de tiles).
 * Pinos com as mesmas cores e rótulos do mapa Google (MARKER_STYLE); maps_scraper usa a temperatura.
 * shortcut: tiles do servidor público tile.openstreetmap.org (uso leve); trocar por provedor próprio se o volume crescer.
 */
export default function OsmMap({
  candidates,
  selectedId,
  onSelect,
  fitKey,
}: {
  candidates: LeadCandidate[];
  selectedId: string | null;
  onSelect: (placeId: string) => void;
  fitKey?: string;
}) {
  const located = useMemo(() => candidates.filter((c) => c.location), [candidates]);
  // Mesmo HTML → mesmo ícone: o polling não recria o elemento do pino (o foco do teclado não se perde).
  const [icons] = useState(() => new Map<string, DivIcon>());
  const iconFor = (html: string) => {
    let icon = icons.get(html);
    if (!icon) {
      icon = divIcon({ className: '', html, iconSize: [36, 28], iconAnchor: [18, 14] });
      icons.set(html, icon);
    }
    return icon;
  };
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
      <InvalidateOnResize />
      <FitBounds candidates={located} fitKey={fitKey} />
      {located.map((c) => {
        const style = markerStyle(c);
        const name = `${c.display_name} — ${style.label}, score ${c.score}`;
        const pill = cn(
          'tabular flex h-7 min-w-9 items-center justify-center border-2 border-card px-1.5 text-xs font-semibold shadow-card',
          style.className,
          selectedId === c.place_id && 'ring-2 ring-ring ring-offset-2',
        );
        return (
          <Marker
            key={c.place_id}
            position={[c.location!.lat, c.location!.lng]}
            title={name}
            alt={name}
            keyboard
            // divIcon com className vazio: usa o mesmo pino em pílula do mapa Google (sem imagens do Leaflet).
            // `alt` só vale para ícone <img>: o nome acessível do botão vem do texto sr-only.
            icon={iconFor(
              `<span class="${pill}"><span aria-hidden="true">${c.score}</span><span class="sr-only">${escapeHtml(name)}</span></span>`,
            )}
            eventHandlers={{ click: () => onSelect(c.place_id) }}
          />
        );
      })}
    </MapContainer>
  );
}
