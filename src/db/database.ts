import Dexie, { type Table } from 'dexie';
import { EXERCISE_CATEGORIES, EXPORT_SCHEMA_VERSION, LEGACY_MUSCLE_MAP, LEGACY_TRACKING_MAP, MUSCLE_GROUPS, SUPPORTED_EXPORT_VERSIONS, TEMPLATE_ENVIRONMENTS, TRACKING_MODES, type AppSettings, type BodyMetric, type Exercise, type ExercisePref, type ExportPayload, type MuscleGroup, type SetPatch, type SetValues, type SettingsEntry, type PastWorkoutDraft, type SavedRoute, type TemplateItem, type TrackingMode, type Workout, type WorkoutSet, type WorkoutTemplate, CATEGORY_LABELS, type ExerciseCategory, musclesFromText, type CardioMetrics } from '../types/workout';
import { DEFAULT_ENVIRONMENT_BY_CATEGORY, SEED_EXERCISES, SEED_TEMPLATES } from './seed';
import { CYCLE_PHASES, type TrainingCycle } from '../utils/cycle';
import { cleanTrack, type TrackSample } from '../utils/telemetry';
import { isCompound, legacyRoles, normalizeRoles, orderedMuscles, rolesOf, sameRoles, type MuscleRoles } from '../utils/muscleRoles';
import { pathDistance, type TrackPoint } from '../utils/geo';
import { computeMuscleFatigue, EFFECTIVE_SETS_WINDOW_DAYS, effectiveSetsByMuscle, FATIGUE_WINDOW_HOURS, type MuscleFatigueMap } from '../utils/muscleFatigue';
import { DEFAULT_BODYWEIGHT_KG, defaultSetValues, groupSetsByExercise } from '../utils/metrics';
import { computeChecksum, isChecksumValid } from '../utils/export';
import type { CsvBodyMetric, CsvSession, CsvSetRow } from '../utils/csvImport';
import { computePersonalRecords, type PersonalRecord, type RecordKind } from '../utils/progression';
import { cleanCardio, isCardioExercise, type CardioSetAt } from '../utils/cardio';

/**
 * Persistance locale (IndexedDB via Dexie). Aucune donnée ne quitte l'appareil.
 *
 * Convention : les fonctions de LECTURE sont préfixées `get*` (seules autorisées
 * dans `src/copilot/`). Toutes les autres fonctions écrivent ou suppriment.
 */

export class TrackLabDB extends Dexie {
  declare exercises: Table<Exercise, string>;
  declare workouts: Table<Workout, string>;
  declare sets: Table<WorkoutSet, string>;
  declare settings: Table<SettingsEntry, string>;
  declare bodyMetrics: Table<BodyMetric, string>;
  declare templates: Table<WorkoutTemplate, string>;
  declare routes: Table<SavedRoute, string>;
  declare exercisePrefs: Table<ExercisePref, string>;

  constructor(name = 'tracklab') {
    super(name);
    // Toute évolution du schéma = nouveau this.version(n), ne jamais modifier une version existante.
    this.version(1).stores({
      exercises: 'id, name, category',
      workouts: 'id, startedAt',
      sets: 'id, workoutId, exerciseId',
      settings: 'key',
    });

    // v2 (TrackLab 2.0) : identifiants musculaires standardisés + index utiles à la
    // carte anatomique. Migration en place, aucune donnée supprimée.
    this.version(2)
      .stores({
        exercises: 'id, name, category, *muscles',
        workouts: 'id, startedAt',
        sets: 'id, workoutId, exerciseId, completedAt',
        settings: 'key',
      })
      .upgrade((tx) =>
        tx
          .table('exercises')
          .toCollection()
          .modify((exercise: { muscles?: unknown }) => {
            exercise.muscles = normalizeMuscleIds(Array.isArray(exercise.muscles) ? exercise.muscles : []);
          }),
      );

    // v3 (TrackLab 3.0) : ajout de la table bodyMetrics. Les tables existantes sont
    // redéclarées à l'identique (aucune modification, aucune donnée touchée).
    this.version(3).stores({
      exercises: 'id, name, category, *muscles',
      workouts: 'id, startedAt',
      sets: 'id, workoutId, exerciseId, completedAt',
      settings: 'key',
      bodyMetrics: 'id, &date',
    });

    // v4 (TrackLab 4.0) : modalités hybrides + modèles de séances. Migration en place :
    //  - exercices : `tracking` (V1–V3) → `trackingMode`, `tracksDistance` ajouté ;
    //  - séries : lest des exercices au poids du corps déplacé de `weightKg` vers
    //    `addedWeightKg`, champs `distanceMeters` / `bodyweightKg` ajoutés (null) ;
    //  - séances : `templateId` ajouté (null).
    this.version(4)
      .stores({
        exercises: 'id, name, category, *muscles',
        workouts: 'id, startedAt',
        sets: 'id, workoutId, exerciseId, completedAt',
        settings: 'key',
        bodyMetrics: 'id, &date',
        templates: 'id, environment',
      })
      .upgrade(async (tx) => {
        const modes = new Map<string, TrackingMode>();
        await tx
          .table('exercises')
          .toCollection()
          .modify((e: Record<string, unknown>) => {
            const mode = normalizeTrackingMode(e.trackingMode ?? e.tracking) ?? 'weighted';
            e.trackingMode = mode;
            delete e.tracking;
            if (typeof e.tracksDistance !== 'boolean') e.tracksDistance = false;
            modes.set(String(e.id), mode);
          });
        await tx
          .table('sets')
          .toCollection()
          .modify((s: Record<string, unknown>) => {
            const bodyweight = modes.get(String(s.exerciseId)) === 'bodyweight';
            const weight = typeof s.weightKg === 'number' ? s.weightKg : 0;
            if (typeof s.addedWeightKg !== 'number') {
              s.addedWeightKg = bodyweight ? Math.max(0, weight) : 0;
              if (bodyweight) s.weightKg = 0;
            }
            if (s.distanceMeters === undefined) s.distanceMeters = null;
            if (s.bodyweightKg === undefined) s.bodyweightKg = null;
          });
        await tx
          .table('workouts')
          .toCollection()
          .modify((w: Record<string, unknown>) => {
            if (w.templateId === undefined) w.templateId = null;
          });
      });

    // v5 (TrackLab 5.0) : effort perçu (RPE) sur les séries, utilisé par le copilote.
    // Schéma d'index inchangé ; champ ajouté à `null` sur les séries existantes.
    this.version(5)
      .stores({
        exercises: 'id, name, category, *muscles',
        workouts: 'id, startedAt',
        sets: 'id, workoutId, exerciseId, completedAt',
        settings: 'key',
        bodyMetrics: 'id, &date',
        templates: 'id, environment',
      })
      .upgrade((tx) =>
        tx
          .table('sets')
          .toCollection()
          .modify((s: Record<string, unknown>) => {
            if (s.rpe === undefined) s.rpe = null;
          }),
      );

    // v6 (TrackLab 7.0) : titre libre des séances (carnet rétroactif). Index inchangés.
    this.version(6)
      .stores({
        exercises: 'id, name, category, *muscles',
        workouts: 'id, startedAt',
        sets: 'id, workoutId, exerciseId, completedAt',
        settings: 'key',
        bodyMetrics: 'id, &date',
        templates: 'id, environment',
      })
      .upgrade((tx) =>
        tx
          .table('workouts')
          .toCollection()
          .modify((w: Record<string, unknown>) => {
            if (w.title === undefined) w.title = null;
          }),
      );

    // v7 (TrackLab 8.0) : parcours, préférences par exercice (note, repos), RPE de
    // fin de séance, lieu des exercices. Tables ajoutées, données existantes conservées.
    this.version(7)
      .stores({
        exercises: 'id, name, category, *muscles',
        workouts: 'id, startedAt',
        sets: 'id, workoutId, exerciseId, completedAt',
        settings: 'key',
        bodyMetrics: 'id, &date',
        templates: 'id, environment',
        routes: 'id, createdAt, kind',
        exercisePrefs: 'exerciseId',
      })
      .upgrade(async (tx) => {
        await tx
          .table('workouts')
          .toCollection()
          .modify((w: Record<string, unknown>) => {
            if (w.sessionRpe === undefined) w.sessionRpe = null;
          });
        await tx
          .table('exercises')
          .toCollection()
          .modify((e: Record<string, unknown>) => {
            if (!isOneOf(TEMPLATE_ENVIRONMENTS, e.environment)) {
              e.environment = isOneOf(EXERCISE_CATEGORIES, e.category) ? DEFAULT_ENVIRONMENT_BY_CATEGORY[e.category] : 'gym';
            }
          });
      });
    // V9.1 : muscles ajustés par séance en rôles à 3 niveaux (l'ancien format liste est converti).
    this.version(8)
      .stores({})
      .upgrade(async (tx) => {
        await tx
          .table('workouts')
          .toCollection()
          .modify((w: Record<string, unknown>) => {
            if (!isRecord(w.muscleOverrides)) return;
            const next: Record<string, MuscleRoles> = {};
            for (const [id, value] of Object.entries(w.muscleOverrides)) {
              const roles = normalizeRoles(value);
              if (roles) next[id] = roles;
            }
            if (Object.keys(next).length) w.muscleOverrides = next;
            else delete w.muscleOverrides;
          });
      });
    // V12 : 12 groupes → 21 faisceaux. Exercices (listes et rôles) et ajustements des séances
    // convertis (`chest` → `chest_mid`, `shoulders` → `deltoid_lateral`…) ; la bibliothèque est
    // ensuite réassignée à ses faisceaux exacts par `syncSeedExercises`.
    this.version(9)
      .stores({})
      .upgrade(async (tx) => {
        await tx
          .table('exercises')
          .toCollection()
          .modify((e: Record<string, unknown>) => {
            const muscles = normalizeMuscleIds(Array.isArray(e.muscles) ? e.muscles : []);
            const roles = normalizeRoles(e.muscleRoles ?? muscles);
            e.muscles = roles ? orderedMuscles(roles) : muscles;
            if (roles) e.muscleRoles = roles;
            else delete e.muscleRoles;
          });
        await tx
          .table('workouts')
          .toCollection()
          .modify((w: Record<string, unknown>) => {
            if (!isRecord(w.muscleOverrides)) return;
            const next: Record<string, MuscleRoles> = {};
            for (const [id, value] of Object.entries(w.muscleOverrides)) {
              const roles = normalizeRoles(value);
              if (roles) next[id] = roles;
            }
            if (Object.keys(next).length) w.muscleOverrides = next;
            else delete w.muscleOverrides;
          });
      });
  }
}

/**
 * Convertit une liste d'identifiants musculaires (V1 ou V2) vers les identifiants V2,
 * sans doublon et dans l'ordre (le premier reste le muscle principal).
 * Lève une erreur si un identifiant est inconnu et `strict` vaut `true`.
 */
export function normalizeMuscleIds(ids: readonly unknown[], strict = false): MuscleGroup[] {
  const result: MuscleGroup[] = [];
  const push = (m: MuscleGroup) => {
    if (!result.includes(m)) result.push(m);
  };
  for (const id of ids) {
    if (isOneOf(MUSCLE_GROUPS, id)) push(id);
    else if (typeof id === 'string' && id in LEGACY_MUSCLE_MAP) LEGACY_MUSCLE_MAP[id]?.forEach(push);
    else if (strict) throw new Error(`Groupe musculaire inconnu : ${String(id)}`);
  }
  return result;
}

/** Modalité V4 depuis une valeur V4 ou V1–V3 (`weight-reps`, `reps`, `duration`), `null` si inconnue. */
export function normalizeTrackingMode(value: unknown): TrackingMode | null {
  if (isOneOf(TRACKING_MODES, value)) return value;
  if (typeof value === 'string' && value in LEGACY_TRACKING_MAP) return LEGACY_TRACKING_MAP[value] ?? null;
  return null;
}

