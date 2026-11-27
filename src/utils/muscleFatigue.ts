import {
  MUSCLE_GROUPS,
  type Exercise,
  type MuscleGroup,
  type TrackingMode,
  type WorkoutSet,
} from '../types/workout';

/**
 * Moteur de sollicitation / fatigue musculaire. Fonctions pures : l'horloge (`now`)
 * est toujours passée en paramètre, pour des résultats reproductibles et testables.
 *
 * Modèle :
 *   fatigue(muscle) = Σ  charge(série) × poids(muscle, exercice) × résiduel(heures)
 *                     ─────────────────────────────────────────────────────────── × 100
 *                                     capacité(muscle)
 *
 *   - seules les séries validées des 7 derniers jours (fenêtre glissante) comptent ;
 *   - charge = volume effectif en kg-équivalent (kg × reps, poids du corps, durée) ;
 *   - poids = 1 pour le muscle principal (1er de la liste), 0,5 pour les secondaires ;
 *   - résiduel = récupération progressive (courbe en S) : 100 % à 0 h, 0 % à 72 h ;
 *   - capacité = volume qui, réalisé à l'instant, sature le muscle (100 %).
 */

export const FATIGUE_WINDOW_HOURS = 7 * 24;
export const RECOVERY_HOURS = 72;
export const PRIMARY_WEIGHT = 1;
export const SECONDARY_WEIGHT = 0.5;

/** Poids de corps par défaut, en attendant le suivi du poids (V3). */
export const DEFAULT_BODYWEIGHT_KG = 70;
/** Part du poids de corps déplacée sur un exercice au poids du corps. */
export const BODYWEIGHT_FRACTION = 0.65;
/** Équivalence d'une seconde d'effort chronométré (gainage, cardio), en kg. */
export const DURATION_KG_PER_SECOND = 3;

/** Volume (kg-équivalent pondéré) qui amène un muscle frais à 100 %. Réglable. */
export const MUSCLE_CAPACITY_KG: Readonly<Record<MuscleGroup, number>> = {
  chest: 5000,
  back_upper: 5000,
  lats: 5000,
  shoulders: 3500,
  biceps: 2000,
  triceps: 2500,
  forearms: 1500,
  abs: 2000,
  quads: 9000,
  hamstrings: 5000,
  glutes: 8000,
  calves: 4000,
};

export type FatigueStatus = 'fresh' | 'recovering' | 'worked' | 'high';

export const FATIGUE_STATUS_LABELS: Readonly<Record<FatigueStatus, string>> = {
  fresh: 'Frais',
  recovering: 'Actif / récupération',
  worked: 'Sollicité',
  high: 'Fatigue élevée',
};

/** Bornes hautes (incluses) de chaque état, en %. */
export const FATIGUE_THRESHOLDS = { fresh: 20, recovering: 55, worked: 80 } as const;

export interface MuscleFatigue {
  muscle: MuscleGroup;
  /** 0 – 100, entier. */
  percent: number;
  status: FatigueStatus;
  /** Dernière série validée sollicitant ce muscle dans la fenêtre de 7 jours. */
  lastWorkedAt: number | null;
  lastWorkoutId: string | null;
  lastExerciseId: string | null;
}

export type MuscleFatigueMap = Record<MuscleGroup, MuscleFatigue>;

const HOUR_MS = 3_600_000;

/**
 * Part de fatigue restante `hoursAgo` heures après l'effort : courbe en S
 * (lente au début, rapide au milieu, douce à la fin), 1 → 0 sur 72 h.
 */
export function recoveryResidual(hoursAgo: number): number {
  const t = Math.min(1, Math.max(0, hoursAgo / RECOVERY_HOURS));
  return 1 - t * t * (3 - 2 * t);
}

/** Poids de chaque muscle pour un exercice : principal = 1, secondaires = 0,5. */
export function muscleWeights(exercise: Pick<Exercise, 'muscles'>): Map<MuscleGroup, number> {
  const weights = new Map<MuscleGroup, number>();
  exercise.muscles.forEach((muscle, index) => {
    const weight = index === 0 ? PRIMARY_WEIGHT : SECONDARY_WEIGHT;
    weights.set(muscle, Math.max(weights.get(muscle) ?? 0, weight));
  });
  return weights;
}

/** Volume effectif d'une série validée, en kg-équivalent. */
export function effectiveSetLoad(
  set: Pick<WorkoutSet, 'weightKg' | 'reps' | 'durationSec' | 'completed'>,
  tracking: TrackingMode,
  bodyweightKg: number = DEFAULT_BODYWEIGHT_KG,
): number {
  if (!set.completed) return 0;
  const weight = Math.max(0, set.weightKg);
  const reps = Math.max(0, set.reps);
  switch (tracking) {
    case 'weight-reps':
      return weight * reps;
    case 'reps':
      return (bodyweightKg * BODYWEIGHT_FRACTION + weight) * reps;
    case 'duration':
      return Math.max(0, set.durationSec) * DURATION_KG_PER_SECOND;
  }
}

/**
 * Exercices sollicitant un muscle : ceux où il est principal d'abord, puis par nom.
 */
