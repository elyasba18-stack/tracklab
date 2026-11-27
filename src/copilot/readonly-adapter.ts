/**
 * [Réservé V5] Adaptateur du copilote d'analyse — STRICTEMENT EN LECTURE SEULE.
 *
 * Règles (vérifiées par src/__tests__/workout.test.ts) :
 *  - n'importer depuis ../db/database QUE des fonctions de lecture préfixées `get*` ;
 *  - ne jamais importer `db`, `dexie`, ni aucune fonction d'écriture / suppression ;
 *  - toute donnée exposée est gelée (Object.freeze) et typée Readonly ;
 *  - le copilote ne produit que des suggestions, appliquées uniquement après
 *    validation manuelle de l'utilisateur dans l'UI.
 */
import {
  getExerciseHistory,
  getExercises,
  getFinishedWorkouts,
  getMuscleFatigue,
  getSetsForWorkouts,
} from '../db/database';
import type { Exercise, MuscleGroup, Workout, WorkoutSet } from '../types/workout';
import type { MuscleFatigue } from '../utils/muscleFatigue';

export type FrozenList<T> = ReadonlyArray<Readonly<T>>;

export interface ReadonlyExerciseSession {
  readonly workout: Readonly<Workout>;
  readonly sets: FrozenList<WorkoutSet>;
}

export interface CopilotReadonlyAdapter {
  readonly listExercises: () => Promise<FrozenList<Exercise>>;
  readonly listFinishedWorkouts: () => Promise<FrozenList<Workout>>;
  readonly listSetsForWorkouts: (workoutIds: readonly string[]) => Promise<FrozenList<WorkoutSet>>;
  readonly getExerciseHistory: (exerciseId: string) => Promise<ReadonlyArray<ReadonlyExerciseSession>>;
  /** Fatigue musculaire (7 jours glissants) : instantané gelé, en lecture seule. */
  readonly getMuscleFatigue: (now?: number) => Promise<Readonly<Record<MuscleGroup, Readonly<MuscleFatigue>>>>;
}

/** Une suggestion n'est jamais appliquée automatiquement. */
export interface CopilotSuggestion {
  readonly id: string;
  readonly kind: 'progressive-overload' | 'stagnation';
  readonly exerciseId: string;
  readonly message: string;
  readonly requiresHumanApproval: true;
}

function freezeList<T extends object>(items: readonly T[]): FrozenList<T> {
  return Object.freeze(items.map((item) => Object.freeze({ ...item })));
}

export const copilotReadonlyAdapter: CopilotReadonlyAdapter = Object.freeze({
  listExercises: async () => freezeList(await getExercises()),
  listFinishedWorkouts: async () => freezeList(await getFinishedWorkouts()),
  listSetsForWorkouts: async (workoutIds: readonly string[]) =>
    freezeList(await getSetsForWorkouts([...workoutIds])),
  getExerciseHistory: async (exerciseId: string) => {
    const sessions = await getExerciseHistory(exerciseId);
    return Object.freeze(
      sessions.map((s) =>
        Object.freeze({ workout: Object.freeze({ ...s.workout }), sets: freezeList(s.sets) }),
      ),
    );
  },
  getMuscleFatigue: async (now?: number) => {
    const fatigue = await getMuscleFatigue(now);
    for (const entry of Object.values(fatigue)) Object.freeze(entry);
    return Object.freeze(fatigue);
  },
});