/** Jour local `YYYY-MM-DD` d'un horodatage. */
export function toDayKey(timestamp: number): string {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDayKey = (v: unknown): v is string => typeof v === 'string' && DAY_KEY_RE.test(v);

const clampWeight = (kg: number): number => Math.round(Math.min(400, Math.max(20, kg)) * 10) / 10;

export const db = new TrackLabDB();

export const DEFAULT_SETTINGS: Readonly<AppSettings> = Object.freeze({
  restSeconds: 90,
  restCompoundSec: 150,
  vibration: true,
  sound: true,
  targetWeightKg: null,
  defaultBodyweightKg: DEFAULT_BODYWEIGHT_KG,
  keepScreenOn: true,
  lastBackupAt: null,
  cycle: null,
  autoRest: true,
  heightCm: null,
  sex: null,
  ageYears: null,
  waistCm: null,
  neckCm: null,
  hipCm: null,
});

const newId = (): string => crypto.randomUUID();
const byOrder = (a: WorkoutSet, b: WorkoutSet): number => a.order - b.order;

function sanitizeSettings(value: Partial<AppSettings> | undefined): AppSettings {
  const rest = value?.restSeconds;
  const bw = value?.defaultBodyweightKg;
  return {
    restSeconds:
      typeof rest === 'number' && Number.isFinite(rest)
        ? Math.min(600, Math.max(10, Math.round(rest)))
        : DEFAULT_SETTINGS.restSeconds,
    restCompoundSec:
      typeof value?.restCompoundSec === 'number' && Number.isFinite(value.restCompoundSec)
        ? Math.min(600, Math.max(10, Math.round(value.restCompoundSec)))
        : DEFAULT_SETTINGS.restCompoundSec,
    vibration: typeof value?.vibration === 'boolean' ? value.vibration : DEFAULT_SETTINGS.vibration,
    sound: typeof value?.sound === 'boolean' ? value.sound : DEFAULT_SETTINGS.sound,
    targetWeightKg:
      typeof value?.targetWeightKg === 'number' && Number.isFinite(value.targetWeightKg)
        ? clampWeight(value.targetWeightKg)
        : null,
    defaultBodyweightKg:
      typeof bw === 'number' && Number.isFinite(bw) ? clampWeight(bw) : DEFAULT_SETTINGS.defaultBodyweightKg,
    keepScreenOn: typeof value?.keepScreenOn === 'boolean' ? value.keepScreenOn : DEFAULT_SETTINGS.keepScreenOn,
    lastBackupAt:
      typeof value?.lastBackupAt === 'number' && Number.isFinite(value.lastBackupAt) ? value.lastBackupAt : null,
    cycle: sanitizeCycle(value?.cycle),
    autoRest: typeof value?.autoRest === 'boolean' ? value.autoRest : DEFAULT_SETTINGS.autoRest,
    heightCm: sanitizeHeight(value?.heightCm),
    sex: value?.sex === 'male' || value?.sex === 'female' ? value.sex : null,
    ageYears: inRange(value?.ageYears, PROFILE_RANGES.age),
    waistCm: inRange(value?.waistCm, PROFILE_RANGES.waist),
    neckCm: inRange(value?.neckCm, PROFILE_RANGES.neck),
    hipCm: inRange(value?.hipCm, PROFILE_RANGES.hip),
  };
}

/** Bornes plausibles du profil (V11.1) ; hors bornes : non renseigné. */
export const PROFILE_RANGES = {
  age: { min: 12, max: 100 },
  waist: { min: 40, max: 200 },
  neck: { min: 20, max: 70 },
  hip: { min: 50, max: 200 },
} as const;
function inRange(value: unknown, range: { min: number; max: number }): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const n = Math.round(value * 10) / 10;
  return n >= range.min && n <= range.max ? n : null;
}

/** Taille plausible (V11) : 100 à 250 cm, arrondie au centimètre ; sinon non renseignée. */
export const HEIGHT_RANGE_CM = { min: 100, max: 250 } as const;
function sanitizeHeight(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const cm = Math.round(value);
  return cm >= HEIGHT_RANGE_CM.min && cm <= HEIGHT_RANGE_CM.max ? cm : null;
}

function sanitizeCycle(value: unknown): TrainingCycle | null {
  if (typeof value !== 'object' || value === null) return null;
  const c = value as Partial<TrainingCycle>;
  if (!isDayKey(c.startDate) || !isOneOf(CYCLE_PHASES, c.phase)) return null;
  const weeks = typeof c.weeks === 'number' && Number.isFinite(c.weeks) ? Math.round(c.weeks) : 6;
  return { startDate: c.startDate, weeks: Math.min(16, Math.max(2, weeks)), phase: c.phase };
}

function buildSet(workoutId: string, exerciseId: string, order: number, values: Partial<SetValues> & { cardio?: CardioMetrics | undefined }): WorkoutSet {
  const cardio = cleanCardio(values.cardio);
  return {
    ...(cardio ? { cardio } : {}),
    id: newId(),
    workoutId,
    exerciseId,
    order,
    weightKg: values.weightKg ?? 0,
    addedWeightKg: values.addedWeightKg ?? 0,
    reps: values.reps ?? 0,
    durationSec: values.durationSec ?? 0,
    distanceMeters: values.distanceMeters ?? null,
    bodyweightKg: null,
    rpe: null,
    completed: false,
    completedAt: null,
  };
}

const valuesOf = (s: SetValues): SetValues => ({
  weightKg: s.weightKg,
  addedWeightKg: s.addedWeightKg,
  reps: s.reps,
  durationSec: s.durationSec,
  distanceMeters: s.distanceMeters,
});

// ───────────────────────────── Lecture ─────────────────────────────

export interface ExerciseSession {
  workout: Workout;
  sets: WorkoutSet[];
}

export async function getExercises(): Promise<Exercise[]> {
  return db.exercises.orderBy('name').toArray();
}

export async function getActiveWorkout(): Promise<Workout | undefined> {
  return db.workouts.filter((w) => w.endedAt === null).first();
}

/** Séances terminées, de la plus récente à la plus ancienne. */
export async function getFinishedWorkouts(): Promise<Workout[]> {
  const all = await db.workouts.orderBy('startedAt').reverse().toArray();
  return all.filter((w) => w.endedAt !== null);
}

export async function getSetsForWorkout(workoutId: string): Promise<WorkoutSet[]> {
  const sets = await db.sets.where('workoutId').equals(workoutId).toArray();
  return sets.sort(byOrder);
}

export async function getSetsForWorkouts(workoutIds: string[]): Promise<WorkoutSet[]> {
  if (workoutIds.length === 0) return [];
  const sets = await db.sets.where('workoutId').anyOf(workoutIds).toArray();
  return sets.sort(byOrder);
}

/** Historique d'un exercice : séries validées des séances terminées, plus récentes d'abord. */
export async function getExerciseHistory(exerciseId: string): Promise<ExerciseSession[]> {
  const sets = await db.sets
    .where('exerciseId')
    .equals(exerciseId)
    .filter((s) => s.completed)
    .toArray();

  const byWorkout = new Map<string, WorkoutSet[]>();
  for (const s of sets) {
    const list = byWorkout.get(s.workoutId);
    if (list) list.push(s);
    else byWorkout.set(s.workoutId, [s]);
  }

  const workouts = await db.workouts.bulkGet([...byWorkout.keys()]);
  const sessions: ExerciseSession[] = [];
  for (const workout of workouts) {
    if (!workout || workout.endedAt === null) continue;
    sessions.push({ workout, sets: (byWorkout.get(workout.id) ?? []).sort(byOrder) });
  }
  return sessions.sort((a, b) => b.workout.startedAt - a.workout.startedAt);
}

/** Séries de la dernière séance terminée contenant cet exercice (perf précédente). */
export async function getLastPerformance(
  exerciseId: string,
  excludeWorkoutId?: string,
): Promise<WorkoutSet[]> {
  const history = await getExerciseHistory(exerciseId);
  return history.find((h) => h.workout.id !== excludeWorkoutId)?.sets ?? [];
}

/** Séries validées depuis `sinceMs` (séance en cours comprise). */
export async function getRecentCompletedSets(sinceMs: number): Promise<WorkoutSet[]> {
  const sets = await db.sets.where('completedAt').aboveOrEqual(sinceMs).toArray();
  return sets.filter((s) => s.completed);
}

/** Toutes les séries validées d'un exercice (séance en cours comprise), par date de validation. */
export async function getCompletedSetsForExercise(exerciseId: string): Promise<WorkoutSet[]> {
  const sets = await db.sets
    .where('exerciseId')
    .equals(exerciseId)
    .filter((s) => s.completed)
    .toArray();
  return sets.sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0) || a.order - b.order);
}

/**
 * Séries de cardio validées (V12.2), datées (validation, sinon début de la séance), de la plus
 * ancienne à la plus récente. Séance en cours comprise.
 */
export async function getCardioSets(): Promise<CardioSetAt[]> {
  const cardioIds = (await db.exercises.toArray()).filter(isCardioExercise).map((e) => e.id);
  if (cardioIds.length === 0) return [];
  const sets = (await db.sets.where('exerciseId').anyOf(cardioIds).toArray()).filter((s) => s.completed);
  const workouts = new Map((await db.workouts.bulkGet([...new Set(sets.map((s) => s.workoutId))])).filter((w): w is Workout => Boolean(w)).map((w) => [w.id, w]));
  return sets
    .filter((s) => workouts.has(s.workoutId))
    .map((s) => ({ exerciseId: s.exerciseId, completed: true, durationSec: s.durationSec, distanceMeters: s.distanceMeters, ...(s.cardio ? { cardio: s.cardio } : {}), at: s.completedAt ?? workouts.get(s.workoutId)!.startedAt }))
    .sort((a, b) => a.at - b.at);
}

/** Mesures de poids de corps, de la plus ancienne à la plus récente. */
export async function getBodyMetrics(): Promise<BodyMetric[]> {
  return db.bodyMetrics.orderBy('date').toArray();
}

/** Dernière mesure de poids de corps connue. */
export async function getLatestBodyMetric(): Promise<BodyMetric | undefined> {
  return db.bodyMetrics.orderBy('date').last();
}

export async function getSettings(): Promise<AppSettings> {
  const entry = await db.settings.get('app');
  return sanitizeSettings(entry?.value);
}

/** Poids de corps à utiliser : dernière mesure, sinon le poids par défaut des réglages. */
export async function getEffectiveBodyweight(): Promise<number> {
  const latest = await getLatestBodyMetric();
  return latest?.weightKg ?? (await getSettings()).defaultBodyweightKg;
}

/** Fatigue musculaire à l'instant `now` (fenêtre glissante de 7 jours). */
export async function getMuscleFatigue(now: number = Date.now()): Promise<MuscleFatigueMap> {
  const [sets, exercises, bodyweightKg] = await Promise.all([
    getRecentCompletedSets(now - FATIGUE_WINDOW_HOURS * 3_600_000),
    db.exercises.toArray(),
    getEffectiveBodyweight(),
  ]);
  return computeMuscleFatigue(sets, new Map(exercises.map((e) => [e.id, e])), now, {
    bodyweightKg,
    musclesOf: await getMuscleOverrideResolver(sets),
  });
}

/**
 * Séries effectives par faisceau (V12, panneau des faisceaux de l'onglet Corps) : 7 derniers
 * jours par défaut ; 14 jours pour l'équilibre biomécanique (V13).
 */
