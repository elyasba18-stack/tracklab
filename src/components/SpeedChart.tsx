import { formatDuration } from '../utils/metrics';
import type { TrackAnalysis } from '../utils/telemetry';

/**
 * Graphique vitesse / temps d'une course (V8.1), SVG léger sans dépendance.
 * Les phases de fort ralentissement ou d'arrêt sont surlignées ; la ligne pointillée
 * marque la vitesse moyenne.
 */

const W = 340;
const H = 150;
const PAD = { left: 6, right: 46, top: 12, bottom: 22 };

const kmh = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 1 });

export function SpeedChart({ analysis }: { analysis: TrackAnalysis }) {
  const { series, slowdowns, avgSpeedKmh, maxSpeedKmh } = analysis;
  if (series.length < 2) return <p className="section-note">Pas assez de points pour tracer la vitesse.</p>;

  const totalSec = series[series.length - 1]!.tSec || 1;
  const yMax = Math.max(5, Math.ceil((maxSpeedKmh * 1.1) / 5) * 5);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + (t / totalSec) * plotW;
  const y = (v: number) => PAD.top + plotH - (Math.min(v, yMax) / yMax) * plotH;
  const line = series.map((p) => `${x(p.tSec).toFixed(1)},${y(p.speedKmh).toFixed(1)}`).join(' ');
  const area = `${x(0).toFixed(1)},${y(0).toFixed(1)} ${line} ${x(totalSec).toFixed(1)},${y(0).toFixed(1)}`;

  const label = `Vitesse au fil de la course, de 0 à ${kmh(maxSpeedKmh)} km/h, moyenne ${kmh(avgSpeedKmh)} km/h, ${slowdowns.length} ralentissement${slowdowns.length > 1 ? 's' : ''}.`;

  return (
    <figure className="speed-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {slowdowns.map((s) => (
          <rect key={s.startSec} className="speed-chart-slow" x={x(s.startSec)} y={PAD.top} width={Math.max(2, x(s.endSec) - x(s.startSec))} height={plotH} rx={3} />
        ))}
        <line className="speed-chart-axis" x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} />
        <polygon className="speed-chart-area" points={area} />
        <polyline className="speed-chart-line" points={line} />
        <line className="speed-chart-avg" x1={PAD.left} x2={W - PAD.right} y1={y(avgSpeedKmh)} y2={y(avgSpeedKmh)} />
        <text className="speed-chart-label num" x={W - PAD.right + 6} y={PAD.top + 4}>
          {yMax} km/h
        </text>
        <text className="speed-chart-label num" x={W - PAD.right + 6} y={y(avgSpeedKmh) + 4}>
          moy. {kmh(avgSpeedKmh)}
        </text>
        <text className="speed-chart-label num" x={PAD.left} y={H - 6}>
          0:00
        </text>
        <text className="speed-chart-label num" x={W - PAD.right} y={H - 6} textAnchor="end">
          {formatDuration(totalSec)}
        </text>
      </svg>
      {slowdowns.length > 0 && <figcaption className="section-note">Zones rouges : fort ralentissement ou arrêt.</figcaption>}
    </figure>
  );
}
