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
  getBodyMetrics,
  getExerciseHistory,
  getExercises,
  getFinishedWorkouts,
  getMuscleFatigue,
  getSetsForWorkouts,
} from '../db/database';
import type { BodyMetric, Exercise, MuscleGroup, Workout, WorkoutSet } from '../types/workout';
import type { MuscleFatigue } from '../utils/muscleFatigue';
import {
  computePersonalRecords,
  exerciseProgression,
  rollingAverage,
  type BodyweightPoint,
  type PersonalRecord,
  type ProgressPoint,
} from '../utils/progression';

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
  /** V3 — progression séance par séance d'un exercice (1RM estimé, tonnage…). */
  readonly getExerciseProgression: (exerciseId: string) => Promise<FrozenList<ProgressPoint>>;
  /** V3 — records personnels d'un exercice. */
  readonly getPersonalRecords: (exerciseId: string) => Promise<FrozenList<PersonalRecord>>;
  /** V3 — mesures de poids de corps brutes. */
  readonly getBodyMetrics: () => Promise<FrozenList<BodyMetric>>;
  /** V3 — poids de corps lissé (moyenne glissante 7 jours). */
  readonly getBodyweightTrend: () => Promise<FrozenList<BodyweightPoint>>;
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
  getExerciseProgression: async (exerciseId: string) =>
    freezeList(exerciseProgression(await getExerciseHistory(exerciseId))),
  getPersonalRecords: async (exerciseId: string) => {
    const [sessions, exercises] = await Promise.all([getExerciseHistory(exerciseId), getExercises()]);
    const tracking = exercises.find((e) => e.id === exerciseId)?.tracking ?? 'weight-reps';
    return freezeList(computePersonalRecords(sessions.flatMap((s) => s.sets), tracking));
  },
  getBodyMetrics: async () => freezeList(await getBodyMetrics()),
  getBodyweightTrend: async () => freezeList(rollingAverage(await getBodyMetrics())),
});