export async function getEffectiveSets(now: number = Date.now(), windowDays: number = EFFECTIVE_SETS_WINDOW_DAYS): Promise<Record<MuscleGroup, number>> {
  const [sets, exercises] = await Promise.all([
    getRecentCompletedSets(now - windowDays * 24 * 3_600_000),
    db.exercises.toArray(),
  ]);
  return effectiveSetsByMuscle(sets, new Map(exercises.map((e) => [e.id, e])), now, await getMuscleOverrideResolver(sets), windowDays);
}

/**
 * Résolveur des muscles ajustés par séance (V8.4) pour un lot de séries : renvoie les
 * muscles de la séance de la série s'ils ont été ajustés, sinon `undefined`.
 */
export async function getMuscleOverrideResolver(
  sets: readonly Pick<WorkoutSet, 'workoutId' | 'exerciseId'>[],
): Promise<(set: Pick<WorkoutSet, 'workoutId' | 'exerciseId'>) => MuscleRoles | undefined> {
  const ids = [...new Set(sets.map((s) => s.workoutId))];
  const workouts = await db.workouts.bulkGet(ids);
  const overrides = new Map<string, Record<string, MuscleRoles>>();
  workouts.forEach((w) => {
    if (w?.muscleOverrides) overrides.set(w.id, w.muscleOverrides);
  });
  return (set) => overrides.get(set.workoutId)?.[set.exerciseId];
}

export interface ExerciseMuscles {
  /** Rôles retenus pour cette séance (principal, secondaire, stabilisateur). */
  roles: MuscleRoles;
  /** Liste ordonnée correspondante (principaux d'abord). */
  muscles: MuscleGroup[];
  /** Rôles par défaut de l'exercice. */
  defaultRoles: MuscleRoles;
  defaults: MuscleGroup[];
  /** `true` si cette séance a ses propres muscles. */
  overridden: boolean;
}

/** Muscles d'un exercice dans une séance (ajustés pour la séance, sinon par défaut). */
export async function getWorkoutExerciseMuscles(workoutId: string, exerciseId: string): Promise<ExerciseMuscles | undefined> {
  const [workout, exercise] = await Promise.all([db.workouts.get(workoutId), db.exercises.get(exerciseId)]);
  if (!workout || !exercise) return undefined;
  const defaultRoles = rolesOf(exercise);
  const roles = workout.muscleOverrides?.[exerciseId] ?? defaultRoles;
  return {
    roles: { ...roles },
    muscles: orderedMuscles(roles),
    defaultRoles: { ...defaultRoles },
    defaults: orderedMuscles(defaultRoles),
    overridden: Boolean(workout.muscleOverrides?.[exerciseId]),
  };
}

/**
 * Ajuste les muscles d'un exercice pour une séance (V8.4) : la fatigue 72 h et le bilan de
 * la semaine en tiennent compte aussitôt. `remember` : devient aussi le réglage par
 * défaut de l'exercice (prochaines séances et séances sans ajustement propre).
 */
export async function setWorkoutExerciseMuscles(
  workoutId: string,
  exerciseId: string,
  muscles: readonly MuscleGroup[] | MuscleRoles,
  { remember = false }: { remember?: boolean } = {},
): Promise<void> {
  // Liste (ancien format : 1er principal, suivants secondaires) ou rôles à 3 niveaux (V9.1).
  const raw: MuscleRoles = Array.isArray(muscles) ? legacyRoles(normalizeMuscleIds(muscles, true)) : (muscles as MuscleRoles);
  if (Object.keys(raw).length === 0) throw new Error('Choisissez au moins un muscle.');
  if (!Object.values(raw).includes('primary')) throw new Error('Choisissez au moins un muscle principal.');
  const clean = normalizeRoles(raw);
  if (!clean) throw new Error('Choisissez au moins un muscle.');
  await db.transaction('rw', db.workouts, db.exercises, async () => {
    const [workout, exercise] = await Promise.all([db.workouts.get(workoutId), db.exercises.get(exerciseId)]);
    if (!workout) throw new Error('Séance introuvable.');
    if (!exercise) throw new Error('Exercice introuvable.');
    if (remember) await db.exercises.update(exerciseId, { muscles: orderedMuscles(clean), muscleRoles: clean, musclesCustomized: true });
    const defaults = remember ? clean : rolesOf(exercise);
    const next = { ...(workout.muscleOverrides ?? {}) };
    if (sameRoles(clean, defaults)) delete next[exerciseId];
    else next[exerciseId] = clean;
    await db.workouts.update(workoutId, { muscleOverrides: Object.keys(next).length ? next : undefined });
  });
}

// ───────────────────────── Import CSV (V10.1.2) ─────────────────────────

export interface CsvSessionsImport {
  workouts: number;
  sets: number;
  exercisesCreated: number;
  /** Séances déjà présentes (même heure de première série, même titre) : ignorées. */
  duplicates: number;
}

const normalizeName = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
const minuteKey = (t: number) => Math.floor(t / 60_000);

/** Données d'une ligne utiles à la création d'un exercice inconnu. */
type ExerciseSeed = Pick<CsvSetRow, 'exercise' | 'category' | 'muscle'> & Partial<Pick<CsvSetRow, 'weightKg' | 'addedWeightKg' | 'reps' | 'durationSec' | 'distanceMeters'>>;

/**
 * Exercices reconnus par leur nom (casse et accents ignorés) ; les inconnus sont créés, en
 * exercices personnels, avec une modalité déduite des valeurs (durée seule : chronométré ;
 * lest, ou reps sans charge : poids du corps ; sinon : à charge).
 */
async function ensureExercises(rows: readonly ExerciseSeed[]): Promise<{ byName: Map<string, Exercise>; created: number }> {
  const byName = new Map((await db.exercises.toArray()).map((e) => [normalizeName(e.name), e]));
  const categoryOf = new Map(Object.entries(CATEGORY_LABELS).map(([k, v]) => [normalizeName(v), k as ExerciseCategory]));
  let created = 0;
  for (const row of rows) {
    const name = normalizeName(row.exercise);
    if (!name || byName.has(name)) continue;
    const reps = row.reps ?? null;
    const duration = row.durationSec ?? null;
    const weight = row.weightKg ?? null;
    const added = row.addedWeightKg ?? null;
    const trackingMode: TrackingMode =
      reps === null && duration !== null ? 'timed' : added !== null || (reps !== null && (weight === null || weight === 0) && row.weightKg !== undefined) ? 'bodyweight' : 'weighted';
    const category = categoryOf.get(normalizeName(row.category)) ?? (trackingMode === 'timed' ? 'cardio' : trackingMode === 'bodyweight' ? 'bodyweight' : 'free-weight');
    // Libellé actuel, ancien libellé (« Pectoraux », « Épaules »…) ou identifiant (V12).
    const named = musclesFromText(row.muscle);
    const muscles = named.length > 0 ? named : guessMusclesFromName(row.exercise, trackingMode, [...byName.values()]);
    const exercise = await addExercise({
      name: row.exercise.trim().slice(0, 60),
      category,
      muscles: [...new Set(muscles)],
      trackingMode,
      tracksDistance: (row.distanceMeters ?? null) !== null,
    });
    byName.set(name, exercise);
    created++;
  }
  return { byName, created };
}

/**
 * Muscles d'un exercice importé sans colonne « muscle » (V11.3) : un mot-clé du nom (curl,
 * squat, tirage, mollets…), sinon le muscle principal de l'exercice connu qui partage un mot
 * significatif (hors mots d'équipement), sinon selon la modalité. Ajustable ensuite (« = »).
 */
export function guessMusclesFromName(name: string, mode: TrackingMode, known: readonly Pick<Exercise, 'name' | 'muscles'>[]): MuscleGroup[] {
  const n = normalizeName(name);
  const KEYWORDS: [RegExp, MuscleGroup][] = [
    [/curl|biceps/, 'biceps'],
    [/derriere la tete|barre au front|skull/, 'triceps_long'],
    [/triceps|kickback/, 'triceps_lateral'],
    [/mollet|calf/, 'calves'],
    [/oblique|rotation|russian|pallof|lateral du buste/, 'abs_obliques'],
    [/abdo|crunch|gainage|planche|plank|sit.?up/, 'abs_rectus'],
    [/adduct/, 'adductors'],
    [/squat|presse|fente|lunge|leg ext|cuisse|quadri/, 'quads'],
    [/ischio|leg curl|souleve|deadlift/, 'hamstrings'],
    [/fessier|hip thrust|glute|abduct/, 'glutes'],
    [/laterale|menton/, 'deltoid_lateral'],
    [/oiseau|face pull|arriere d epaule/, 'deltoid_posterior'],
    [/epaule|frontale|militaire|shoulder|arnold/, 'deltoid_anterior'],
    [/incline/, 'chest_upper'],
    [/decline|dips/, 'chest_lower'],
    [/developpe|pompe|pec|ecarte|bench|chest/, 'chest_mid'],
    [/lombaire/, 'lower_back'],
    [/shrug|trapeze/, 'traps_upper'],
    [/tirage horizontal|rowing|row/, 'traps_mid_rhomboids'],
    [/tirage|traction|pull|dorsa|lat/, 'lats'],
    [/poignet|grip|avant.?bras/, 'forearms'],
  ];
  const hit = KEYWORDS.find(([re]) => re.test(n));
  if (hit) return [hit[1]];
  // Mots d'équipement ou de position : communs à trop d'exercices pour décider.
  const STOP = new Set(['barre', 'halteres', 'haltere', 'machine', 'poulie', 'assis', 'debout', 'prise', 'avec', 'sans', 'banc', 'incline', 'unilateral', 'unilaterale', 'kettlebell', 'elastique', 'lest', 'leste']);
  const words = (s: string) => normalizeName(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w));
  const mine = new Set(words(name));
  const similar = known.find((e) => e.muscles.length > 0 && words(e.name).some((w) => mine.has(w)));
  if (similar) return [similar.muscles[0]!];
  return [mode === 'timed' ? 'quads' : 'abs_rectus'];
}

/** Importe une liste d'exercices (V10.3) : seuls les noms inconnus sont créés. */
export async function importCsvExercises(drafts: readonly Pick<CsvSetRow, 'exercise' | 'category' | 'muscle'>[]): Promise<{ exercisesCreated: number; duplicates: number }> {
  const { created } = await ensureExercises(drafts);
  return { exercisesCreated: created, duplicates: drafts.length - created };
}

/**
 * Importe les séances d'un CSV (export TrackLab ou compatible), en complément des données
 * existantes : exercices reconnus par leur nom (créés sinon), heure exacte de chaque série
 * conservée, séance déjà présente ignorée (même heure de première série, même titre).
 */
