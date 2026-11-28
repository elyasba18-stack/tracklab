import type { SetValues, TrackingMode, WorkoutSet } from '../types/workout';

/** Fonctions pures : aucun accès à la base, au DOM ou à l'horloge. */

/** Poids de corps de repli tant qu'aucune mesure ni réglage n'existe. */
export const DEFAULT_BODYWEIGHT_KG = 70;

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Champs utiles au calcul de charge (les champs V4 sont optionnels pour les anciens appelants). */
export type LoadInput = Pick<WorkoutSet, 'weightKg' | 'reps' | 'completed'> &
  Partial<Pick<WorkoutSet, 'addedWeightKg' | 'bodyweightKg'>>;

/**
 * Charge effective d'une répétition, en kg :
 *  - `weighted`   : charge externe ;
 *  - `bodyweight` : poids de corps (relevé à la validation, sinon `bodyweightKg`) + lest ;
 *  - `timed`      : 0 (un effort chronométré ne compte pas dans le tonnage).
 */
export function effectiveLoadKg(
  set: Omit<LoadInput, 'completed' | 'reps'>,
  mode: TrackingMode,
  bodyweightKg: number = DEFAULT_BODYWEIGHT_KG,
): number {
  switch (mode) {
    case 'weighted':
      return Math.max(0, set.weightKg);
    case 'bodyweight':
      return Math.max(0, set.bodyweightKg ?? bodyweightKg) + Math.max(0, set.addedWeightKg ?? 0);
    case 'timed':
      return 0;
  }
}

/** Volume d'une série (charge effective × reps). Une série non validée compte pour 0. */
export function setVolume(set: LoadInput, mode: TrackingMode = 'weighted', bodyweightKg?: number): number {
  if (!set.completed) return 0;
  return round2(effectiveLoadKg(set, mode, bodyweightKg) * Math.max(0, set.reps));
}

/**
 * Contexte de calcul pour des séries de plusieurs exercices : mode de chaque
 * exercice et poids de corps de repli. Sans contexte, tout est traité en `weighted`.
 */
export interface VolumeContext {
  modeOf: (exerciseId: string) => TrackingMode;
  bodyweightKg: number;
}

type VolumeSet = LoadInput & Partial<Pick<WorkoutSet, 'exerciseId'>>;

const volumeIn = (s: VolumeSet, ctx?: VolumeContext): number =>
  setVolume(s, ctx && s.exerciseId ? ctx.modeOf(s.exerciseId) : 'weighted', ctx?.bodyweightKg);

/** Volume total (tonnage) d'un ensemble de séries validées. */
export function totalVolume(sets: readonly VolumeSet[], ctx?: VolumeContext): number {
  return round2(sets.reduce((sum, s) => sum + volumeIn(s, ctx), 0));
}

/** Volume total par exercice (tonnage interne) : `exerciseId → kg`. */
export function tonnageByExercise(
  sets: readonly (LoadInput & Pick<WorkoutSet, 'exerciseId'>)[],
  ctx?: VolumeContext,
): Map<string, number> {
  const result = new Map<string, number>();
  for (const s of sets) {
    result.set(s.exerciseId, round2((result.get(s.exerciseId) ?? 0) + volumeIn(s, ctx)));
  }
  return result;
}

export function completedSetCount(sets: readonly Pick<WorkoutSet, 'completed'>[]): number {
  return sets.reduce((n, s) => n + (s.completed ? 1 : 0), 0);
}

export interface ExerciseGroup {
  exerciseId: string;
  sets: WorkoutSet[];
}

/** Regroupe les séries par exercice, dans l'ordre de première apparition. */
export function groupSetsByExercise(sets: readonly WorkoutSet[]): ExerciseGroup[] {
  const sorted = [...sets].sort((a, b) => a.order - b.order);
  const groups = new Map<string, WorkoutSet[]>();
  for (const s of sorted) {
    const list = groups.get(s.exerciseId);
    if (list) list.push(s);
    else groups.set(s.exerciseId, [s]);
  }
  return [...groups].map(([exerciseId, list]) => ({ exerciseId, sets: list }));
}

/** Valeurs proposées pour la toute première série d'un exercice. */
export function defaultSetValues(mode: TrackingMode, tracksDistance = false): SetValues {
  const base: SetValues = { weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null };
  switch (mode) {
    case 'weighted':
      return { ...base, weightKg: 20, reps: 10 };
    case 'bodyweight':
      return { ...base, reps: 10 };
    case 'timed':
      return { ...base, durationSec: tracksDistance ? 0 : 30, distanceMeters: tracksDistance ? 100 : null };
  }
}

/** `75` → `1:15`, `3725` → `1:02:05` (secondes entières). */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** Chrono au dixième : `12.34` → `0:12.3`, `75` → `1:15.0`. */
export function formatChrono(totalSeconds: number): string {
  const tenths = Math.max(0, Math.round(totalSeconds * 10));
  return `${formatDuration(Math.floor(tenths / 10))}.${tenths % 10}`;
}

const kgFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });

/** `62.5` → `62,5` (format français). */
export function formatKg(kg: number): string {
  return kgFormatter.format(kg);
}

/** `1500` → `1 500 m`, `2000` → `2 km`. */
export function formatDistance(meters: number): string {
  return meters >= 1000 && meters % 100 === 0 ? `${formatKg(meters / 1000)} km` : `${formatKg(meters)} m`;
}

/** Résumé lisible d'une série selon la modalité de l'exercice. */
export function formatSetSummary(
  set: Pick<SetValues, 'weightKg' | 'reps' | 'durationSec'> & Partial<Pick<SetValues, 'addedWeightKg' | 'distanceMeters'>>,
  mode: TrackingMode,
): string {
  switch (mode) {
    case 'weighted':
      return `${formatKg(set.weightKg)} kg × ${set.reps}`;
    case 'bodyweight': {
      const added = set.addedWeightKg ?? 0;
      return added > 0 ? `Poids du corps +${formatKg(added)} kg × ${set.reps}` : `Poids du corps × ${set.reps}`;
    }
    case 'timed': {
      const time = Number.isInteger(set.durationSec) ? formatDuration(set.durationSec) : formatChrono(set.durationSec);
      return set.distanceMeters ? `${formatDistance(set.distanceMeters)} · ${time}` : time;
    }
  }
}
