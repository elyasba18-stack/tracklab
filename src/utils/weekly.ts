/**
 * Bilan de la semaine pour le bandeau du cycle (V8.3), à la place du volume en kg :
 * nombre de séries (vs semaine passée), progression des charges (1RM estimé) et
 * muscle le moins travaillé. Fonctions pures, testées.
 */

import { MUSCLE_GROUPS, type Exercise, type MuscleGroup, type WorkoutSet } from '../types/workout';
import { startOfWeek } from './cycle';
import { effectiveLoadKg } from './metrics';
import { muscleWeights } from './muscleFatigue';
import { roleWeights, type MuscleRoles } from './muscleRoles';
import { estimateOneRepMax } from './progression';

const DAY = 86_400_000;
/** Référence des charges : les 4 semaines qui précèdent la semaine en cours. */
export const LOAD_BASELINE_WEEKS = 4;

export interface WeeklyTraining {
  /** Séries validées depuis lundi. */
  sets: number;
  previousSets: number;
  /** Évolution du nombre de séries vs semaine passée (%), `null` sans référence. */
  setsChangePct: number | null;
  /**
   * Progression des charges (%) : médiane, sur les exercices à charge faits cette
   * semaine, de l'écart entre leur meilleur 1RM estimé de la semaine et celui des
   * 4 semaines précédentes. `null` sans exercice comparable.
   */
  loadChangePct: number | null;
  /** Nombre d'exercices comparés pour `loadChangePct`. */
  loadExercises: number;
  /** Séries de la semaine par muscle (principal = 1, secondaire = 0,5). */
  setsByMuscle: Record<MuscleGroup, number>;
  /** Muscle le moins sollicité cette semaine, `null` si aucune série. */
  lagging: { muscle: MuscleGroup; sets: number } | null;
}

type ExerciseInfo = Pick<Exercise, 'muscles' | 'trackingMode'> & { muscleRoles?: MuscleRoles };

const pct = (current: number, previous: number): number | null => (previous > 0 ? Math.round(((current - previous) / previous) * 100) : null);

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function weeklyTraining(
  sets: readonly WorkoutSet[],
  exercises: ReadonlyMap<string, ExerciseInfo>,
  bodyweightKg: number,
  now: number,
  /** Muscles ajustés pour la séance d'une série (V8.4, rôles V9.1). */
  musclesOf?: (set: WorkoutSet) => MuscleRoles | undefined,
): WeeklyTraining {
  const thisWeek = startOfWeek(now);
  const lastWeek = thisWeek - 7 * DAY;
  const baselineStart = thisWeek - LOAD_BASELINE_WEEKS * 7 * DAY;

  const setsByMuscle = Object.fromEntries(MUSCLE_GROUPS.map((m) => [m, 0])) as Record<MuscleGroup, number>;
  const lastWorked = new Map<MuscleGroup, number>();
  const bestThisWeek = new Map<string, number>();
  const bestBaseline = new Map<string, number>();
  let count = 0;
  let previous = 0;

  for (const set of sets) {
    const at = set.completedAt;
    if (!set.completed || set.isWarmup || at === null || at > now) continue; // échauffement : hors bilan
    const exercise = exercises.get(set.exerciseId);
    if (!exercise) continue;
    const override = musclesOf?.(set);
    const weights = override ? roleWeights(override) : muscleWeights(exercise);
    for (const muscle of weights.keys()) lastWorked.set(muscle, Math.max(lastWorked.get(muscle) ?? 0, at));

    if (at >= thisWeek) {
      count++;
      for (const [muscle, w] of weights) setsByMuscle[muscle] += w;
    } else if (at >= lastWeek) {
      previous++;
    }

    if (exercise.trackingMode === 'timed' || at < baselineStart) continue;
    const e1rm = estimateOneRepMax(effectiveLoadKg(set, exercise.trackingMode, bodyweightKg), set.reps);
    if (!(e1rm > 0)) continue;
    const target = at >= thisWeek ? bestThisWeek : bestBaseline;
    target.set(set.exerciseId, Math.max(target.get(set.exerciseId) ?? 0, e1rm));
  }

  const changes: number[] = [];
  for (const [id, best] of bestThisWeek) {
    const base = bestBaseline.get(id);
    if (base && base > 0) changes.push(((best - base) / base) * 100);
  }
  const loadMedian = median(changes);

  // Muscle à travailler : le moins de séries ; à égalité, celui travaillé il y a le plus longtemps.
  let lagging: WeeklyTraining['lagging'] = null;
  if (count > 0) {
    for (const muscle of MUSCLE_GROUPS) {
      const value = setsByMuscle[muscle];
      if (
        !lagging ||
        value < lagging.sets ||
        (value === lagging.sets && (lastWorked.get(muscle) ?? 0) < (lastWorked.get(lagging.muscle) ?? 0))
      ) {
        lagging = { muscle, sets: value };
      }
    }
  }

  return {
    sets: count,
    previousSets: previous,
    setsChangePct: pct(count, previous),
    loadChangePct: loadMedian === null ? null : Math.round(loadMedian),
    loadExercises: changes.length,
    setsByMuscle,
    lagging,
  };
}

/** `+12 %`, `−4 %`, `0 %` ; `—` sans référence. */
export function formatChange(value: number | null): string {
  if (value === null) return '—';
  if (value > 0) return `+${value} %`;
  if (value < 0) return `−${Math.abs(value)} %`;
  return '0 %';
}