export async function importCsvSessions(sessions: readonly CsvSession[]): Promise<CsvSessionsImport> {
  const result: CsvSessionsImport = { workouts: 0, sets: 0, exercisesCreated: 0, duplicates: 0 };
  if (sessions.length === 0) return result;

  // 1. Exercices : par nom ; inconnus créés (modalité déduite des colonnes remplies).
  const { byName, created } = await ensureExercises(sessions.flatMap((x) => x.rows));
  result.exercisesCreated = created;

  // 2. Séances, sans doublon.
  await db.transaction('rw', [db.workouts, db.sets, db.bodyMetrics, db.settings, db.templates], async () => {
    const templates = new Map((await db.templates.toArray()).map((t) => [t.id, t.name]));
    const finished = (await db.workouts.toArray()).filter((w) => w.endedAt !== null);
    const sets = await db.sets.where('workoutId').anyOf(finished.map((w) => w.id)).toArray();
    const firstAt = new Map<string, number>();
    for (const set of sets) if (set.completed && set.completedAt !== null) firstAt.set(set.workoutId, Math.min(firstAt.get(set.workoutId) ?? Infinity, set.completedAt));
    const titleOf = (w: Workout) => w.title ?? (w.templateId ? (templates.get(w.templateId) ?? 'Modèle supprimé') : 'Séance libre');
    const known = new Set(finished.map((w) => `${minuteKey(firstAt.get(w.id) ?? w.startedAt)}|${titleOf(w)}`));
    const fallbackBodyweight = (await getSettings()).defaultBodyweightKg;

    for (const session of sessions) {
      const key = `${minuteKey(session.startedAt)}|${session.title}`;
      if (known.has(key)) {
        result.duplicates++;
        continue;
      }
      known.add(key);
      const workout: Workout = {
        id: newId(),
        startedAt: session.startedAt,
        endedAt: Math.max(session.endedAt, session.startedAt),
        templateId: null,
        title: session.title === 'Séance libre' ? null : session.title.slice(0, 80),
        sessionRpe: null,
      };
      await db.workouts.add(workout);
      const metric = await db.bodyMetrics.where('date').belowOrEqual(toDayKey(session.startedAt)).last();
      const bodyweightKg = metric?.weightKg ?? fallbackBodyweight;
      for (const [order, row] of session.rows.entries()) {
        const exercise = byName.get(normalizeName(row.exercise))!;
        const mode = exercise.trackingMode;
        await db.sets.add({
          ...buildSet(workout.id, exercise.id, order, {
            weightKg: mode === 'weighted' ? Math.max(0, row.weightKg ?? 0) : 0,
            addedWeightKg: mode === 'bodyweight' ? Math.max(0, row.addedWeightKg ?? 0) : 0,
            reps: mode === 'timed' ? 0 : Math.max(0, Math.round(row.reps ?? 0)),
            durationSec: mode === 'timed' ? Math.max(0, row.durationSec ?? 0) : 0,
            distanceMeters: mode === 'timed' && row.distanceMeters ? row.distanceMeters : null,
            cardio: mode === 'timed' ? row.cardio : undefined,
          }),
          rpe: validRpe(row.rpe),
          ...(row.isWarmup ? { isWarmup: true } : {}),
          bodyweightKg: mode === 'bodyweight' ? bodyweightKg : null,
          completed: true,
          completedAt: row.at,
        });
        result.sets++;
      }
      result.workouts++;
    }
  });
  return result;
}

/** Importe des pesées (une par jour) ; une pesée identique déjà présente est ignorée. */
export async function importCsvBodyMetrics(metrics: readonly CsvBodyMetric[]): Promise<{ metrics: number; duplicates: number }> {
  let imported = 0;
  let duplicates = 0;
  for (const m of metrics) {
    if (!isDayKey(m.date)) continue;
    const existing = await db.bodyMetrics.where('date').equals(m.date).first();
    if (existing && Math.abs(existing.weightKg - clampWeight(m.weightKg)) < 0.01) {
      duplicates++;
      continue;
    }
    await saveBodyMetric(m.date, m.weightKg, m.note || existing?.note || '');
    imported++;
  }
  return { metrics: imported, duplicates };
}

// ───────────────────────── Charges de référence (V10.1) ─────────────────────────

export interface ExerciseReference {
  exerciseId: string;
  /** Série la plus lourde de la dernière séance sur cet exercice, `null` : jamais fait. */
  last: (Pick<WorkoutSet, 'weightKg' | 'addedWeightKg' | 'reps' | 'durationSec' | 'distanceMeters'> & { at: number }) | null;
  /** Record principal de l'exercice selon sa modalité, `null` : aucune donnée. */
  record: { kind: RecordKind; value: number; distanceMeters: number | null } | null;
  /** Nombre de séances où l'exercice a été fait. */
  sessions: number;
}

/** Record retenu pour l'affichage : charge (ou lest), sinon reps, chrono ou durée. */
function headlineRecord(records: readonly PersonalRecord[], mode: TrackingMode): ExerciseReference['record'] {
  const order: RecordKind[] =
    mode === 'weighted' ? ['maxWeight', 'oneRepMax'] : mode === 'bodyweight' ? ['maxWeight', 'maxReps'] : ['bestTime', 'maxDuration'];
  for (const kind of order) {
    const r = records.find((x) => x.kind === kind && x.value > 0);
    if (r) return { kind: r.kind, value: r.value, distanceMeters: r.distanceMeters };
  }
  return null;
}

/**
 * Dernière charge et record de chaque exercice déjà fait (Anatomie, V10.1), en une lecture
 * du Carnet : séances terminées, séries validées.
 */
export async function getExerciseReferences(): Promise<Map<string, ExerciseReference>> {
  const [workouts, exercises, bodyweightKg] = await Promise.all([getFinishedWorkouts(), db.exercises.toArray(), getEffectiveBodyweight()]);
  const startedAt = new Map(workouts.map((w) => [w.id, w.startedAt]));
  const sets = (await getSetsForWorkouts(workouts.map((w) => w.id))).filter((s) => s.completed && !s.isWarmup);
  const byExercise = new Map<string, WorkoutSet[]>();
  for (const s of sets) byExercise.set(s.exerciseId, [...(byExercise.get(s.exerciseId) ?? []), s]);
  const modeOf = new Map(exercises.map((e) => [e.id, e.trackingMode]));
  const result = new Map<string, ExerciseReference>();
  for (const [exerciseId, list] of byExercise) {
    const mode = modeOf.get(exerciseId) ?? 'weighted';
    const lastAt = Math.max(...list.map((s) => startedAt.get(s.workoutId) ?? 0));
    const lastSets = list.filter((s) => (startedAt.get(s.workoutId) ?? 0) === lastAt);
    const top = [...lastSets].sort((a, b) =>
      mode === 'timed' ? b.durationSec - a.durationSec : (mode === 'weighted' ? b.weightKg - a.weightKg : b.addedWeightKg - a.addedWeightKg) || b.reps - a.reps,
    )[0]!;
    result.set(exerciseId, {
      exerciseId,
      last: { weightKg: top.weightKg, addedWeightKg: top.addedWeightKg, reps: top.reps, durationSec: top.durationSec, distanceMeters: top.distanceMeters, at: lastAt },
      record: headlineRecord(computePersonalRecords(list, mode, bodyweightKg), mode),
      sessions: new Set(list.map((s) => s.workoutId)).size,
    });
  }
  return result;
}

export interface DataStats {
  workouts: number;
  completedSets: number;
  exercises: number;
  bodyMetrics: number;
  templates: number;
}

/** Volumétrie des données locales (diagnostic dans Réglages). */
export async function getDataStats(): Promise<DataStats> {
  const [workouts, completedSets, exercises, bodyMetrics, templates] = await Promise.all([
    db.workouts.filter((w) => w.endedAt !== null).count(),
    db.sets.filter((s) => s.completed).count(),
    db.exercises.count(),
    db.bodyMetrics.count(),
    db.templates.count(),
  ]);
  return { workouts, completedSets, exercises, bodyMetrics, templates };
}

/** Modèles de séances : par environnement puis par nom. */
export async function getTemplates(): Promise<WorkoutTemplate[]> {
  const all = await db.templates.toArray();
  const rank = (t: WorkoutTemplate) => TEMPLATE_ENVIRONMENTS.indexOf(t.environment);
  return all.sort((a, b) => rank(a) - rank(b) || Number(a.isCustom) - Number(b.isCustom) || a.name.localeCompare(b.name, 'fr'));
}

export async function getTemplate(templateId: string): Promise<WorkoutTemplate | undefined> {
  return db.templates.get(templateId);
}

// ───────────────────────── Écriture / suppression ─────────────────────────

/**
 * Synchronisation non destructive de la bibliothèque d'exercices :
 *  - ajoute les exercices de la bibliothèque absents de la base ;
 *  - met à jour muscles, modalité et distance des exercices de la bibliothèque ;
 *  - ne touche jamais aux exercices personnalisés, aux séances ni aux séries.
 */
export async function syncSeedExercises(): Promise<{ added: number; updated: number }> {
  return db.transaction('rw', db.exercises, async () => {
    const existing = await db.exercises.bulkGet(SEED_EXERCISES.map((e) => e.id));
    let added = 0;
    let updated = 0;
    for (const [i, seed] of SEED_EXERCISES.entries()) {
      const current = existing[i];
      if (!current) {
        await db.exercises.add({ ...seed, muscles: [...seed.muscles] });
        added++;
      } else if (
        !current.isCustom &&
        ((!current.musclesCustomized && (current.muscles.join() !== seed.muscles.join() || !sameRoles(rolesOf(current), rolesOf(seed)) || !current.muscleRoles)) ||
          current.trackingMode !== seed.trackingMode ||
          current.tracksDistance !== seed.tracksDistance ||
          current.environment !== seed.environment ||
          (current.aliases ?? []).join('|') !== (seed.aliases ?? []).join('|'))
      ) {
        await db.exercises.update(seed.id, {
          // V12.2 : noms anglais tenus à jour par la bibliothèque.
          aliases: seed.aliases ? [...seed.aliases] : undefined,
          // Muscles réglés par l'utilisateur (V8.4) : jamais écrasés par la bibliothèque.
          muscles: current.musclesCustomized ? current.muscles : [...seed.muscles],
          muscleRoles: current.musclesCustomized ? rolesOf(current) : { ...rolesOf(seed) },
          trackingMode: seed.trackingMode,
          tracksDistance: seed.tracksDistance,
          environment: seed.environment,
        });
        updated++;
      }
    }
    // V11.5.1 : un exercice personnel sans muscle (import CSV d'avant la V11.3) reçoit le muscle
    // déduit de son nom, pour apparaître sur la silhouette et dans la fatigue.
    const library = await db.exercises.toArray();
    for (const orphan of library.filter((e) => e.isCustom && e.muscles.length === 0)) {
      await db.exercises.update(orphan.id, { muscles: guessMusclesFromName(orphan.name, orphan.trackingMode, library) });
    }
    return { added, updated };
  });
}

/** Synchronisation non destructive des modèles fournis (les modèles personnels ne sont jamais touchés). */
export async function syncSeedTemplates(): Promise<{ added: number; updated: number }> {
  return db.transaction('rw', db.templates, async () => {
    const existing = await db.templates.bulkGet(SEED_TEMPLATES.map((t) => t.id));
    let added = 0;
    let updated = 0;
    for (const [i, seed] of SEED_TEMPLATES.entries()) {
      const current = existing[i];
      const copy: WorkoutTemplate = { ...seed, items: seed.items.map((item) => ({ ...item })) };
      if (!current) {
        await db.templates.add(copy);
        added++;
      } else if (!current.isCustom && JSON.stringify(current) !== JSON.stringify(copy)) {
        await db.templates.put(copy);
        updated++;
      }
    }
    return { added, updated };
  });
}

export async function addExercise(
  input: Pick<Exercise, 'name' | 'category' | 'muscles' | 'trackingMode'> & Partial<Pick<Exercise, 'tracksDistance' | 'environment' | 'muscleRoles'>>,
): Promise<Exercise> {
  const name = input.name.trim();
  if (!name) throw new Error('Donnez un nom à l\u2019exercice.');
  // V12.2.1 : rôles par faisceau (créateur) ; sinon déduits de la liste (1er principal).
  const roles = input.muscleRoles ? normalizeRoles(input.muscleRoles) : null;
  if (input.muscleRoles && (!Object.values(input.muscleRoles).includes('primary') || !Object.values(roles ?? {}).includes('primary'))) throw new Error('Choisissez au moins un muscle principal pour cet exercice.');
  const muscles = roles ? orderedMuscles(roles) : normalizeMuscleIds(input.muscles);
  // V11.3 : sans muscle principal, l'exercice serait invisible sur la silhouette et dans la fatigue.
  if (muscles.length === 0) throw new Error('Choisissez au moins un muscle principal pour cet exercice.');
  const exercise: Exercise = {
    ...input,
    name: name.slice(0, 60),
    muscles,
    ...(roles ? { muscleRoles: roles } : {}),
    tracksDistance: input.tracksDistance ?? false,
    environment: input.environment ?? DEFAULT_ENVIRONMENT_BY_CATEGORY[input.category],
    id: newId(),
    isCustom: true,
    createdAt: Date.now(),
  };
  await db.exercises.add(exercise);
  return exercise;
}

