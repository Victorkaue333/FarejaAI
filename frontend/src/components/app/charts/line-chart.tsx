import { cn } from '@/lib/utils';

export interface LineSeries {
  key: string;
  label: string;
  /** Classes de token: stroke-chart-1 / fill-chart-1 etc. */
  strokeClass: string;
  fillClass: string;
  dashed?: boolean;
  area?: boolean;
}

export interface LinePoint {
  label: string;
  values: Record<string, number>;
}

const W = 560;
const H = 220;
const PAD = { top: 12, right: 12, bottom: 28, left: 36 };

/**
 * Gráfico de linhas em SVG puro (sem biblioteca). Cores via tokens; a terceira série usa
 * tracejado para não depender só da cor. A tabela oculta dá o mesmo dado a leitores de tela.
 */
export function LineChart({
  title,
  series,
  points,
  yMax,
  className,
}: {
  title: string;
  series: LineSeries[];
  points: LinePoint[];
  yMax?: number;
  className?: string;
}) {
  const raw = Math.max(1, ...points.flatMap((p) => Object.values(p.values)));
  // escala "redonda": 4 intervalos múltiplos de 5
  const max = yMax ?? Math.ceil((raw * 1.05) / 20) * 20;
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (points.length <= 1 ? 0 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(max * t));

  return (
    <figure className={cn('relative min-w-0', className)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} className="h-auto w-full">
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              className="stroke-chart-grid"
              strokeWidth={1}
            />
            <text
              x={PAD.left - 8}
              y={y(t) + 4}
              textAnchor="end"
              className="fill-muted-foreground text-[11px]"
            >
              {t}
            </text>
          </g>
        ))}
        {points.map((p, i) => (
          <text
            key={p.label}
            x={x(i)}
            y={H - 8}
            textAnchor="middle"
            className="fill-muted-foreground text-[11px]"
          >
            {p.label}
          </text>
        ))}
        {series.map((s) => {
          const coords = points.map((p, i) => [x(i), y(p.values[s.key] ?? 0)] as const);
          const d = coords.map(([cx, cy], i) => `${i ? 'L' : 'M'}${cx},${cy}`).join(' ');
          const first = coords[0];
          const last = coords[coords.length - 1];
          return (
            <g key={s.key}>
              {s.area && first && last && (
                <path
                  d={`${d} L${last[0]},${y(0)} L${first[0]},${y(0)} Z`}
                  className="fill-chart-area"
                  opacity={0.7}
                />
              )}
              <path
                d={d}
                fill="none"
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeDasharray={s.dashed ? '6 4' : undefined}
                className={s.strokeClass}
              />
              {coords.map(([cx, cy], i) => (
                <circle
                  key={i}
                  cx={cx}
                  cy={cy}
                  r={3.5}
                  strokeWidth={2}
                  className={cn(s.strokeClass, 'fill-card')}
                />
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <svg width="18" height="8" aria-hidden="true">
              <line
                x1="0"
                x2="18"
                y1="4"
                y2="4"
                strokeWidth={3}
                strokeDasharray={s.dashed ? '5 3' : undefined}
                className={s.strokeClass}
              />
            </svg>
            {s.label}
          </span>
        ))}
      </figcaption>
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">Dia</th>
              {series.map((s) => (
                <th key={s.key} scope="col">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.label}>
                <th scope="row">{p.label}</th>
                {series.map((s) => (
                  <td key={s.key}>{p.values[s.key] ?? 0}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
