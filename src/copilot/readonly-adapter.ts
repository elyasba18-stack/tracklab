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
  getEffectiveBodyweight,
  getExerciseHistory,
  getExercises,
  getFinishedWorkouts,
  getMuscleFatigue,
  getSetsForWorkouts,
  getTemplates,
} from '../db/database';
import type {
  BodyMetric,
  Exercise,
  MuscleGroup,
  TemplateItem,
  TrackingMode,
  Workout,
  WorkoutSet,
  WorkoutTemplate,
} from '../types/workout';
import type { MuscleFatigue } from '../utils/muscleFatigue';
import { effectiveLoadKg, setVolume } from '../utils/metrics';
import {
  computePersonalRecords,
  exerciseProgression,
  mostFrequentDistance,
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
  /** V4 — modèles de séances (fournis et personnels), lignes comprises, gelés. */
  readonly listTemplates: () => Promise<ReadonlyArray<ReadonlyTemplate>>;
  /** V4 — séries validées d'un exercice avec leur charge effective (PDC + lest) ou leur chrono. */
  readonly getHybridPerformance: (exerciseId: string) => Promise<FrozenList<HybridSetView>>;
}

export interface ReadonlyTemplate extends Readonly<Omit<WorkoutTemplate, 'items'>> {
  readonly items: FrozenList<TemplateItem>;
}

/** Vue en lecture seule d'une série, quelle que soit sa modalité. */
export interface HybridSetView {
  setId: string;
  workoutId: string;
  mode: TrackingMode;
  /** Charge effective d'une répétition (0 pour `timed`). */
  effectiveLoadKg: number;
  reps: number;
  /** Volume effectif (0 pour `timed` : jamais de tonnage). */
  volumeKg: number;
  durationSec: number;
  distanceMeters: number | null;
  completedAt: number | null;
}

/** Modalité + poids de corps d'un exercice, pour des calculs fidèles au mode hybride. */
async function contextFor(exerciseId: string) {
  const [exercises, bodyweightKg, sessions] = await Promise.all([
    getExercises(),
    getEffectiveBodyweight(),
    getExerciseHistory(exerciseId),
  ]);
  const exercise = exercises.find((e) => e.id === exerciseId);
  return {
    mode: exercise?.trackingMode ?? ('weighted' as TrackingMode),
    tracksDistance: exercise?.tracksDistance ?? false,
    bodyweightKg,
    sessions,
  };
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
  getExerciseProgression: async (exerciseId: string) => {
    const { mode, tracksDistance, bodyweightKg, sessions } = await contextFor(exerciseId);
    const referenceDistance = tracksDistance ? mostFrequentDistance(sessions.flatMap((s) => s.sets)) : null;
    return freezeList(exerciseProgression(sessions, { mode, bodyweightKg, referenceDistance }));
  },
  getPersonalRecords: async (exerciseId: string) => {
    const { mode, bodyweightKg, sessions } = await contextFor(exerciseId);
    return freezeList(computePersonalRecords(sessions.flatMap((s) => s.sets), mode, bodyweightKg));
  },
  getBodyMetrics: async () => freezeList(await getBodyMetrics()),
  getBodyweightTrend: async () => freezeList(rollingAverage(await getBodyMetrics())),
  listTemplates: async () =>
    Object.freeze((await getTemplates()).map((t) => Object.freeze({ ...t, items: freezeList(t.items) }))),
  getHybridPerformance: async (exerciseId: string) => {
    const { mode, bodyweightKg, sessions } = await contextFor(exerciseId);
    return freezeList(
      sessions
        .flatMap((s) => s.sets)
        .map(
          (set): HybridSetView => ({
            setId: set.id,
            workoutId: set.workoutId,
            mode,
            effectiveLoadKg: effectiveLoadKg(set, mode, bodyweightKg),
            reps: set.reps,
            volumeKg: setVolume(set, mode, bodyweightKg),
            durationSec: set.durationSec,
            distanceMeters: set.distanceMeters,
            completedAt: set.completedAt,
          }),
        ),
    );
  },
});