/** Démarre une séance libre, ou renvoie celle déjà en cours (une seule à la fois). */
export async function startWorkout(): Promise<Workout> {
  return db.transaction('rw', db.workouts, async () => {
    const existing = await getActiveWorkout();
    if (existing) return existing;
    const workout: Workout = { id: newId(), startedAt: Date.now(), endedAt: null, templateId: null, title: null, sessionRpe: null };
    await db.workouts.add(workout);
    return workout;
  });
}

/**
 * Démarre une séance depuis un modèle : toutes les séries prévues sont créées
 * (non validées), pré-remplies avec la dernière performance de chaque exercice,
 * sinon avec les cibles du modèle. Renvoie la séance en cours si elle existe déjà.
 */
export async function startWorkoutFromTemplate(templateId: string): Promise<Workout> {
  return db.transaction('rw', [db.workouts, db.sets, db.exercises, db.templates], async () => {
    const existing = await getActiveWorkout();
    if (existing) return existing;
    const template = await db.templates.get(templateId);
    if (!template) throw new Error('Modèle introuvable.');

    const workout: Workout = {
      id: newId(),
      startedAt: Date.now(),
      endedAt: null,
      templateId,
      title: null,
      sessionRpe: null,
      // V13 : supersets du modèle repris dans la séance (modifiables ensuite).
      supersets: template.items.filter((item, i) => item.circuit && i < template.items.length - 1).map((item) => item.exerciseId),
    };
    await db.workouts.add(workout);

    let order = 0;
    for (const item of template.items) {
      const exercise = await db.exercises.get(item.exerciseId);
      if (!exercise) continue;
      const timedMode = exercise.trackingMode === 'timed';
      const previous = await getLastPerformance(exercise.id);
      for (let i = 0; i < item.sets; i++) {
        const source = previous[i] ?? previous[previous.length - 1];
        const base = source ? valuesOf(source) : defaultSetValues(exercise.trackingMode, exercise.tracksDistance);
        await db.sets.add(
          buildSet(workout.id, exercise.id, order++, {
            ...base,
            reps: timedMode ? 0 : (source?.reps ?? item.repsMax ?? item.repsMin ?? base.reps),
            durationSec: timedMode ? (item.durationSec ?? source?.durationSec ?? base.durationSec) : 0,
            distanceMeters: exercise.tracksDistance ? (item.distanceMeters ?? source?.distanceMeters ?? base.distanceMeters) : null,
          }),
        );
      }
    }
    return workout;
  });
}

/**
 * Termine une séance : les séries non validées sont supprimées.
 * Une séance sans aucune série validée est abandonnée (supprimée).
 */
/** Séance vide (aucune série, aucun bilan) laissée ouverte plus longtemps que ceci : abandonnée au démarrage. */
export const STALE_EMPTY_WORKOUT_MS = 6 * 3_600_000;

/**
 * Hygiène au démarrage (V10.1.1) : une séance « en cours » sans aucune série ni bilan,
 * ouverte depuis plus de 6 h, est abandonnée (elle ne contient aucune donnée).
 */
export async function discardStaleEmptyWorkout(now: number = Date.now()): Promise<boolean> {
  return db.transaction('rw', db.workouts, db.sets, async () => {
    const active = await getActiveWorkout();
    if (!active || now - active.startedAt < STALE_EMPTY_WORKOUT_MS || active.sessionNote) return false;
    if ((await db.sets.where('workoutId').equals(active.id).count()) > 0) return false;
    await db.workouts.delete(active.id);
    return true;
  });
}

/**
 * Récupération (V10.1.1, fiche d'erreur) : termine la séance en cours sans rien perdre
 * (séries validées gardées, séries non validées et séance vide abandonnées).
 */
export async function recoverActiveWorkout(): Promise<'saved' | 'discarded' | 'none'> {
  const active = await getActiveWorkout();
  return active ? finishWorkout(active.id) : 'none';
}

export async function finishWorkout(workoutId: string, sessionRpe: number | null = null): Promise<'saved' | 'discarded'> {
  return db.transaction('rw', db.workouts, db.sets, async () => {
    const sets = await db.sets.where('workoutId').equals(workoutId).toArray();
    const pending = sets.filter((s) => !s.completed).map((s) => s.id);
    await db.sets.bulkDelete(pending);
    const workout = await db.workouts.get(workoutId);
    // Rien de validé : séance abandonnée, sauf si elle porte un bilan (V9).
    if (pending.length === sets.length && !workout?.sessionNote) {
      await db.workouts.delete(workoutId);
      return 'discarded';
    }
    // RPE choisi à la fin, sinon celui déjà estimé par le copilote (V9).
    await db.workouts.update(workoutId, { endedAt: Date.now(), sessionRpe: validRpe(sessionRpe) ?? workout?.sessionRpe ?? null });
    return 'saved';
  });
}

export async function addSet(
  workoutId: string,
  exerciseId: string,
  values: Partial<SetValues> & { cardio?: CardioMetrics | undefined } = {},
): Promise<WorkoutSet> {
  return db.transaction('rw', db.sets, async () => {
    const existing = await db.sets.where('workoutId').equals(workoutId).toArray();
    const order = existing.reduce((max, s) => Math.max(max, s.order), -1) + 1;
    const set = buildSet(workoutId, exerciseId, order, values);
    await db.sets.add(set);
    return set;
  });
}

/**
 * Met à jour une série. À la validation d'un exercice au poids du corps, le poids
 * de corps du moment est relevé sur la série : son volume et ses records restent
 * fidèles même si le poids change ensuite.
 */
export async function updateSet(setId: string, patch: SetPatch): Promise<void> {
  await db.transaction('rw', [db.sets, db.exercises, db.bodyMetrics, db.settings], async () => {
    const changes: Partial<WorkoutSet> = { ...patch };
    // Cardio (V12.2) : mesures bornées ; aucune mesure → champ retiré.
    if ('cardio' in patch) changes.cardio = cleanCardio(patch.cardio);
    if (patch.completed !== undefined) {
      changes.completedAt = patch.completed ? Date.now() : null;
      changes.bodyweightKg = null;
      if (patch.completed) {
        const set = await db.sets.get(setId);
        const exercise = set ? await db.exercises.get(set.exerciseId) : undefined;
        if (exercise?.trackingMode === 'bodyweight') changes.bodyweightKg = await getEffectiveBodyweight();
      }
    }
    await db.sets.update(setId, changes);
  });
}

/**
 * Supersets de la séance (V13) : exercices liés au suivant. Liste vide = aucun lien ; le repos
 * ne part alors qu'à la fin du tour des exercices liés.
 */
export async function setWorkoutSupersets(workoutId: string, exerciseIds: readonly string[]): Promise<void> {
  await db.workouts.update(workoutId, { supersets: [...new Set(exerciseIds)] });
}

export async function deleteSet(setId: string): Promise<void> {
  await db.sets.delete(setId);
}

export async function deleteWorkout(workoutId: string): Promise<void> {
  await db.transaction('rw', db.workouts, db.sets, async () => {
    await db.sets.where('workoutId').equals(workoutId).delete();
    await db.workouts.delete(workoutId);
  });
}

/** Enregistre les réglages (les champs absents reprennent leur valeur par défaut). */
export async function saveSettings(settings: Partial<AppSettings>): Promise<void> {
  await db.settings.put({ key: 'app', value: sanitizeSettings(settings) });
}

/** Note la date de la dernière sauvegarde JSON exportée (rappel à 7 jours dans Réglages). */
export async function markBackupDone(at: number = Date.now()): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    await saveSettings({ ...(await getSettings()), lastBackupAt: at });
  });
}

/**
 * Enregistre le poids du jour `date` : met à jour la mesure existante de ce jour
 * ou en crée une (une mesure par jour au plus).
 */
export async function saveBodyMetric(date: string, weightKg: number, note?: string, waistCm?: number | null): Promise<BodyMetric> {
  if (!isDayKey(date)) throw new Error(`Date invalide : ${date}`);
  if (!Number.isFinite(weightKg)) throw new Error('Poids invalide');
  return db.transaction('rw', db.bodyMetrics, async () => {
    const existing = await db.bodyMetrics.where('date').equals(date).first();
    // Note non fournie (`undefined`) : celle de la pesée du jour est conservée (V11.5.1).
    const metric: BodyMetric = { id: existing?.id ?? newId(), date, weightKg: clampWeight(weightKg), note: (note ?? existing?.note ?? '').trim() };
    const waist = waistCm === undefined ? (existing?.waistCm ?? null) : inRange(waistCm, PROFILE_RANGES.waist);
    if (waist !== null) metric.waistCm = waist;
    await db.bodyMetrics.put(metric);
    return metric;
  });
}

export async function deleteBodyMetric(id: string): Promise<void> {
  await db.bodyMetrics.delete(id);
}

const longDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });

/** Crée un modèle personnel à partir des séries validées d'une séance. */
export async function saveWorkoutAsTemplate(workoutId: string, name?: string): Promise<WorkoutTemplate> {
  return db.transaction('rw', [db.templates, db.workouts, db.sets, db.exercises, db.settings], async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) throw new Error('Séance introuvable.');
    // V13 : une séance en cours s'enregistre avec toutes ses séries prévues.
    const all = await getSetsForWorkout(workoutId);
    const sets = workout.endedAt === null ? all : all.filter((s) => s.completed);
    if (sets.length === 0) throw new Error(workout.endedAt === null ? 'Ajoutez au moins un exercice avant d’en faire un modèle.' : 'Aucune série validée dans cette séance.');
    const settings = await getSettings();
    const groups = groupSetsByExercise(sets);
    const exercises = await db.exercises.bulkGet(groups.map((g) => g.exerciseId));
    const template0 = workout.templateId ? await db.templates.get(workout.templateId) : undefined;
    const links = new Set(workout.supersets ?? template0?.items.filter((i) => i.circuit).map((i) => i.exerciseId) ?? []);

    const items: TemplateItem[] = groups.map((g, i) => {
      const exercise = exercises[i];
      const timedMode = exercise?.trackingMode === 'timed';
      const reps = g.sets.map((s) => s.reps).filter((r) => r > 0);
      const longest = Math.max(0, ...g.sets.map((s) => s.durationSec));
      return {
        exerciseId: g.exerciseId,
        sets: g.sets.length,
        repsMin: !timedMode && reps.length > 0 ? Math.min(...reps) : null,
        repsMax: !timedMode && reps.length > 0 ? Math.max(...reps) : null,
        durationSec: timedMode && longest > 0 && !exercise?.tracksDistance ? Math.round(longest) : null,
        distanceMeters: timedMode ? (g.sets.find((s) => s.distanceMeters)?.distanceMeters ?? null) : null,
        restSec: exercise && isCompound(exercise) ? settings.restCompoundSec : settings.restSeconds,
        // Supersets (V13) : lien vers l'exercice suivant, jamais sur le dernier.
        ...(links.has(g.exerciseId) && i < groups.length - 1 ? { circuit: true } : {}),
      };
    });
    const atGym = exercises.some((e) => e?.category === 'machine' || e?.category === 'free-weight');
    const minutes = workout.endedAt ? Math.round((workout.endedAt - workout.startedAt) / 60_000) : sets.length * 3;

    const template: WorkoutTemplate = {
      id: newId(),
      name: name?.trim() || `Séance du ${longDate.format(workout.startedAt)}`,
      environment: atGym ? 'gym' : 'home',
      estimatedMinutes: Math.max(5, minutes),
      items,
      isCustom: true,
    };
    await db.templates.add(template);
    return template;
  });
}

