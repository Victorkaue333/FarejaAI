'use client';

import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { BarChart3, LineChart as LineIcon } from 'lucide-react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface TimeSeries {
  key: string;
  label: string;
  /** Classes de token: fill-chart-1 / stroke-chart-1 / bg-chart-1. */
  fillClass: string;
  strokeClass: string;
  swatchClass: string;
  /** Tracejado no modo linhas: identidade que não depende só da cor. */
  dashed?: boolean;
  /** Texto do valor no tooltip e na tabela (padrão: número). */
  format?: (point: TimePoint) => string;
}

export interface TimePoint {
  /** Rótulo curto do eixo X (ex.: "07/03"). */
  label: string;
  /** Rótulo completo do tooltip/tabela (ex.: "sáb., 07/03"). */
  detail: string;
  values: Record<string, number>;
}

const H = 240;
const PAD = { top: 12, right: 8, bottom: 28, left: 36 };
const MIN_LABEL_GAP = 44;

/** Escala "redonda": 4 intervalos de 1, 2, 2,5 ou 5 × 10^k (inteiros, contagens). */
function niceMax(raw: number) {
  const step0 = Math.max(1, raw / 4);
  const pow = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10]
    .map((m) => m * pow)
    .find((s) => s >= step0 && Number.isInteger(s));
  return (step ?? Math.ceil(step0)) * 4;
}

/** Barra com a ponta de dado arredondada (4px) e a base reta, ancorada no eixo. */
const barPath = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
};

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * Série temporal em SVG próprio (sem biblioteca): barras agrupadas por padrão (séries são eventos
 * diferentes, não partes de um total) ou linhas; legenda clicável liga/desliga séries; tooltip por
 * hover, foco e setas do teclado; tabela oculta para leitores de tela. Sem animação.
 */
