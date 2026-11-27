import { useEffect, useState, type MouseEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getMuscleFatigue } from '../db/database';
import { MUSCLE_GROUPS, MUSCLE_LABELS, type MuscleGroup } from '../types/workout';
import {
  FATIGUE_STATUS_COLORS,
  FATIGUE_STATUS_LABELS,
  fatigueColor,
  type FatigueStatus,
  type MuscleFatigueMap,
} from '../utils/muscleFatigue';

/**
 * Carte anatomique vectorielle face / dos. Une demi-silhouette (côté gauche de
 * l'écran, x ≤ 100) est décrite une seule fois puis reflétée : symétrie parfaite
 * et tracés réduits de moitié. Grille : viewBox 200 × 390.
 *
 * Accessibilité / pouce : des zones de tap élargies (trait transparent épais)
 * entourent chaque muscle, et la liste des muscles (`MuscleList`) offre une
 * sélection alternative en lignes de 56 px.
 */

export type BodySide = 'front' | 'back';

/**
 * Fatigue musculaire en direct : recalculée à chaque changement de la base
 * (série validée…) et chaque minute (récupération dans le temps).
 */
export function useMuscleFatigue(): MuscleFatigueMap | undefined {
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    const id = window.setInterval(() => setMinute(Math.floor(Date.now() / 60_000)), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return useLiveQuery(() => getMuscleFatigue(Date.now()), [minute]);
}

interface Shape {
  muscle: MuscleGroup;
  d: string;
}

const HEAD = { cx: 100, cy: 26, rx: 15, ry: 19 };

const COMMON_BASE = [
  // cou
  'M90 42 C91 48 91 54 88 62 L100 62 L100 42 Z',
  // main
  'M41 197 C38 205 39 214 44 219 C49 217 52 207 52 197 C48 195 44 195 41 197 Z',
  // pied
  'M74 362 C70 369 70 376 76 379 L90 379 C92 373 91 366 88 362 Z',
];

const FRONT_BASE = [
  ...COMMON_BASE,
  // flanc / obliques
  'M72 114 C69 132 71 158 77 186 L85 181 C83 159 83 138 85 123 C81 121 76 118 72 114 Z',
  // bassin
  'M77 188 L85 183 C89 188 94 190 100 190 L100 208 C90 206 82 199 77 188 Z',
  // genou
  'M71 268 C76 279 90 280 95 270 L93 290 C88 294 78 294 73 290 Z',
];

const BACK_BASE = [
  ...COMMON_BASE,
  // lombaires
  'M91 118 C95 134 96 152 93 168 L100 171 L100 113 Z',
  // creux poplité
  'M74 271 C80 278 90 278 94 270 L91 288 C86 291 79 291 74 288 Z',
  // tendon d'Achille
  'M77 344 C79 350 80 356 79 362 L87 362 C87 356 88 349 90 338 Z',
];

const FRONT_SHAPES: readonly Shape[] = [
  { muscle: 'back_upper', d: 'M88 60 C84 63 77 65 71 66 C78 69 88 70 100 70 L100 62 Z' },
  { muscle: 'shoulders', d: 'M70 66 C61 67 55 74 53 84 C52 92 53 100 56 106 C61 100 66 94 71 88 C74 82 75 74 70 66 Z' },
  { muscle: 'chest', d: 'M100 72 L100 114 C92 118 80 118 73 112 C68 106 68 96 72 88 C78 79 88 73 100 72 Z' },
  { muscle: 'biceps', d: 'M56 110 C52 120 50 132 51 144 C55 148 61 147 64 143 C67 131 68 118 67 106 C63 104 59 106 56 110 Z' },
  { muscle: 'forearms', d: 'M50 150 C46 164 42 180 41 192 C45 195 50 195 53 192 C57 178 61 164 63 150 C59 147 54 147 50 150 Z' },
  { muscle: 'abs', d: 'M100 120 L100 184 C94 186 89 184 86 180 C84 160 84 140 86 124 C90 120 95 119 100 120 Z' },
  { muscle: 'quads', d: 'M77 192 C71 212 69 238 71 262 C75 272 88 274 95 266 C98 246 99 224 98 210 C90 206 82 200 77 192 Z' },
  { muscle: 'calves', d: 'M73 294 C69 310 69 330 73 352 C77 358 85 358 88 352 C92 330 93 312 90 294 C85 290 78 290 73 294 Z' },
];

const BACK_SHAPES: readonly Shape[] = [
  { muscle: 'back_upper', d: 'M100 46 C96 56 88 61 78 63 C72 65 72 72 78 77 C86 87 94 100 100 112 Z' },
  { muscle: 'shoulders', d: 'M70 66 C61 67 55 74 53 84 C52 92 53 100 56 106 C61 100 66 94 71 88 C74 82 75 74 70 66 Z' },
  { muscle: 'lats', d: 'M78 81 C71 91 68 105 70 120 C73 138 81 154 92 166 C96 150 95 132 90 118 C86 104 83 92 78 81 Z' },
  { muscle: 'triceps', d: 'M56 108 C52 120 51 134 52 146 C56 149 61 148 64 144 C67 130 68 116 67 104 C63 102 59 104 56 108 Z' },
  { muscle: 'forearms', d: 'M50 150 C46 164 42 180 41 192 C45 195 50 195 53 192 C57 178 61 164 63 150 C59 147 54 147 50 150 Z' },
  { muscle: 'glutes', d: 'M100 172 C90 168 80 172 76 184 C72 198 76 212 87 216 C94 218 100 213 100 205 Z' },
  { muscle: 'hamstrings', d: 'M76 219 C72 236 71 254 74 268 C80 275 90 274 94 266 C97 252 98 236 97 221 C90 224 82 223 76 219 Z' },
  { muscle: 'calves', d: 'M73 291 C67 305 67 323 73 340 C79 348 88 346 90 336 C93 318 92 302 88 291 C84 287 77 287 73 291 Z' },
];

/** Traits de détail (non cliquables) : segmentation des abdominaux. */
const FRONT_LINES = ['M86 141 L100 141', 'M86 161 L100 161'];

const SHAPES: Record<BodySide, { base: readonly string[]; shapes: readonly Shape[]; lines: readonly string[] }> = {
  front: { base: FRONT_BASE, shapes: FRONT_SHAPES, lines: FRONT_LINES },
  back: { base: BACK_BASE, shapes: BACK_SHAPES, lines: [] },
};

/** Faces sur lesquelles chaque muscle est visible. */
export const MUSCLE_SIDES: Readonly<Record<MuscleGroup, readonly BodySide[]>> = Object.fromEntries(
  MUSCLE_GROUPS.map((m) => [
    m,
    (['front', 'back'] as const).filter((side) => SHAPES[side].shapes.some((s) => s.muscle === m)),
  ]),
) as Record<MuscleGroup, BodySide[]>;

const SIDE_LABELS: Record<BodySide, string> = { front: 'Face', back: 'Dos' };

interface MuscleMapSVGProps {
  fatigue: MuscleFatigueMap | undefined;
  selected: MuscleGroup | null;
  onSelect: (muscle: MuscleGroup) => void;
  /** Version réduite (sélecteur d'exercice en séance). */
  compact?: boolean;
}

export function MuscleMapSVG({ fatigue, selected, onSelect, compact = false }: MuscleMapSVGProps) {
  const [side, setSide] = useState<BodySide>('front');

  // Sélection depuis la liste : on bascule sur la face où le muscle est visible.
  useEffect(() => {
    if (selected && !MUSCLE_SIDES[selected].includes(side)) {
      const target = MUSCLE_SIDES[selected][0];
      if (target) setSide(target);
    }
  }, [selected]);

  const { base, shapes, lines } = SHAPES[side];
  // Le muscle sélectionné est dessiné en dernier pour que son contour reste au-dessus.
  const ordered = [...shapes].sort((a, b) => Number(a.muscle === selected) - Number(b.muscle === selected));

  const handleClick = (e: MouseEvent<SVGSVGElement>) => {
    const target = (e.target as Element).closest('[data-muscle]');
    const muscle = target?.getAttribute('data-muscle');
    if (muscle && (MUSCLE_GROUPS as readonly string[]).includes(muscle)) onSelect(muscle as MuscleGroup);
  };

  const half = (
    <>
      {base.map((d) => (
        <path key={d} d={d} className="mm-base" />
      ))}
      {shapes.map((s) => (
        <path key={`hit-${s.muscle}`} d={s.d} data-muscle={s.muscle} className="mm-hit" />
      ))}
      {ordered.map((s) => (
        <path
          key={s.muscle}
          d={s.d}
          data-muscle={s.muscle}
          className={`mm-muscle${s.muscle === selected ? ' mm-muscle--selected' : ''}`}
          style={{ fill: fatigueColor(fatigue?.[s.muscle].percent ?? 0) }}
        />
      ))}
      {lines.map((d) => (
        <path key={d} d={d} className="mm-line" />
      ))}
    </>
  );

  return (
    <div className={`muscle-map${compact ? ' muscle-map--compact' : ''}`}>
      <div className="segmented" role="group" aria-label="Vue du corps">
        {(['front', 'back'] as const).map((s) => (
          <button key={s} type="button" className="segment" aria-pressed={side === s} onClick={() => setSide(s)}>
            {SIDE_LABELS[s]}
          </button>
        ))}
      </div>
      <svg
        className="muscle-map-svg"
        viewBox="0 0 200 390"
        role="img"
        aria-label={`Carte musculaire, vue de ${side === 'front' ? 'face' : 'dos'}`}
        onClick={handleClick}
      >
        <ellipse {...HEAD} className="mm-base" />
        <g>{half}</g>
        <g transform="matrix(-1 0 0 1 200 0)">{half}</g>
      </svg>
    </div>
  );
}

/** Légende des 4 états de fatigue. */
export function FatigueLegend() {
  return (
    <ul className="fatigue-legend" aria-label="Légende">
      {(Object.keys(FATIGUE_STATUS_LABELS) as FatigueStatus[]).map((status) => (
        <li key={status}>
          <span className="fatigue-dot" style={{ background: FATIGUE_STATUS_COLORS[status] }} />
          {FATIGUE_STATUS_LABELS[status]}
        </li>
      ))}
    </ul>
  );
}

interface MuscleListProps {
  fatigue: MuscleFatigueMap | undefined;
  selected: MuscleGroup | null;
  onSelect: (muscle: MuscleGroup) => void;
}

/** Sélection alternative au pouce : un muscle par ligne, du plus fatigué au plus frais. */
export function MuscleList({ fatigue, selected, onSelect }: MuscleListProps) {
  const muscles = [...MUSCLE_GROUPS].sort(
    (a, b) => (fatigue?.[b].percent ?? 0) - (fatigue?.[a].percent ?? 0) || MUSCLE_LABELS[a].localeCompare(MUSCLE_LABELS[b]),
  );
  return (
    <ul className="panel list">
      {muscles.map((m) => {
        const entry = fatigue?.[m];
        const percent = entry?.percent ?? 0;
        return (
          <li key={m}>
            <button type="button" className="list-row" aria-pressed={selected === m} onClick={() => onSelect(m)}>
              <span className="fatigue-dot" style={{ background: fatigueColor(percent) }} aria-hidden="true" />
              <span className="list-row-main">
                <span className="list-row-title">{MUSCLE_LABELS[m]}</span>
                <span className="list-row-sub">{entry ? FATIGUE_STATUS_LABELS[entry.status] : '—'}</span>
              </span>
              <span className="list-row-value num">{percent} %</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