/** Données saisies dans le créateur de modèles. */
export type TemplateInput = Pick<WorkoutTemplate, 'name' | 'environment' | 'estimatedMinutes' | 'items'>;

/**
 * Crée (sans `id`) ou met à jour (avec `id`) un modèle PERSONNEL. Les modèles fournis
 * ne sont jamais modifiés : en éditer un en crée une copie personnelle.
 */
export async function saveTemplate(input: TemplateInput, id?: string): Promise<WorkoutTemplate> {
  const name = input.name.trim();
  if (!name) throw new Error('Donnez un nom au modèle.');
  if (input.items.length === 0) throw new Error('Ajoutez au moins un exercice.');
  return db.transaction('rw', [db.templates, db.exercises], async () => {
    const known = new Set((await db.exercises.bulkGet(input.items.map((i) => i.exerciseId))).filter(Boolean).map((e) => e!.id));
    const items: TemplateItem[] = input.items.map((item, index) => {
      if (!known.has(item.exerciseId)) throw new Error('Exercice introuvable dans le modèle.');
      // Le dernier exercice ne peut pas « enchaîner » ; un exercice enchaîné n'a pas de repos.
      const circuit = item.circuit === true && index < input.items.length - 1;
      const repsMin = item.repsMin !== null && item.repsMin > 0 ? Math.round(item.repsMin) : null;
      const repsMax = item.repsMax !== null && item.repsMax > 0 ? Math.round(item.repsMax) : repsMin;
      return {
        exerciseId: item.exerciseId,
        sets: Math.min(20, Math.max(1, Math.round(item.sets))),
        repsMin: repsMin !== null && repsMax !== null ? Math.min(repsMin, repsMax) : repsMin,
        repsMax: repsMin !== null && repsMax !== null ? Math.max(repsMin, repsMax) : repsMax,
        durationSec: item.durationSec !== null && item.durationSec > 0 ? Math.round(item.durationSec) : null,
        distanceMeters: item.distanceMeters !== null && item.distanceMeters > 0 ? Math.round(item.distanceMeters) : null,
        restSec: circuit ? 0 : Math.min(600, Math.max(0, Math.round(item.restSec))),
        ...(circuit ? { circuit: true } : {}),
      };
    });
    const existing = id ? await db.templates.get(id) : undefined;
    const template: WorkoutTemplate = {
      id: existing?.isCustom ? existing.id : newId(),
      name: name.slice(0, 60),
      environment: input.environment,
      estimatedMinutes: Math.min(240, Math.max(5, Math.round(input.estimatedMinutes))),
      items,
      isCustom: true,
    };
    await db.templates.put(template);
    return template;
  });
}

const validRpe = (v: number | null | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 10 ? v : null;

/**
 * Écrit une séance passée et ses séries VALIDÉES (création ou remplacement complet).
 * Pour un exercice au poids du corps, le poids retenu est la dernière mesure à cette date.
 */
async function writePastWorkout(draft: PastWorkoutDraft, now: number, existingId: string | null): Promise<Workout> {
  if (!Number.isFinite(draft.startedAt)) throw new Error('Date de séance invalide.');
  if (draft.startedAt > now + 5 * 60_000) throw new Error('La séance ne peut pas être dans le futur.');
  const entries = draft.entries.filter((e) => e.sets.length > 0);
  if (entries.length === 0) throw new Error('Ajoutez au moins une série.');

  return db.transaction('rw', [db.workouts, db.sets, db.exercises, db.bodyMetrics, db.settings], async () => {
    const exercises = await db.exercises.bulkGet(entries.map((e) => e.exerciseId));
    if (exercises.some((e) => !e)) throw new Error('Exercice introuvable.');
    const metric = await db.bodyMetrics.where('date').belowOrEqual(toDayKey(draft.startedAt)).last();
    const bodyweightKg = metric?.weightKg ?? (await getSettings()).defaultBodyweightKg;

    const previous = existingId ? await db.workouts.get(existingId) : undefined;
    if (existingId && !previous) throw new Error('Séance introuvable.');
    if (previous && previous.endedAt === null) throw new Error('Terminez la séance en cours avant de la modifier.');

    const totalSets = entries.reduce((n, e) => n + e.sets.length, 0);
    const workout: Workout = {
      id: previous?.id ?? newId(),
      startedAt: draft.startedAt,
      // Séance consignée : 3 min par série ; séance modifiée : durée réelle conservée si elle couvre les séries.
      endedAt: Math.max(
        draft.startedAt + Math.max(1, totalSets) * 180_000,
        previous?.endedAt ? draft.startedAt + (previous.endedAt - previous.startedAt) : 0,
      ),
      templateId: draft.templateId,
      title: draft.title?.trim() ? draft.title.trim().slice(0, 80) : null,
      // `undefined` : RPE inchangé ; `null` : RPE effacé.
      sessionRpe: validRpe(draft.sessionRpe === undefined ? (previous?.sessionRpe ?? null) : draft.sessionRpe),
    };
    if (previous?.sessionNote) workout.sessionNote = previous.sessionNote; // note de bilan conservée (V9)
    // Muscles ajustés (V8.4) : conservés pour les exercices toujours présents dans la séance.
    const kept = Object.entries(previous?.muscleOverrides ?? {}).filter(([id]) => entries.some((e) => e.exerciseId === id));
    if (kept.length) workout.muscleOverrides = Object.fromEntries(kept);
    await db.workouts.put(workout);
    if (previous) await db.sets.where('workoutId').equals(previous.id).delete();

    let order = 0;
    for (const [i, entry] of entries.entries()) {
      const mode = exercises[i]!.trackingMode;
      for (const draftSet of entry.sets) {
        const set = buildSet(workout.id, entry.exerciseId, order, {
          weightKg: mode === 'weighted' ? Math.max(0, draftSet.weightKg) : 0,
          addedWeightKg: mode === 'bodyweight' ? Math.max(0, draftSet.addedWeightKg) : 0,
          reps: mode === 'timed' ? 0 : Math.max(0, Math.round(draftSet.reps)),
          durationSec: mode === 'timed' ? Math.max(0, draftSet.durationSec) : 0,
          distanceMeters: mode === 'timed' && draftSet.distanceMeters ? draftSet.distanceMeters : null,
          cardio: mode === 'timed' ? draftSet.cardio : undefined,
        });
        await db.sets.add({
          ...set,
          // V12.2 : l'échauffement survit à la modification d'une séance du Carnet.
          ...(draftSet.isWarmup ? { isWarmup: true } : {}),
          rpe: validRpe(draftSet.rpe),
          bodyweightKg: mode === 'bodyweight' ? bodyweightKg : null,
          completed: true,
          completedAt: draft.startedAt + (order + 1) * 180_000,
        });
        order++;
      }
    }
    return workout;
  });
}

/** Consigne une séance passée (Carnet, V7) : séance terminée, séries validées et datées. */
export async function logPastWorkout(draft: PastWorkoutDraft, now: number = Date.now()): Promise<Workout> {
  return writePastWorkout(draft, now, null);
}

/**
 * Modifie une séance terminée du Carnet (V8) : date, titre, RPE et l'ensemble de ses
 * séries (corriger, ajouter, supprimer). PR et fatigue se recalculent d'eux-mêmes.
 */
export async function updatePastWorkout(workoutId: string, draft: PastWorkoutDraft, now: number = Date.now()): Promise<Workout> {
  return writePastWorkout(draft, now, workoutId);
}

/** Brouillon éditable d'une séance enregistrée (séries validées seulement). */
export async function getWorkoutDraft(workoutId: string): Promise<PastWorkoutDraft | undefined> {
  const workout = await db.workouts.get(workoutId);
  if (!workout) return undefined;
  const sets = (await getSetsForWorkout(workoutId)).filter((s) => s.completed);
  const entries: PastWorkoutDraft['entries'] = [];
  for (const set of sets) {
    const draftSet = {
      weightKg: set.weightKg,
      addedWeightKg: set.addedWeightKg,
      reps: set.reps,
      durationSec: set.durationSec,
      distanceMeters: set.distanceMeters,
      rpe: set.rpe,
      ...(set.isWarmup ? { isWarmup: true } : {}),
      ...(set.cardio ? { cardio: { ...set.cardio } } : {}),
    };
    const last = entries[entries.length - 1];
    if (last && last.exerciseId === set.exerciseId) last.sets.push(draftSet);
    else entries.push({ exerciseId: set.exerciseId, sets: [draftSet] });
  }
  return { startedAt: workout.startedAt, title: workout.title, templateId: workout.templateId, entries, sessionRpe: workout.sessionRpe };
}

// ───────────────────────── Préférences par exercice (V8) ─────────────────────────

export async function getExercisePrefs(): Promise<Map<string, ExercisePref>> {
  const prefs = await db.exercisePrefs.toArray();
  return new Map(prefs.map((p) => [p.exerciseId, p]));
}

/** Note technique et/ou repos propre à un exercice (persistants d'une séance à l'autre). */
export async function saveExercisePref(exerciseId: string, patch: Partial<Pick<ExercisePref, 'note' | 'restSec'>>): Promise<ExercisePref> {
  return db.transaction('rw', db.exercisePrefs, async () => {
    const current = await db.exercisePrefs.get(exerciseId);
    const restSec = patch.restSec === undefined ? (current?.restSec ?? null) : patch.restSec;
    const pref: ExercisePref = {
      exerciseId,
      note: (patch.note ?? current?.note ?? '').trim().slice(0, 80),
      restSec: typeof restSec === 'number' && restSec > 0 ? Math.min(900, Math.round(restSec)) : null,
      updatedAt: Date.now(),
    };
    await db.exercisePrefs.put(pref);
    return pref;
  });
}

// ───────────────────────── Parcours (V8) ─────────────────────────

/** Parcours enregistrés, du plus récent au plus ancien. */
export async function getRoutes(): Promise<SavedRoute[]> {
  return (await db.routes.orderBy('createdAt').toArray()).reverse();
}

const cleanPoints = (points: ReadonlyArray<readonly [number, number]>): Array<[number, number]> =>
  points
    .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)
    .map(([lat, lng]) => [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6]);

/** Enregistre un tracé posé à la main (distance recalculée, jamais reprise de l'UI). */
export async function saveRoute(name: string, points: ReadonlyArray<readonly [number, number]>): Promise<SavedRoute> {
  const clean = cleanPoints(points);
  if (clean.length < 2) throw new Error('Posez au moins deux points.');
  const route: SavedRoute = {
    id: newId(),
    name: name.trim().slice(0, 60) || 'Parcours',
    kind: 'drawn',
    points: clean,
    distanceMeters: Math.round(pathDistance(clean)),
    durationSec: null,
    workoutId: null,
    createdAt: Date.now(),
    track: null,
  };
  await db.routes.add(route);
  return route;
}

export async function deleteRoute(routeId: string): Promise<void> {
  await db.routes.delete(routeId);
}

/** Séance par identifiant (lecture). */
export async function getWorkout(workoutId: string): Promise<Workout | undefined> {
  return db.workouts.get(workoutId);
}

/** Sensation globale (RPE 1 à 10, ou `null`) d'une séance terminée, notée après coup. */
export async function setWorkoutRpe(workoutId: string, sessionRpe: number | null): Promise<void> {
  await db.workouts.update(workoutId, { sessionRpe: validRpe(sessionRpe) });
}

// ───────────────────────── Bilan de séance (V9) ─────────────────────────

export const MAX_SESSION_NOTE = 1000;