export function TimeSeriesChart({
  title,
  series,
  points,
  className,
}: {
  title: string;
  series: TimeSeries[];
  points: TimePoint[];
  className?: string;
}) {
  const [mode, setMode] = useState<'bars' | 'lines'>('bars');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<number | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>();

  const visible = series.filter((s) => !hidden.has(s.key));
  const max = niceMax(
    Math.max(1, ...points.flatMap((p) => visible.map((s) => p.values[s.key] ?? 0))),
  );
  const innerW = Math.max(0, width - PAD.left - PAD.right);
  const innerH = H - PAD.top - PAD.bottom;
  const n = Math.max(1, points.length);
  const band = innerW / n;
  const cx = (i: number) => PAD.left + band * (i + 0.5);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const every = Math.max(1, Math.ceil(MIN_LABEL_GAP / Math.max(1, band)));
  const groupW = Math.min(band * 0.78, 64);
  const barW = visible.length
    ? Math.max(1, (groupW - (visible.length - 1) * 2) / visible.length)
    : 0;

  const toggle = (key: string) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(key)) next.delete(key);
      else if (series.length - next.size > 1) next.add(key); // pelo menos uma série visível
      return next;
    });

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End')
      return;
    e.preventDefault();
    setActive((a) => {
      if (e.key === 'Home') return 0;
      if (e.key === 'End') return points.length - 1;
      const cur = a ?? (e.key === 'ArrowRight' ? -1 : points.length);
      return Math.min(points.length - 1, Math.max(0, cur + (e.key === 'ArrowRight' ? 1 : -1)));
    });
  };

  const tip = active !== null ? points[active] : undefined;
  const tipLeft =
    active !== null ? Math.min(Math.max(cx(active), 90), Math.max(90, width - 90)) : 0;
  const value = (s: TimeSeries, p: TimePoint) =>
    s.format ? s.format(p) : formatNumber(p.values[s.key] ?? 0);

  return (
    <figure className={cn('flex min-w-0 flex-col gap-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ul className="flex flex-wrap gap-1.5" aria-label="Séries (clique para mostrar ou ocultar)">
          {series.map((s) => {
            const on = !hidden.has(s.key);
            return (
              <li key={s.key}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(s.key)}
                  className={cn(
                    'inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium',
                    on
                      ? 'border-border-strong text-foreground'
                      : 'border-border text-muted-foreground line-through',
                  )}
                >
                  {mode === 'bars' ? (
                    <span
                      className={cn('size-2.5 rounded-[2px]', s.swatchClass, !on && 'opacity-40')}
                      aria-hidden="true"
                    />
                  ) : (
                    <svg
                      width="16"
                      height="8"
                      aria-hidden="true"
                      className={cn(!on && 'opacity-40')}
                    >
                      <line
                        x1="0"
                        x2="16"
                        y1="4"
                        y2="4"
                        strokeWidth={2}
                        strokeDasharray={s.dashed ? '4 3' : undefined}
                        className={s.strokeClass}
                      />
                    </svg>
                  )}
                  {s.label}
                </button>
              </li>
            );
          })}
        </ul>
        <ToggleGroup
          type="single"
          value={mode}
          onValueChange={(v) => v && setMode(v as 'bars' | 'lines')}
          aria-label="Tipo de gráfico"
          className="rounded-lg border border-border-strong p-0.5"
        >
          <ToggleGroupItem
            value="bars"
            className="h-8 px-2.5 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
          >
            <BarChart3 aria-hidden="true" /> Barras
          </ToggleGroupItem>
          <ToggleGroupItem
            value="lines"
            className="h-8 px-2.5 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
          >
            <LineIcon aria-hidden="true" /> Linhas
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div ref={ref} className="relative w-full" style={{ height: H }}>
        {width > 0 && (
          <svg
            width={width}
            height={H}
            role="group"
            aria-label={`${title}. Use as setas para percorrer os dias.`}
            tabIndex={0}
            onKeyDown={onKey}
            onBlur={() => setActive(null)}
            onMouseLeave={() => setActive(null)}
            className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <g key={t}>
                <line
                  x1={PAD.left}
                  x2={width - PAD.right}
                  y1={y(max * t)}
                  y2={y(max * t)}
                  className="stroke-chart-grid"
                  strokeWidth={1}
                />
                <text
                  x={PAD.left - 6}
                  y={y(max * t) + 4}
                  textAnchor="end"
                  className="fill-muted-foreground text-[11px]"
                >
                  {formatNumber(max * t)}
                </text>
              </g>
            ))}
            {active !== null &&
              (mode === 'bars' ? (
                <rect
                  x={cx(active) - band / 2}
                  y={PAD.top}
                  width={band}
                  height={innerH}
                  className="fill-muted"
                  opacity={0.6}
                />
              ) : (
                <line
                  x1={cx(active)}
                  x2={cx(active)}
                  y1={PAD.top}
                  y2={PAD.top + innerH}
                  className="stroke-border-strong"
                  strokeWidth={1}
                />
              ))}
            {points.map((p, i) =>
              i % every === 0 ? (
                <text
                  key={p.detail}
                  x={cx(i)}
                  y={H - 8}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[11px]"
                >
                  {p.label}
                </text>
              ) : null,
            )}
            {mode === 'bars'
              ? points.map((p, i) =>
                  visible.map((s, j) => {
                    const v = p.values[s.key] ?? 0;
                    if (!v) return null;
                    const x = cx(i) - groupW / 2 + j * (barW + 2);
                    return (
                      <path
                        key={`${p.detail}-${s.key}`}
                        d={barPath(x, y(v), barW, y(0) - y(v))}
                        className={s.fillClass}
                      />
                    );
                  }),
                )
              : visible.map((s) => (
                  <g key={s.key}>
                    <path
                      d={points
                        .map((p, i) => `${i ? 'L' : 'M'}${cx(i)},${y(p.values[s.key] ?? 0)}`)
                        .join(' ')}
                      fill="none"
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeDasharray={s.dashed ? '6 4' : undefined}
                      className={s.strokeClass}
                    />
                    {points.length <= 31 &&
                      points.map((p, i) => (
                        <circle
                          key={p.detail}
                          cx={cx(i)}
                          cy={y(p.values[s.key] ?? 0)}
                          r={active === i ? 5 : 3.5}
                          strokeWidth={2}
                          className={cn(s.strokeClass, 'fill-card')}
                        />
                      ))}
                  </g>
                ))}
            {points.map((p, i) => (
              <rect
                key={`hit-${p.detail}`}
                x={cx(i) - band / 2}
                y={PAD.top}
                width={band}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setActive(i)}
              />
            ))}
          </svg>
        )}
        {tip && (
          <div
            role="status"
            className="pointer-events-none absolute top-1 z-10 w-44 -translate-x-1/2 rounded-md border border-border bg-popover p-2 text-xs text-popover-foreground shadow-md"
            style={{ left: tipLeft }}
          >
            <p className="mb-1 font-semibold">{tip.detail}</p>
            <ul className="flex flex-col gap-0.5">
              {visible.map((s) => (
                <li key={s.key} className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={cn('size-2 rounded-[2px]', s.swatchClass)}
                      aria-hidden="true"
                    />
                    {s.label}
                  </span>
                  <span className="tabular font-semibold">{value(s, tip)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <figcaption className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">Data</th>
              {series.map((s) => (
                <th key={s.key} scope="col">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.detail}>
                <th scope="row">{p.detail}</th>
                {series.map((s) => (
                  <td key={s.key}>{value(s, p)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  );
}
