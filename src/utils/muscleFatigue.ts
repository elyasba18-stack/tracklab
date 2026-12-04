import { MUSCLE_ROLE_WEIGHTS, roleWeights, rolesOf, type MuscleRole, type MuscleRoles } from './muscleRoles';
import {
  MUSCLE_GROUPS,
  musclesOfParent,
  type Exercise,
  type MuscleGroup,
  type MuscleParent,
  type TrackingMode,
  type WorkoutSet,
} from '../types/workout';
import { setVolume, type LoadInput } from './metrics';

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
 *   - poids = 1 pour un muscle principal, 0,5 pour un secondaire, 0,22 pour un stabilisateur (V9.1) ;
 *   - résiduel = récupération progressive (courbe en S) : 100 % à 0 h, 0 % à 72 h ;
 *   - capacité = volume qui, réalisé à l'instant, sature le muscle (100 %).
 */

export const FATIGUE_WINDOW_HOURS = 7 * 24;
export const RECOVERY_HOURS = 72;
export const PRIMARY_WEIGHT = MUSCLE_ROLE_WEIGHTS.primary;
export const SECONDARY_WEIGHT = MUSCLE_ROLE_WEIGHTS.secondary;
/** Stabilisateurs / préhension (V9.1) : 22 %. */
export const TERTIARY_WEIGHT = MUSCLE_ROLE_WEIGHTS.tertiary;

export { DEFAULT_BODYWEIGHT_KG } from './metrics';
/** Équivalence d'une seconde d'effort chronométré (gainage, cardio), en kg. Fatigue uniquement : jamais compté dans le tonnage. */
export const DURATION_KG_PER_SECOND = 3;