/** Note de bilan écrite ou corrigée à la main dans le Carnet (`null` ou vide : supprimée). */
export async function setWorkoutNote(workoutId: string, note: string | null): Promise<void> {
  const clean = note?.trim().slice(0, MAX_SESSION_NOTE) || undefined;
  const updated = await db.workouts.update(workoutId, { sessionNote: clean });
  if (!updated && !(await db.workouts.get(workoutId))) throw new Error('Séance introuvable.');
}

/** Séance du jour créée pour porter un bilan quand aucune séance n'existe (V9). */
export async function createReviewWorkout(startedAt: number = Date.now()): Promise<Workout> {
  const workout: Workout = { id: newId(), startedAt, endedAt: startedAt, templateId: null, title: 'Bilan du jour', sessionRpe: null };
  await db.workouts.add(workout);
  return workout;
}

export interface SessionReviewInput {
  note: string | null;
  rpe: number | null;
  /** Muscles douloureux à ajouter aux muscles sollicités (secondaires). */
  extraMuscles: readonly MuscleGroup[];
  /** Exercices visés par ces muscles ; vide : tous les exercices de la séance. */
  muscleExerciseIds?: readonly string[];
  /** Notes techniques à ajouter à la note persistante de l'exercice. */
  exerciseNotes: ReadonlyArray<{ exerciseId: string; note: string }>;
}

/**
 * Applique un bilan VALIDÉ par l'utilisateur (V9, « Valider et enregistrer ») en une
 * transaction : note ajoutée à celle de la séance, RPE, muscles ajoutés à la fatigue 72 h
 * (comme muscles secondaires, ajustement de séance V8.4), notes techniques complétées.
 * Renvoie le nombre d'exercices dont les muscles ont changé et le nombre d'exercices visés.
 */
export async function applySessionReview(workoutId: string, input: SessionReviewInput): Promise<{ musclesUpdated: number; musclesTargets: number }> {
  return db.transaction('rw', [db.workouts, db.sets, db.exercises, db.exercisePrefs], async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) throw new Error('Séance introuvable.');
    const changes: Partial<Workout> = {};

    const note = input.note?.trim();
    if (note) changes.sessionNote = (workout.sessionNote ? `${workout.sessionNote}\n${note}` : note).slice(0, MAX_SESSION_NOTE);
    const rpe = validRpe(input.rpe);
    if (rpe !== null) changes.sessionRpe = rpe;

    let musclesUpdated = 0;
    let musclesTargets = 0;
    const extra = normalizeMuscleIds([...input.extraMuscles]);
    if (extra.length > 0) {
      const sets = await db.sets.where('workoutId').equals(workoutId).toArray();
      const present = [...new Set(sets.map((s) => s.exerciseId))];
      const targeted = (input.muscleExerciseIds ?? []).filter((id) => present.includes(id));
      const overrides = { ...(workout.muscleOverrides ?? {}) };
      for (const exerciseId of targeted.length > 0 ? targeted : present) {
        const exercise = await db.exercises.get(exerciseId);
        if (!exercise) continue;
        musclesTargets++;
        // Douleur ou crampe : le muscle compte au moins comme secondaire (50 %).
        const current = overrides[exerciseId] ?? rolesOf(exercise);
        const next: MuscleRoles = { ...current };
        for (const m of extra) if (!next[m] || next[m] === 'tertiary') next[m] = 'secondary';
        if (!sameRoles(next, current)) {
          overrides[exerciseId] = next;
          musclesUpdated++;
        }
      }
      if (musclesUpdated > 0) changes.muscleOverrides = overrides;
    }
    if (Object.keys(changes).length > 0) await db.workouts.update(workoutId, changes);

    for (const { exerciseId, note: text } of input.exerciseNotes) {
      const clean = text.trim();
      if (!clean || !(await db.exercises.get(exerciseId))) continue;
      const current = await db.exercisePrefs.get(exerciseId);
      const merged = current?.note ? (current.note.includes(clean) ? current.note : `${current.note} · ${clean}`) : clean;
      await db.exercisePrefs.put({ exerciseId, note: merged.slice(0, 80), restSec: current?.restSec ?? null, updatedAt: Date.now() });
    }
    return { musclesUpdated, musclesTargets };
  });
}

/** Supprime une course : sa séance du Carnet (et sa série) et son tracé. */
export async function deleteRun(routeId: string): Promise<void> {
  await db.transaction('rw', [db.routes, db.workouts, db.sets], async () => {
    const route = await db.routes.get(routeId);
    if (route?.workoutId) {
      await db.sets.where('workoutId').equals(route.workoutId).delete();
      await db.workouts.delete(route.workoutId);
    }
    await db.routes.delete(routeId);
  });
}

export interface RunRecord {
  startedAt: number;
  endedAt: number;
  /** Temps de course (pauses exclues), en secondes. */
  durationSec: number;
  /** Points validés ; avec vitesse (V8.1), la télémétrie complète est conservée. */
  points: readonly (TrackPoint | TrackSample)[];
  sessionRpe: number | null;
  name?: string;
}

/**
 * Enregistre une course GPS : séance dans le Carnet (série « Course à pied » validée,
 * durée + distance, donc présente dans les records chronos) et tracé lié.
 */
export async function saveRun(run: RunRecord): Promise<{ workout: Workout; route: SavedRoute }> {
  const points = cleanPoints(run.points.map((p) => [p.lat, p.lng] as const));
  const distanceMeters = Math.round(pathDistance(points));
  if (distanceMeters < 10 || run.durationSec <= 0) throw new Error('Course trop courte pour être enregistrée.');
  return db.transaction('rw', [db.workouts, db.sets, db.routes, db.exercises], async () => {
    const exercise = await db.exercises.get('seed-run');
    if (!exercise) throw new Error('Exercice « Course à pied » introuvable.');
    const label = distanceMeters < 1000 ? `${distanceMeters} m` : `${(distanceMeters / 1000).toFixed(2).replace('.', ',')} km`;
    const workout: Workout = {
      id: newId(),
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      templateId: null,
      title: run.name?.trim() ? run.name.trim().slice(0, 80) : `Course · ${label}`,
      sessionRpe: validRpe(run.sessionRpe),
    };
    await db.workouts.add(workout);
    await db.sets.add({
      ...buildSet(workout.id, exercise.id, 0, { durationSec: Math.round(run.durationSec * 10) / 10, distanceMeters }),
      completed: true,
      completedAt: run.endedAt,
    });
    const route: SavedRoute = {
      id: newId(),
      name: workout.title ?? 'Course',
      kind: 'recorded',
      points,
      distanceMeters,
      durationSec: Math.round(run.durationSec),
      workoutId: workout.id,
      createdAt: run.endedAt,
      track: cleanTrack(run.points),
    };
    await db.routes.add(route);
    return { workout, route };
  });
}

/** Supprime un modèle personnel (les modèles fournis ne sont pas supprimables). */
export async function deleteTemplate(templateId: string): Promise<void> {
  await db.transaction('rw', db.templates, async () => {
    const template = await db.templates.get(templateId);
    if (template && !template.isCustom) throw new Error('Les modèles fournis ne peuvent pas être supprimés.');
    await db.templates.delete(templateId);
  });
}

// ───────────────────────────── Export / import JSON ─────────────────────────────

export async function exportAll(): Promise<ExportPayload> {
  const [exercises, workouts, sets, bodyMetrics, templates, routes, exercisePrefs, settings] = await Promise.all([
    db.exercises.toArray(),
    db.workouts.toArray(),
    db.sets.toArray(),
    getBodyMetrics(),
    db.templates.toArray(),
    db.routes.toArray(),
    db.exercisePrefs.toArray(),
    getSettings(),
  ]);
  const payload: ExportPayload = {
    app: 'TrackLab',
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    exercises,
    workouts,
    sets,
    bodyMetrics,
    templates,
    routes,
    exercisePrefs,
    settings,
  };
  // V6 : somme de contrôle du contenu, vérifiée à l'import.
  return { ...payload, checksum: computeChecksum({ ...payload }) };
}

/**
 * Remplace (par défaut) ou fusionne les données locales avec un export validé,
 * puis resynchronise la bibliothèque fournie (exercices et modèles).
 * À n'appeler qu'après une confirmation explicite de l'utilisateur dans l'UI.
 */
export async function importAll(
  payload: ExportPayload,
  mode: 'replace' | 'merge' = 'replace',
): Promise<void> {
  await db.transaction(
    'rw',
    [db.exercises, db.workouts, db.sets, db.settings, db.bodyMetrics, db.templates, db.routes, db.exercisePrefs],
    async () => {
      if (mode === 'replace') {
        await Promise.all([
          db.exercises.clear(),
          db.workouts.clear(),
          db.sets.clear(),
          db.bodyMetrics.clear(),
          db.templates.clear(),
          db.routes.clear(),
          db.exercisePrefs.clear(),
        ]);
      } else {
        // Fusion : la mesure importée remplace celle du même jour (index unique sur date).
        await db.bodyMetrics.where('date').anyOf(payload.bodyMetrics.map((m) => m.date)).delete();
      }
      await db.exercises.bulkPut(payload.exercises);
      await db.workouts.bulkPut(payload.workouts);
      await db.sets.bulkPut(payload.sets);
      await db.bodyMetrics.bulkPut(payload.bodyMetrics);
      await db.templates.bulkPut(payload.templates);
      await db.routes.bulkPut(payload.routes);
      await db.exercisePrefs.bulkPut(payload.exercisePrefs);
      // La date de dernière sauvegarde est propre à l'appareil : le fichier contient celle
      // d'avant son propre export, la restaurer ferait croire à une sauvegarde plus ancienne.
      const current = await db.settings.get('app');
      await db.settings.put({
        key: 'app',
        value: sanitizeSettings({ ...payload.settings, lastBackupAt: current?.value.lastBackupAt ?? null }),
      });
    },
  );
  await syncSeedExercises();
  await syncSeedTemplates();
}

// Validation stricte d'un fichier importé (donnée non fiable).

type UnknownRecord = Record<string, unknown>;

function fail(message: string): never {
  throw new Error(`Import invalide : ${message}.`);
}

const isRecord = (v: unknown): v is UnknownRecord =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const numberOrNull = (v: unknown): number | null => (isNumber(v) ? v : null);
const positiveOrNull = (v: unknown): number | null => (isNumber(v) && v > 0 ? v : null);
function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function parseExercise(v: unknown, i: number): Exercise {
  if (!isRecord(v)) fail(`exercice n° ${i + 1}`);
  const { id, name, category, muscles, isCustom, createdAt, tracksDistance } = v;
  if (!isNonEmptyString(id) || !isNonEmptyString(name)) fail(`exercice n° ${i + 1} (id ou nom)`);
  if (!isOneOf(EXERCISE_CATEGORIES, category)) fail(`catégorie de « ${name} »`);
  const trackingMode = normalizeTrackingMode(v.trackingMode ?? v.tracking); // accepte aussi les valeurs V1–V3
  if (!trackingMode) fail(`mode de saisie de « ${name} »`);
  if (!Array.isArray(muscles)) fail(`muscles de « ${name} »`);
  let normalized: MuscleGroup[];
  try {
    normalized = normalizeMuscleIds(muscles, true); // accepte aussi les identifiants V1
  } catch {
    fail(`muscles de « ${name} »`);
  }
  return {
    id,
    name,
    category,
    trackingMode,
    tracksDistance: tracksDistance === true,
    environment: isOneOf(TEMPLATE_ENVIRONMENTS, v.environment) ? v.environment : DEFAULT_ENVIRONMENT_BY_CATEGORY[category],
    muscles: normalized,
    isCustom: isCustom === true,
    createdAt: isNumber(createdAt) ? createdAt : 0,
    ...(v.musclesCustomized === true ? { musclesCustomized: true } : {}),
    ...rolesFromImport(v.muscleRoles),
    ...aliasesFromImport(v.aliases),
  };
}

