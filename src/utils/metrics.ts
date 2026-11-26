import type { SetValues, TrackingMode, WorkoutSet } from '../types/workout';

/** Fonctions pures : aucun accès à la base, au DOM ou à l'horloge. */

type VolumeInput = Pick<WorkoutSet, 'weightKg' | 'reps' | 'completed'>;

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Volume d'une série (kg × reps). Une série non validée compte pour 0. */
export function setVolume(set: VolumeInput): number {
  if (!set.completed) return 0;
  return round2(Math.max(0, set.weightKg) * Math.max(0, set.reps));
}

/** Volume total (tonnage) d'un ensemble de séries validées. */
export function totalVolume(sets: readonly VolumeInput[]): number {
  return round2(sets.reduce((sum, s) => sum + setVolume(s), 0));
}

/** Tonnage par exercice : `exerciseId → kg`. */
export function tonnageByExercise(
  sets: readonly Pick<WorkoutSet, 'exerciseId' | 'weightKg' | 'reps' | 'completed'>[],
): Map<string, number> {
  const result = new Map<string, number>();
  for (const s of sets) {
    result.set(s.exerciseId, round2((result.get(s.exerciseId) ?? 0) + setVolume(s)));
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
export function defaultSetValues(tracking: TrackingMode): SetValues {
  switch (tracking) {
    case 'weight-reps':
      return { weightKg: 20, reps: 10, durationSec: 0 };
    case 'reps':
      return { weightKg: 0, reps: 10, durationSec: 0 };
    case 'duration':
      return { weightKg: 0, reps: 0, durationSec: 30 };
  }
}

/** `75` → `1:15`, `3725` → `1:02:05`. */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

const kgFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });

/** `62.5` → `62,5` (format français). */
export function formatKg(kg: number): string {
  return kgFormatter.format(kg);
}

/** Résumé lisible d'une série selon le mode de saisie de l'exercice. */
export function formatSetSummary(set: SetValues, tracking: TrackingMode): string {
  switch (tracking) {
    case 'weight-reps':
      return `${formatKg(set.weightKg)} kg × ${set.reps}`;
    case 'reps':
      return set.weightKg > 0 ? `+${formatKg(set.weightKg)} kg × ${set.reps}` : `${set.reps} reps`;
    case 'duration':
      return formatDuration(set.durationSec);
  }
}