/** Volume (kg-équivalent pondéré) qui amène un muscle frais à 100 %. Réglable. */
export const MUSCLE_CAPACITY_KG: Readonly<Record<MuscleGroup, number>> = {
  // V12 : capacités par faisceau (un exercice charge surtout un faisceau, les voisins en secondaire).
  deltoid_anterior: 2500,
  deltoid_lateral: 2000,
  deltoid_posterior: 2000,
  chest_upper: 3500,
  chest_mid: 4000,
  chest_lower: 3500,
  traps_upper: 3000,
  traps_mid_rhomboids: 4500,
  lats: 5000,
  lower_back: 3500,
  biceps: 2000,
  triceps_lateral: 2000,
  triceps_long: 2000,
  // V9.1 : avant-bras surtout en stabilisateur (22 %) ; une séance dos / bras complète ≈ 50 %.
  forearms: 3000,
  quads: 9000,
  hamstrings: 5000,
  glutes: 8000,
  adductors: 4000,
  calves: 4000,
  abs_rectus: 2000,
  abs_obliques: 2000,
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
export function muscleWeights(exercise: Pick<Exercise, 'muscles'> & { muscleRoles?: MuscleRoles }): Map<MuscleGroup, number> {
  return roleWeights(rolesOf(exercise));
}

/**
 * Sollicitation d'une série validée, en kg-équivalent :
 *  - `weighted` / `bodyweight` : volume effectif (charge effective × reps, cf. metrics.ts),
 *    le poids du corps relevé à la validation (ou `bodyweightKg`) + le lest ;
 *  - `timed` : durée × 3 kg/s (effort chronométré, hors tonnage).
 */
export function effectiveSetLoad(
  set: LoadInput & Pick<WorkoutSet, 'durationSec'>,
  mode: TrackingMode,
  bodyweightKg?: number,
): number {
  if (!set.completed) return 0;
  if (mode === 'timed') return Math.max(0, set.durationSec) * DURATION_KG_PER_SECOND;
  return setVolume(set, mode, bodyweightKg);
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

/**
 * Exercices d'un groupe parent (V12) : ceux qui en sollicitent un faisceau en principal
 * d'abord, puis en secondaire ; par nom à rôle égal.
 */
export function exercisesForParent<T extends Pick<Exercise, 'muscles' | 'name'> & { muscleRoles?: MuscleRoles }>(
  exercises: readonly T[],
  parent: MuscleParent,
): T[] {
  return exercisesForMuscles(exercises, musclesOfParent(parent));
}

/**
 * Exercices qui sollicitent l'un des faisceaux donnés (V12.0.1, muscle touché sur la
 * silhouette) : principal d'abord, puis secondaire ; par nom à rôle égal.
 */
export function exercisesForMuscles<T extends Pick<Exercise, 'muscles' | 'name'> & { muscleRoles?: MuscleRoles }>(
  exercises: readonly T[],
  heads: readonly MuscleGroup[],
): T[] {
  const best = (e: T) => {
    const roles = rolesOf(e);
    return heads.some((m) => roles[m] === 'primary') ? 2 : heads.some((m) => roles[m] === 'secondary') ? 1 : 0;
  };
  return exercises
    .filter((e) => best(e) > 0)
    .sort((a, b) => best(b) - best(a) || a.name.localeCompare(b.name, 'fr'));
}

/** Fenêtre des séries effectives (V12) : 7 jours glissants. */
export const EFFECTIVE_SETS_WINDOW_DAYS = 7;

/**
 * Séries effectives par faisceau sur 7 jours glissants (V12) : une série validée compte 1 pour
 * un faisceau principal, 0,5 pour un secondaire (stabilisateurs et échauffement exclus) ;
 * muscles ajustés pour la séance pris en compte.
 */
export function effectiveSetsByMuscle(
  sets: readonly WorkoutSet[],
  exercisesById: ReadonlyMap<string, Pick<Exercise, 'muscles'> & { muscleRoles?: MuscleRoles }>,
  now: number,
  musclesOf?: (set: WorkoutSet) => MuscleRoles | undefined,
  windowDays: number = EFFECTIVE_SETS_WINDOW_DAYS,
): Record<MuscleGroup, number> {
  const result = Object.fromEntries(MUSCLE_GROUPS.map((m) => [m, 0])) as Record<MuscleGroup, number>;
  const since = now - windowDays * 24 * HOUR_MS;
  for (const set of sets) {
    if (!set.completed || set.isWarmup || set.completedAt === null || set.completedAt < since || set.completedAt > now) continue;
    const exercise = exercisesById.get(set.exerciseId);
    if (!exercise) continue;
    const roles = musclesOf?.(set) ?? rolesOf(exercise);
    for (const [m, role] of Object.entries(roles) as [MuscleGroup, MuscleRole][]) {
      if (role === 'primary') result[m] += 1;
      else if (role === 'secondary') result[m] += 0.5;
    }
  }
  return result;
}

export function fatigueStatus(percent: number): FatigueStatus {
  if (percent <= FATIGUE_THRESHOLDS.fresh) return 'fresh';
  if (percent <= FATIGUE_THRESHOLDS.recovering) return 'recovering';
  if (percent <= FATIGUE_THRESHOLDS.worked) return 'worked';
  return 'high';
}

export interface FatigueOptions {
  bodyweightKg?: number;
  /** Muscles ajustés pour la séance d'une série (V8.4, rôles V9.1), sinon ceux de l'exercice. */
  musclesOf?: (set: WorkoutSet) => MuscleRoles | undefined;
}

/**
 * Calcule la fatigue de chaque groupe musculaire à l'instant `now`.
 * `sets` peut contenir n'importe quelles séries : seules les validées, datées
 * et comprises dans la fenêtre de 7 jours sont prises en compte.
 */
export function computeMuscleFatigue(
  sets: readonly WorkoutSet[],
  exercisesById: ReadonlyMap<string, Pick<Exercise, 'muscles' | 'trackingMode'>>,
  now: number,
  options: FatigueOptions = {},
): MuscleFatigueMap {
  const load = new Map<MuscleGroup, number>();
  const last = new Map<MuscleGroup, WorkoutSet>();

  for (const set of sets) {
    // Échauffement (V11.3) : hors fatigue musculaire.
    if (!set.completed || set.isWarmup || set.completedAt === null) continue;
    const hoursAgo = Math.max(0, (now - set.completedAt) / HOUR_MS);
    if (hoursAgo > FATIGUE_WINDOW_HOURS) continue;
    const exercise = exercisesById.get(set.exerciseId);
    if (!exercise) continue;

    const setLoad = effectiveSetLoad(set, exercise.trackingMode, options.bodyweightKg) * recoveryResidual(hoursAgo);
    // Muscles ajustés pour la séance de cette série (V8.4), sinon ceux de l'exercice.
    const override = options.musclesOf?.(set);
    for (const [muscle, weight] of override ? roleWeights(override) : muscleWeights(exercise)) {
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
 * Une teinte par état : gris neutre → acier → ambre → rouge. À l'intérieur d'un
 * état, la couleur monte du sombre (mélangée au gris) vers la teinte pleine.
 * On ne mélange jamais deux teintes entre elles (acier + ambre donneraient un
 * kaki terne) : les 4 états restent nets, le dégradé reste subtil.
 */
const COLOR_BANDS: ReadonlyArray<{ max: number; color: Rgb; startMix: number }> = [
  { max: FATIGUE_THRESHOLDS.fresh, color: NEUTRAL, startMix: 1 },
  { max: FATIGUE_THRESHOLDS.recovering, color: [0x8e, 0x9b, 0xae], startMix: 0.35 },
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