/** Noms anglais (V12.2) : textes non vides, 12 au plus, 60 caractères chacun. */
function aliasesFromImport(v: unknown): { aliases?: string[] } {
  if (!Array.isArray(v)) return {};
  const list = v.filter((a): a is string => typeof a === 'string' && a.trim() !== '').map((a) => a.trim().slice(0, 60)).slice(0, 12);
  return list.length ? { aliases: list } : {};
}

function parseWorkout(v: unknown, i: number): Workout {
  if (!isRecord(v)) fail(`séance n° ${i + 1}`);
  const { id, startedAt, endedAt, templateId } = v;
  if (!isNonEmptyString(id) || !isNumber(startedAt)) fail(`séance n° ${i + 1}`);
  if (endedAt !== null && !isNumber(endedAt)) fail(`fin de la séance n° ${i + 1}`);
  return {
    id,
    startedAt,
    endedAt,
    templateId: isNonEmptyString(templateId) ? templateId : null,
    title: isNonEmptyString(v.title) ? v.title.trim().slice(0, 80) : null,
    sessionRpe: validRpe(numberOrNull(v.sessionRpe)),
    ...parseMuscleOverrides(v.muscleOverrides),
    ...(typeof v.sessionNote === 'string' && v.sessionNote.trim() ? { sessionNote: v.sessionNote.trim().slice(0, MAX_SESSION_NOTE) } : {}),
    ...(Array.isArray(v.supersets) ? { supersets: v.supersets.filter(isNonEmptyString).slice(0, 50) } : {}),
  };
}

/** Rôles d'un exercice importé (format 12), cohérents avec sa liste de muscles. */
function rolesFromImport(value: unknown): Pick<Exercise, 'muscleRoles' | 'muscles'> | Record<string, never> {
  const roles = normalizeRoles(value);
  return roles ? { muscleRoles: roles, muscles: orderedMuscles(roles) } : {};
}

function parseMuscleOverrides(value: unknown): Pick<Workout, 'muscleOverrides'> {
  if (!isRecord(value)) return {};
  // Format 10-11 : listes (1er principal) ; format 12 : rôles à 3 niveaux.
  const entries: Array<[string, MuscleRoles]> = [];
  for (const [id, raw] of Object.entries(value)) {
    const roles = isNonEmptyString(id) ? normalizeRoles(Array.isArray(raw) ? normalizeMuscleIds(raw) : raw) : null;
    if (roles) entries.push([id, roles]);
  }
  return entries.length ? { muscleOverrides: Object.fromEntries(entries) } : {};
}

/** `legacyBodyweight` : export V1–V3 d'un exercice au poids du corps (lest stocké dans `weightKg`). */
function parseSet(v: unknown, i: number, modeOf: (exerciseId: string) => TrackingMode | undefined, legacy: boolean): WorkoutSet {
  if (!isRecord(v)) fail(`série n° ${i + 1}`);
  const { id, workoutId, exerciseId, order, weightKg, reps, durationSec, completed, completedAt } = v;
  if (!isNonEmptyString(id) || !isNonEmptyString(workoutId) || !isNonEmptyString(exerciseId)) {
    fail(`série n° ${i + 1} (identifiants)`);
  }
  if (!isNumber(order) || !isNumber(weightKg) || !isNumber(reps)) fail(`série n° ${i + 1} (valeurs)`);
  if (typeof completed !== 'boolean') fail(`série n° ${i + 1} (statut)`);
  const legacyBodyweight = legacy && modeOf(exerciseId) === 'bodyweight';
  return {
    id,
    workoutId,
    exerciseId,
    order,
    weightKg: legacyBodyweight ? 0 : weightKg,
    addedWeightKg: legacyBodyweight ? Math.max(0, weightKg) : Math.max(0, numberOrNull(v.addedWeightKg) ?? 0),
    reps,
    durationSec: isNumber(durationSec) ? durationSec : 0,
    distanceMeters: positiveOrNull(v.distanceMeters),
    bodyweightKg: positiveOrNull(v.bodyweightKg),
    rpe: isNumber(v.rpe) && v.rpe >= 1 && v.rpe <= 10 ? v.rpe : null,
    completed,
    completedAt: isNumber(completedAt) ? completedAt : null,
    ...(v.isWarmup === true ? { isWarmup: true } : {}),
    ...(cleanCardio(v.cardio) ? { cardio: cleanCardio(v.cardio)! } : {}),
  };
}

function parseBodyMetric(v: unknown, i: number): BodyMetric {
  if (!isRecord(v)) fail(`mesure n° ${i + 1}`);
  const { id, date, weightKg, note, waistCm } = v;
  if (!isNonEmptyString(id) || !isDayKey(date) || !isNumber(weightKg)) fail(`mesure n° ${i + 1}`);
  const metric: BodyMetric = { id, date, weightKg: clampWeight(weightKg), note: typeof note === 'string' ? note : '' };
  const waist = inRange(waistCm, PROFILE_RANGES.waist);
  if (waist !== null) metric.waistCm = waist;
  return metric;
}

function parseTemplate(v: unknown, i: number, exerciseIds: ReadonlySet<string>): WorkoutTemplate {
  if (!isRecord(v)) fail(`modèle n° ${i + 1}`);
  const { id, name, environment, estimatedMinutes, items, isCustom } = v;
  if (!isNonEmptyString(id) || !isNonEmptyString(name)) fail(`modèle n° ${i + 1} (id ou nom)`);
  if (!isOneOf(TEMPLATE_ENVIRONMENTS, environment)) fail(`environnement du modèle « ${name} »`);
  if (!Array.isArray(items)) fail(`exercices du modèle « ${name} »`);
  return {
    id,
    name,
    environment,
    estimatedMinutes: isNumber(estimatedMinutes) && estimatedMinutes > 0 ? Math.round(estimatedMinutes) : 30,
    isCustom: isCustom !== false,
    items: items.map((item: unknown, j: number): TemplateItem => {
      if (!isRecord(item) || !isNonEmptyString(item.exerciseId) || !exerciseIds.has(item.exerciseId)) {
        fail(`exercice n° ${j + 1} du modèle « ${name} »`);
      }
      const sets = isNumber(item.sets) ? Math.round(item.sets) : 0;
      if (sets < 1 || sets > 20) fail(`nombre de séries du modèle « ${name} »`);
      return {
        exerciseId: item.exerciseId,
        sets,
        repsMin: positiveOrNull(item.repsMin),
        repsMax: positiveOrNull(item.repsMax),
        durationSec: positiveOrNull(item.durationSec),
        distanceMeters: positiveOrNull(item.distanceMeters),
        restSec: isNumber(item.restSec) && item.restSec >= 0 ? Math.round(item.restSec) : 90,
        ...(item.circuit === true && j < items.length - 1 ? { circuit: true } : {}),
      };
    }),
  };
}

function parseRoute(v: unknown, i: number): SavedRoute {
  if (!isRecord(v)) fail(`parcours n° ${i + 1}`);
  const { id, name, kind, points, durationSec, workoutId, createdAt } = v;
  if (!isNonEmptyString(id) || !Array.isArray(points)) fail(`parcours n° ${i + 1}`);
  const clean = cleanPoints(
    points.filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && isNumber(p[0]) && isNumber(p[1])),
  );
  return {
    id,
    name: isNonEmptyString(name) ? name.trim().slice(0, 60) : 'Parcours',
    kind: kind === 'recorded' ? 'recorded' : 'drawn',
    points: clean,
    distanceMeters: Math.round(pathDistance(clean)),
    durationSec: positiveOrNull(durationSec),
    workoutId: isNonEmptyString(workoutId) ? workoutId : null,
    createdAt: isNumber(createdAt) ? createdAt : 0,
    track: cleanTrack(v.track),
  };
}

function parseExercisePref(v: unknown, i: number): ExercisePref {
  if (!isRecord(v) || !isNonEmptyString(v.exerciseId)) fail(`préférence n° ${i + 1}`);
  return {
    exerciseId: v.exerciseId,
    note: typeof v.note === 'string' ? v.note.trim().slice(0, 80) : '',
    restSec: positiveOrNull(v.restSec),
    updatedAt: isNumber(v.updatedAt) ? v.updatedAt : 0,
  };
}

/** Valide un JSON importé (formats V1 à V12) et le convertit en `ExportPayload`. Lève une erreur lisible sinon. */
export function parseExportPayload(raw: unknown): ExportPayload {
  if (!isRecord(raw)) fail("le fichier n'est pas un objet JSON");
  if (raw.app !== 'TrackLab') fail('ce fichier ne provient pas de TrackLab');
  const version = raw.schemaVersion;
  if (typeof version !== 'number' || !SUPPORTED_EXPORT_VERSIONS.includes(version)) {
    fail(`version de format ${String(version)} non prise en charge`);
  }
  // À partir du format 6, la somme de contrôle est obligatoire et doit correspondre au contenu.
  if (version >= 6 && !isChecksumValid(raw)) {
    fail('somme de contrôle invalide (fichier modifié, tronqué ou corrompu)');
  }
  if (!Array.isArray(raw.exercises) || !Array.isArray(raw.workouts) || !Array.isArray(raw.sets)) {
    fail('listes exercises / workouts / sets manquantes');
  }

  const exercises = raw.exercises.map(parseExercise);
  const modes = new Map(exercises.map((e) => [e.id, e.trackingMode]));
  const workouts = raw.workouts.map(parseWorkout);
  const sets = raw.sets.map((s: unknown, i: number) => parseSet(s, i, (id) => modes.get(id), version < 4));

  // Les exports V1 / V2 n'ont pas de mesures, les V1 – V3 pas de modèles.
  const rawMetrics = raw.bodyMetrics;
  if (rawMetrics !== undefined && !Array.isArray(rawMetrics)) fail('liste bodyMetrics invalide');
  const bodyMetrics = (Array.isArray(rawMetrics) ? rawMetrics : []).map(parseBodyMetric);
  if (new Set(bodyMetrics.map((m) => m.date)).size !== bodyMetrics.length) fail('deux mesures pour le même jour');

  const exerciseIds = new Set(exercises.map((e) => e.id));
  const rawTemplates = raw.templates;
  if (rawTemplates !== undefined && !Array.isArray(rawTemplates)) fail('liste templates invalide');
  const templates = (Array.isArray(rawTemplates) ? rawTemplates : []).map((t: unknown, i: number) =>
    parseTemplate(t, i, exerciseIds),
  );

  const rawRoutes = raw.routes;
  if (rawRoutes !== undefined && !Array.isArray(rawRoutes)) fail('liste routes invalide');
  const routes = (Array.isArray(rawRoutes) ? rawRoutes : []).map(parseRoute);
  const rawPrefs = raw.exercisePrefs;
  if (rawPrefs !== undefined && !Array.isArray(rawPrefs)) fail('liste exercisePrefs invalide');
  const exercisePrefs = (Array.isArray(rawPrefs) ? rawPrefs : []).map(parseExercisePref).filter((p) => exerciseIds.has(p.exerciseId));

  const workoutIds = new Set(workouts.map((w) => w.id));
  sets.forEach((s, i) => {
    if (!workoutIds.has(s.workoutId) || !exerciseIds.has(s.exerciseId)) {
      fail(`série n° ${i + 1} liée à une séance ou un exercice absent`);
    }
  });

  return {
    app: 'TrackLab',
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : new Date().toISOString(),
    exercises,
    workouts,
    sets,
    bodyMetrics,
    templates,
    routes,
    exercisePrefs,
    settings: sanitizeSettings(isRecord(raw.settings) ? (raw.settings as Partial<AppSettings>) : undefined),
  };
}
