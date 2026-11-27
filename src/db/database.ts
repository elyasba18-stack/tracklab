import Dexie, { type Table } from 'dexie';
import {
  EXERCISE_CATEGORIES,
  EXPORT_SCHEMA_VERSION,
  LEGACY_MUSCLE_MAP,
  MUSCLE_GROUPS,
  SUPPORTED_EXPORT_VERSIONS,
  TRACKING_MODES,
  type AppSettings,
  type Exercise,
  type ExportPayload,
  type MuscleGroup,
  type SetPatch,
  type SetValues,
  type SettingsEntry,
  type Workout,
  type WorkoutSet,
} from '../types/workout';
import { SEED_EXERCISES } from './seed';
import { computeMuscleFatigue, FATIGUE_WINDOW_HOURS, type MuscleFatigueMap } from '../utils/muscleFatigue';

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

  constructor(name = 'tracklab') {
    super(name);
    // Toute évolution du schéma = nouveau this.version(n), ne jamais modifier la v1.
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

export const db = new TrackLabDB();

export const DEFAULT_SETTINGS: Readonly<AppSettings> = Object.freeze({
  restSeconds: 90,
  vibration: true,
  sound: true,
});

const newId = (): string => crypto.randomUUID();
const byOrder = (a: WorkoutSet, b: WorkoutSet): number => a.order - b.order;

function sanitizeSettings(value: Partial<AppSettings> | undefined): AppSettings {
  const rest = value?.restSeconds;
  return {
    restSeconds:
      typeof rest === 'number' && Number.isFinite(rest)
        ? Math.min(600, Math.max(10, Math.round(rest)))
        : DEFAULT_SETTINGS.restSeconds,
    vibration: typeof value?.vibration === 'boolean' ? value.vibration : DEFAULT_SETTINGS.vibration,
    sound: typeof value?.sound === 'boolean' ? value.sound : DEFAULT_SETTINGS.sound,
  };
}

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

/** Fatigue musculaire à l'instant `now` (fenêtre glissante de 7 jours). */
export async function getMuscleFatigue(now: number = Date.now()): Promise<MuscleFatigueMap> {
  const [sets, exercises] = await Promise.all([
    getRecentCompletedSets(now - FATIGUE_WINDOW_HOURS * 3_600_000),
    db.exercises.toArray(),
  ]);
  return computeMuscleFatigue(sets, new Map(exercises.map((e) => [e.id, e])), now);
}

export async function getSettings(): Promise<AppSettings> {
  const entry = await db.settings.get('app');
  return sanitizeSettings(entry?.value);
}

// ───────────────────────── Écriture / suppression ─────────────────────────

/**
 * Synchronisation non destructive de la bibliothèque initiale :
 *  - ajoute les exercices de la bibliothèque absents de la base ;
 *  - met à jour les muscles des exercices de la bibliothèque déjà présents ;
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
      } else if (!current.isCustom && current.muscles.join() !== seed.muscles.join()) {
        await db.exercises.update(seed.id, { muscles: [...seed.muscles] });
        updated++;
      }
    }
    return { added, updated };
  });
}

export async function addExercise(
  input: Pick<Exercise, 'name' | 'category' | 'muscles' | 'tracking'>,
): Promise<Exercise> {
  const exercise: Exercise = {
    ...input,
    name: input.name.trim(),
    id: newId(),
    isCustom: true,
    createdAt: Date.now(),
  };
  await db.exercises.add(exercise);
  return exercise;
}

/** Démarre une séance, ou renvoie celle déjà en cours (une seule à la fois). */
export async function startWorkout(): Promise<Workout> {
  return db.transaction('rw', db.workouts, async () => {
    const existing = await getActiveWorkout();
    if (existing) return existing;
    const workout: Workout = { id: newId(), startedAt: Date.now(), endedAt: null };
    await db.workouts.add(workout);
    return workout;
  });
}

/**
 * Termine une séance : les séries non validées sont supprimées.
 * Une séance sans aucune série validée est abandonnée (supprimée).
 */
export async function finishWorkout(workoutId: string): Promise<'saved' | 'discarded'> {
  return db.transaction('rw', db.workouts, db.sets, async () => {
    const sets = await db.sets.where('workoutId').equals(workoutId).toArray();
    const pending = sets.filter((s) => !s.completed).map((s) => s.id);
    await db.sets.bulkDelete(pending);
    if (pending.length === sets.length) {
      await db.workouts.delete(workoutId);
      return 'discarded';
    }
    await db.workouts.update(workoutId, { endedAt: Date.now() });
    return 'saved';
  });
}

export async function addSet(
  workoutId: string,
  exerciseId: string,
  values: Partial<SetValues> = {},
): Promise<WorkoutSet> {
  return db.transaction('rw', db.sets, async () => {
    const existing = await db.sets.where('workoutId').equals(workoutId).toArray();
    const order = existing.reduce((max, s) => Math.max(max, s.order), -1) + 1;
    const set: WorkoutSet = {
      id: newId(),
      workoutId,
      exerciseId,
      order,
      weightKg: values.weightKg ?? 0,
      reps: values.reps ?? 0,
      durationSec: values.durationSec ?? 0,
      completed: false,
      completedAt: null,
    };
    await db.sets.add(set);
    return set;
  });
}

export async function updateSet(setId: string, patch: SetPatch): Promise<void> {
  const changes: Partial<WorkoutSet> = { ...patch };
  if (patch.completed !== undefined) changes.completedAt = patch.completed ? Date.now() : null;
  await db.sets.update(setId, changes);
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

export async function saveSettings(settings: AppSettings): Promise<void> {
  await db.settings.put({ key: 'app', value: sanitizeSettings(settings) });
}

// ───────────────────────────── Export / import JSON ─────────────────────────────

export async function exportAll(): Promise<ExportPayload> {
  const [exercises, workouts, sets, settings] = await Promise.all([
    db.exercises.toArray(),
    db.workouts.toArray(),
    db.sets.toArray(),
    getSettings(),
  ]);
  return {
    app: 'TrackLab',
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    exercises,
    workouts,
    sets,
    settings,
  };
}

/**
 * Remplace (par défaut) ou fusionne les données locales avec un export validé.
 * À n'appeler qu'après une confirmation explicite de l'utilisateur dans l'UI.
 */
export async function importAll(
  payload: ExportPayload,
  mode: 'replace' | 'merge' = 'replace',
): Promise<void> {
  await db.transaction('rw', db.exercises, db.workouts, db.sets, db.settings, async () => {
    if (mode === 'replace') {
      await Promise.all([db.exercises.clear(), db.workouts.clear(), db.sets.clear()]);
    }
    await db.exercises.bulkPut(payload.exercises);
    await db.workouts.bulkPut(payload.workouts);
    await db.sets.bulkPut(payload.sets);
    await db.settings.put({ key: 'app', value: sanitizeSettings(payload.settings) });
  });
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
function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

function parseExercise(v: unknown, i: number): Exercise {
  if (!isRecord(v)) fail(`exercice n° ${i + 1}`);
  const { id, name, category, muscles, tracking, isCustom, createdAt } = v;
  if (!isNonEmptyString(id) || !isNonEmptyString(name)) fail(`exercice n° ${i + 1} (id ou nom)`);
  if (!isOneOf(EXERCISE_CATEGORIES, category)) fail(`catégorie de « ${name} »`);
  if (!isOneOf(TRACKING_MODES, tracking)) fail(`mode de saisie de « ${name} »`);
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
    tracking,
    muscles: normalized,
    isCustom: isCustom === true,
    createdAt: isNumber(createdAt) ? createdAt : 0,
  };
}

function parseWorkout(v: unknown, i: number): Workout {
  if (!isRecord(v)) fail(`séance n° ${i + 1}`);
  const { id, startedAt, endedAt } = v;
  if (!isNonEmptyString(id) || !isNumber(startedAt)) fail(`séance n° ${i + 1}`);
  if (endedAt !== null && !isNumber(endedAt)) fail(`fin de la séance n° ${i + 1}`);
  return { id, startedAt, endedAt };
}

function parseSet(v: unknown, i: number): WorkoutSet {
  if (!isRecord(v)) fail(`série n° ${i + 1}`);
  const { id, workoutId, exerciseId, order, weightKg, reps, durationSec, completed, completedAt } = v;
  if (!isNonEmptyString(id) || !isNonEmptyString(workoutId) || !isNonEmptyString(exerciseId)) {
    fail(`série n° ${i + 1} (identifiants)`);
  }
  if (!isNumber(order) || !isNumber(weightKg) || !isNumber(reps)) fail(`série n° ${i + 1} (valeurs)`);
  if (typeof completed !== 'boolean') fail(`série n° ${i + 1} (statut)`);
  return {
    id,
    workoutId,
    exerciseId,
    order,
    weightKg,
    reps,
    durationSec: isNumber(durationSec) ? durationSec : 0,
    completed,
    completedAt: isNumber(completedAt) ? completedAt : null,
  };
}

/** Valide un JSON importé et le convertit en `ExportPayload`. Lève une erreur lisible sinon. */
export function parseExportPayload(raw: unknown): ExportPayload {
  if (!isRecord(raw)) fail("le fichier n'est pas un objet JSON");
  if (raw.app !== 'TrackLab') fail("ce fichier ne provient pas de TrackLab");
  if (typeof raw.schemaVersion !== 'number' || !SUPPORTED_EXPORT_VERSIONS.includes(raw.schemaVersion)) {
    fail(`version de format ${String(raw.schemaVersion)} non prise en charge`);
  }
  if (!Array.isArray(raw.exercises) || !Array.isArray(raw.workouts) || !Array.isArray(raw.sets)) {
    fail('listes exercises / workouts / sets manquantes');
  }

  const exercises = raw.exercises.map(parseExercise);
  const workouts = raw.workouts.map(parseWorkout);
  const sets = raw.sets.map(parseSet);

  const exerciseIds = new Set(exercises.map((e) => e.id));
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
    settings: sanitizeSettings(isRecord(raw.settings) ? (raw.settings as Partial<AppSettings>) : undefined),
  };
}
