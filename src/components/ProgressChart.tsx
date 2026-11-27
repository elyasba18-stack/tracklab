import { useEffect, useMemo, useState, type PointerEvent } from 'react';

/**
 * Graphique en courbes SVG, sans dépendance : plusieurs séries, ligne cible en
 * pointillés, lecture au toucher (glisser le doigt pour parcourir les points).
 * Grille interne 340 × 190, mise à l'échelle uniforme (`width: 100%`).
 */

export interface ChartPoint {
  x: number;
  y: number;
}

export interface ChartSeries {
  id: string;
  points: readonly ChartPoint[];
  color: string;
  strokeWidth?: number;
  showDots?: boolean;
  opacity?: number;
}

export interface ChartTarget {
  y: number;
  color: string;
  label: string;
}

interface ProgressChartProps {
  series: readonly ChartSeries[];
  target?: ChartTarget | null;
  /** Série parcourue au toucher (par défaut : la dernière). */
  interactiveSeriesId?: string;
  formatY: (y: number) => string;
  formatX: (x: number) => string;
  ariaLabel: string;
  /** Texte affiché sans données : dire quoi faire pour en obtenir. */
  emptyMessage?: string;
}

const W = 340;
const H = 190;
const PAD = { left: 6, right: 44, top: 14, bottom: 24 };
const PLOT_W = W - PAD.left - PAD.right;
const PLOT_H = H - PAD.top - PAD.bottom;

export function ProgressChart({
  series,
  target,
  interactiveSeriesId,
  formatY,
  formatX,
  ariaLabel,
  emptyMessage = 'Pas encore assez de données.',
}: ProgressChartProps) {
  const active = series.find((s) => s.id === interactiveSeriesId) ?? series[series.length - 1];
  const activePoints = active?.points ?? [];
  const [selected, setSelected] = useState<number | null>(null);

  // Nouvelle série affichée : la lecture revient au dernier point.
  useEffect(() => setSelected(null), [active?.id, activePoints.length]);

  const domain = useMemo(() => {
    const xs = series.flatMap((s) => s.points.map((p) => p.x));
    const ys = series.flatMap((s) => s.points.map((p) => p.y));
    if (target) ys.push(target.y);
    if (xs.length === 0 || ys.length === 0) return null;
    let minX = Math.min(...xs);
    let maxX = Math.max(...xs);
    if (minX === maxX) {
      minX -= 1;
      maxX += 1;
    }
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const span = maxY - minY || Math.max(1, Math.abs(maxY) * 0.05);
    return { minX, maxX, minY: minY - span * 0.15, maxY: maxY + span * 0.15 };
  }, [series, target]);

  if (!domain || !active || activePoints.length === 0) {
    return <div className="chart-empty muted">{emptyMessage}</div>;
  }

  const sx = (x: number) => PAD.left + ((x - domain.minX) / (domain.maxX - domain.minX)) * PLOT_W;
  const sy = (y: number) => PAD.top + (1 - (y - domain.minY) / (domain.maxY - domain.minY)) * PLOT_H;
  const path = (points: readonly ChartPoint[]) =>
    points.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`).join(' ');

  const index = Math.min(selected ?? activePoints.length - 1, activePoints.length - 1);
  const current = activePoints[index]!;

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    let nearest = 0;
    let distance = Infinity;
    activePoints.forEach((p, i) => {
      const d = Math.abs(sx(p.x) - x);
      if (d < distance) {
        distance = d;
        nearest = i;
      }
    });
    setSelected(nearest);
  };

  const gridValues = [0, 0.5, 1].map((t) => domain.minY + (domain.maxY - domain.minY) * (0.15 + t * 0.7));

  return (
    <div className="chart">
      <div className="chart-readout">
        <span className="chart-readout-value num" style={{ color: active.color }}>
          {formatY(current.y)}
        </span>
        <span className="chart-readout-date num">{formatX(current.x)}</span>
      </div>
      <svg
        className="chart-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={ariaLabel}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pick(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'mouse') pick(e);
        }}
      >
        {gridValues.map((v) => (
          <g key={v}>
            <line className="chart-grid" x1={PAD.left} x2={PAD.left + PLOT_W} y1={sy(v)} y2={sy(v)} />
            <text className="chart-label num" x={W - 2} y={sy(v) + 3} textAnchor="end">
              {formatY(v)}
            </text>
          </g>
        ))}

        {target && (
          <g>
            <line
              className="chart-target"
              x1={PAD.left}
              x2={PAD.left + PLOT_W}
              y1={sy(target.y)}
              y2={sy(target.y)}
              style={{ stroke: target.color }}
            />
            <text className="chart-label chart-label--target num" x={PAD.left + 2} y={sy(target.y) - 4} style={{ fill: target.color }}>
              {target.label}
            </text>
          </g>
        )}

        {series.map((s) => (
          <g key={s.id} style={{ opacity: s.opacity ?? 1 }}>
            {s.points.length > 1 && (
              <path d={path(s.points)} className="chart-line" style={{ stroke: s.color, strokeWidth: s.strokeWidth ?? 2 }} />
            )}
            {(s.showDots || s.points.length === 1) &&
              s.points.map((p) => (
                <circle key={p.x} cx={sx(p.x)} cy={sy(p.y)} r={Math.max(2.2, (s.strokeWidth ?? 2) * 1.3)} style={{ fill: s.color }} />
              ))}
          </g>
        ))}

        <line className="chart-cursor" x1={sx(current.x)} x2={sx(current.x)} y1={PAD.top} y2={PAD.top + PLOT_H} />
        <circle className="chart-focus" cx={sx(current.x)} cy={sy(current.y)} r={5} style={{ stroke: active.color }} />

        <text className="chart-label num" x={PAD.left} y={H - 6}>
          {formatX(activePoints[0]!.x)}
        </text>
        <text className="chart-label num" x={PAD.left + PLOT_W} y={H - 6} textAnchor="end">
          {formatX(activePoints[activePoints.length - 1]!.x)}
        </text>
      </svg>
    </div>
  );
}