export function exercisesForMuscle<T extends Pick<Exercise, 'muscles' | 'name'>>(
  exercises: readonly T[],
  muscle: MuscleGroup,
): T[] {
  return exercises
    .filter((e) => e.muscles.includes(muscle))
    .sort(
      (a, b) =>
        Number(b.muscles[0] === muscle) - Number(a.muscles[0] === muscle) || a.name.localeCompare(b.name, 'fr'),
    );
}

export function fatigueStatus(percent: number): FatigueStatus {
  if (percent <= FATIGUE_THRESHOLDS.fresh) return 'fresh';
  if (percent <= FATIGUE_THRESHOLDS.recovering) return 'recovering';
  if (percent <= FATIGUE_THRESHOLDS.worked) return 'worked';
  return 'high';
}

export interface FatigueOptions {
  bodyweightKg?: number;
}

/**
 * Calcule la fatigue de chaque groupe musculaire à l'instant `now`.
 * `sets` peut contenir n'importe quelles séries : seules les validées, datées
 * et comprises dans la fenêtre de 7 jours sont prises en compte.
 */
export function computeMuscleFatigue(
  sets: readonly WorkoutSet[],
  exercisesById: ReadonlyMap<string, Pick<Exercise, 'muscles' | 'tracking'>>,
  now: number,
  options: FatigueOptions = {},
): MuscleFatigueMap {
  const load = new Map<MuscleGroup, number>();
  const last = new Map<MuscleGroup, WorkoutSet>();

  for (const set of sets) {
    if (!set.completed || set.completedAt === null) continue;
    const hoursAgo = Math.max(0, (now - set.completedAt) / HOUR_MS);
    if (hoursAgo > FATIGUE_WINDOW_HOURS) continue;
    const exercise = exercisesById.get(set.exerciseId);
    if (!exercise) continue;

    const setLoad = effectiveSetLoad(set, exercise.tracking, options.bodyweightKg) * recoveryResidual(hoursAgo);
    for (const [muscle, weight] of muscleWeights(exercise)) {
      load.set(muscle, (load.get(muscle) ?? 0) + setLoad * weight);
      const previous = last.get(muscle);
      if (!previous || (previous.completedAt ?? 0) < set.completedAt) last.set(muscle, set);
    }
  }

  const result = {} as MuscleFatigueMap;
  for (const muscle of MUSCLE_GROUPS) {
    const raw = ((load.get(muscle) ?? 0) / MUSCLE_CAPACITY_KG[muscle]) * 100;
    const percent = Math.min(100, Math.max(0, Math.round(raw)));
    const lastSet = last.get(muscle);
    result[muscle] = {
      muscle,
      percent,
      status: fatigueStatus(percent),
      lastWorkedAt: lastSet?.completedAt ?? null,
      lastWorkoutId: lastSet?.workoutId ?? null,
      lastExerciseId: lastSet?.exerciseId ?? null,
    };
  }
  return result;
}

// ───────────────────────────── Couleurs ─────────────────────────────

type Rgb = readonly [number, number, number];

const NEUTRAL: Rgb = [0x2c, 0x2c, 0x2e];

/**
 * Une teinte par état : gris neutre → bleu → ambre → rouge. À l'intérieur d'un
 * état, la couleur monte du sombre (mélangée au gris) vers la teinte pleine.
 * On ne mélange jamais deux teintes entre elles (bleu + ambre donneraient un
 * kaki terne) : les 4 états restent nets, le dégradé reste subtil.
 */
const COLOR_BANDS: ReadonlyArray<{ max: number; color: Rgb; startMix: number }> = [
  { max: FATIGUE_THRESHOLDS.fresh, color: NEUTRAL, startMix: 1 },
  { max: FATIGUE_THRESHOLDS.recovering, color: [0x00, 0x7a, 0xff], startMix: 0.35 },
  { max: FATIGUE_THRESHOLDS.worked, color: [0xff, 0x95, 0x00], startMix: 0.55 },
  { max: 100, color: [0xff, 0x3b, 0x30], startMix: 0.75 },
];

const toHex = (n: number): string => Math.round(n).toString(16).padStart(2, '0');

/** Couleur de remplissage d'un muscle selon son % de fatigue (`#rrggbb`). */
export function fatigueColor(percent: number): string {
  const p = Math.min(100, Math.max(0, percent));
  let min = 0;
  for (const band of COLOR_BANDS) {
    if (p <= band.max) {
      const t = band.max === min ? 1 : (p - min) / (band.max - min);
      const mix = band.startMix + (1 - band.startMix) * t; // part de la teinte pleine
      return `#${band.color.map((c, k) => toHex(NEUTRAL[k]! + (c - NEUTRAL[k]!) * mix)).join('')}`;
    }
    min = band.max;
  }
  return '#ff3b30';
}

/** Couleur représentative d'un état (légende). */
export const FATIGUE_STATUS_COLORS: Readonly<Record<FatigueStatus, string>> = {
  fresh: fatigueColor(0),
  recovering: fatigueColor(FATIGUE_THRESHOLDS.recovering),
  worked: fatigueColor(FATIGUE_THRESHOLDS.worked),
  high: fatigueColor(100),
};
