import { beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Disclosure } from '../components/Disclosure';
import {
  addExercise,
  addSet,
  db,
  deleteTemplate,
  deleteWorkout,
  exportAll,
  finishWorkout,
  getActiveWorkout,
  getBodyMetrics,
  getCompletedSetsForExercise,
  getExerciseHistory,
  getExercises,
  getFinishedWorkouts,
  getLastPerformance,
  getMuscleFatigue,
  getSetsForWorkout,
  getDataStats,
  getSettings,
  markBackupDone,
  getTemplates,
  importAll,
  logPastWorkout,
  normalizeMuscleIds,
  normalizeTrackingMode,
  parseExportPayload,
  saveBodyMetric,
  saveSettings,
  saveTemplate,
  saveWorkoutAsTemplate,
  startWorkout,
  startWorkoutFromTemplate,
  syncSeedExercises,
  syncSeedTemplates,
  toDayKey,
  TrackLabDB,
  updateSet,
} from '../db/database';
import {
  computePersonalRecords,
  dayIndex,
  estimateOneRepMax,
  exerciseProgression,
  markRecordSets,
  mostFrequentDistance,
  recordLabel,
  rollingAverage,
  summarizeProgression,
  weightGap,
} from '../utils/progression';
import { SEED_EXERCISES, SEED_TEMPLATES } from '../db/seed';
import { getWorkoutDraft, getWorkoutExerciseMuscles, setWorkoutExerciseMuscles, updatePastWorkout } from '../db/database';
import { applySessionReview, createReviewWorkout, setWorkoutNote } from '../db/database';
import { estimateRpe, parseSensations } from '../copilot/sensations';
import { detectQuestion } from '../copilot/questions';
import { interpretLocalFull } from '../copilot/understand';
import { answerQuestion } from '../copilot/answers';
import { noteExcerpt } from '../utils/notes';
import { MUSCLE_ROLE_WEIGHTS, nextRole, normalizeRoles, rolesOf } from '../utils/muscleRoles';
import { detectWorkoutRequest } from '../copilot/workoutRequest';
import { planWorkout } from '../copilot/planner';
import { extractJson, fetchGeminiModels, pickFlashModels } from '../copilot/gemini-parser';
import { AUTO_MODEL, orderModels, resolveGeminiModels, saveModelCache } from '../geminiConfig';
import { TERTIARY_WEIGHT } from '../utils/muscleFatigue';
import { FAST_THINKING } from '../copilot/gemini-parser';
import { addExchange, clearConversation, CONVERSATION_IDLE_MS, exchangeCount, getConversation, MAX_MESSAGES } from '../copilot/conversation';
import { buildCompactContext } from '../copilot/context';
import { refineWorkoutRequest } from '../copilot/workoutRequest';
import { DEFAULT_SETTINGS, getExerciseReferences } from '../db/database';
import { decideAfterSet } from '../utils/restFlow';
import { discardStaleEmptyWorkout, recoverActiveWorkout } from '../db/database';
import { importCsvBodyMetrics, importCsvSessions, saveExercisePref, saveRoute } from '../db/database';
import { detectCsvKind, formatImportSummary, parseBodyweightCsv, parseCsv, parseCsvNumber, parseSetsCsv } from '../utils/csvImport';
import { lastLoadText, recordText } from '../views/AnatomyView';
import { copilotReadonlyAdapter } from '../copilot/readonly-adapter';
import { MUSCLE_GROUPS, type Exercise, type WorkoutSet } from '../types/workout';
import {
  computeMuscleFatigue,
  effectiveSetLoad,
  exercisesForMuscle,
  fatigueColor,
  fatigueStatus,
  MUSCLE_CAPACITY_KG,
  muscleWeights,
  recoveryResidual,
} from '../utils/muscleFatigue';
import { MUSCLE_SIDES } from '../components/MuscleMapSVG';
import {
  analyzeProgressiveOverload,
  analyzeStagnation,
  analyzeTemplateFatigue,
  buildSessionSuggestions,
  buildTemplateWarnings,
  COPILOT_ENGINE,
  isCompound,
  planSuggestion,
  summarizeFatigueWarnings,
  targetRepRange,
} from '../copilot/analyzer';
import { interpretLocally, matchExercise, parseWorkoutCommand } from '../copilot/nlParser';
import {
  buildGeminiRequest,
  extractGeminiText,
  GEMINI_RESPONSE_SCHEMA,
  interpretCommand,
  parseGeminiActions,
  testGeminiConnection,
} from '../copilot/gemini-parser';
import { looksLikeGeminiKey } from '../geminiConfig';
import {
  backupFileName,
  backupStatus,
  bodyweightCsvFileName,
  buildBodyweightCsv,
  buildSetsCsv,
  computeChecksum,
  CSV_BOM,
  escapeCsvCell,
  isChecksumValid,
  SETS_CSV_HEADER,
  setsCsvFileName,
  stableStringify,
  toCsv,
} from '../utils/export';
import {
  completedSetCount,
  effectiveLoadKg,
  formatChrono,
  formatDistance,
  formatDuration,
  formatKg,
  formatSetSummary,
  groupSetsByExercise,
  setVolume,
  tonnageByExercise,
  totalVolume,
} from '../utils/metrics';

function makeSet(overrides: Partial<WorkoutSet>): WorkoutSet {
  return {
    id: crypto.randomUUID(),
    workoutId: 'w1',
    exerciseId: 'e1',
    order: 0,
    weightKg: 0,
    addedWeightKg: 0,
    distanceMeters: null,
    bodyweightKg: null,
    rpe: null,
    reps: 0,
    durationSec: 0,
    completed: true,
    completedAt: 0,
    ...overrides,
  };
}

/** Séance terminée avec une série validée et une non validée. */
async function logWorkout(exerciseId: string, weightKg: number, reps: number) {
  const workout = await startWorkout();
  const done = await addSet(workout.id, exerciseId, { weightKg, reps });
  await updateSet(done.id, { completed: true });
  await addSet(workout.id, exerciseId, { weightKg, reps }); // restera non validée
  await finishWorkout(workout.id);
  return workout;
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

// ───────────────────────────── Calculs purs ─────────────────────────────

describe('metrics', () => {
  it('calcule le volume d’une série validée et ignore les séries non validées', () => {
    expect(setVolume({ weightKg: 62.5, reps: 8, completed: true })).toBe(500);
    expect(setVolume({ weightKg: 100, reps: 5, completed: false })).toBe(0);
    expect(setVolume({ weightKg: -10, reps: 5, completed: true })).toBe(0);
  });

  it('calcule le volume total sans erreur d’arrondi flottant', () => {
    const sets = [
      makeSet({ weightKg: 0.1, reps: 3 }),
      makeSet({ weightKg: 0.2, reps: 3 }),
      makeSet({ weightKg: 50, reps: 10, completed: false }),
    ];
    expect(totalVolume(sets)).toBe(0.9);
    expect(completedSetCount(sets)).toBe(2);
  });

  it('calcule le tonnage par exercice', () => {
    const tonnage = tonnageByExercise([
      makeSet({ exerciseId: 'squat', weightKg: 100, reps: 5 }),
      makeSet({ exerciseId: 'squat', weightKg: 100, reps: 5 }),
      makeSet({ exerciseId: 'bench', weightKg: 80, reps: 8 }),
      makeSet({ exerciseId: 'bench', weightKg: 80, reps: 8, completed: false }),
    ]);
    expect(tonnage.get('squat')).toBe(1000);
    expect(tonnage.get('bench')).toBe(640);
  });

  it('regroupe les séries par exercice dans l’ordre de la séance', () => {
    const groups = groupSetsByExercise([
      makeSet({ exerciseId: 'b', order: 2 }),
      makeSet({ exerciseId: 'a', order: 0 }),
      makeSet({ exerciseId: 'b', order: 1 }),
      makeSet({ exerciseId: 'a', order: 3 }),
    ]);
    expect(groups.map((g) => g.exerciseId)).toEqual(['a', 'b']);
    expect(groups[1]?.sets.map((s) => s.order)).toEqual([1, 2]);
  });

  it('formate durées, poids et résumés de série', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(75)).toBe('1:15');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatKg(62.5)).toBe('62,5');
    expect(formatSetSummary({ weightKg: 62.5, reps: 8, durationSec: 0 }, 'weighted')).toBe('62,5 kg × 8');
    expect(formatSetSummary({ weightKg: 0, reps: 12, durationSec: 0 }, 'bodyweight')).toBe('Poids du corps × 12');
    expect(formatSetSummary({ weightKg: 0, addedWeightKg: 10, reps: 6, durationSec: 0 }, 'bodyweight')).toBe('Poids du corps +10 kg × 6');
    expect(formatSetSummary({ weightKg: 0, reps: 0, durationSec: 90 }, 'timed')).toBe('1:30');
    expect(formatSetSummary({ weightKg: 0, reps: 0, durationSec: 12.34, distanceMeters: 100 }, 'timed')).toBe('100 m · 0:12.3');
  });
});

// ───────────────────────────── Persistance Dexie ─────────────────────────────

describe('persistance IndexedDB', () => {
  it('installe la bibliothèque initiale une seule fois', async () => {
    expect(await syncSeedExercises()).toEqual({ added: SEED_EXERCISES.length, updated: 0 });
    expect(await syncSeedExercises()).toEqual({ added: 0, updated: 0 });
    expect(await getExercises()).toHaveLength(SEED_EXERCISES.length);
  });

  it('synchronise la bibliothèque sans rien détruire', async () => {
    await syncSeedExercises();
    await db.exercises.update('seed-leg-press', { muscles: ['chest_mid'] }); // muscles périmés
    await db.exercises.delete('seed-crunch'); // exercice manquant
    const custom = await addExercise({ name: 'Curl Zottman', category: 'free-weight', muscles: ['forearms'], trackingMode: 'weighted' });
    const workout = await logWorkout('seed-leg-press', 100, 10);

    expect(await syncSeedExercises()).toEqual({ added: 1, updated: 1 });
    expect((await db.exercises.get('seed-leg-press'))?.muscles).toEqual(['quads', 'glutes', 'hamstrings']);
    expect(await db.exercises.get('seed-crunch')).toBeDefined();
    expect(await db.exercises.get(custom.id)).toEqual(custom);
    expect(await getSetsForWorkout(workout.id)).toHaveLength(1);
  });

  it('n’autorise qu’une séance active à la fois', async () => {
    const a = await startWorkout();
    const b = await startWorkout();
    expect(b.id).toBe(a.id);
    expect((await getActiveWorkout())?.id).toBe(a.id);
  });

  it('ajoute et ordonne les séries, puis met à jour la validation', async () => {
    const w = await startWorkout();
    const s1 = await addSet(w.id, 'seed-bench-press', { weightKg: 60, reps: 10 });
    const s2 = await addSet(w.id, 'seed-bench-press', { weightKg: 62.5, reps: 8 });
    expect([s1.order, s2.order]).toEqual([0, 1]);

    await updateSet(s2.id, { completed: true, reps: 9 });
    const sets = await getSetsForWorkout(w.id);
    expect(sets[1]).toMatchObject({ reps: 9, completed: true });
    expect(sets[1]?.completedAt).toEqual(expect.any(Number));

    await updateSet(s2.id, { completed: false });
    expect((await getSetsForWorkout(w.id))[1]?.completedAt).toBeNull();
  });

  it('terminer une séance supprime les séries non validées', async () => {
    const w = await logWorkout('seed-back-squat', 100, 5);
    expect(await getActiveWorkout()).toBeUndefined();
    const sets = await getSetsForWorkout(w.id);
    expect(sets).toHaveLength(1);
    expect(sets[0]?.completed).toBe(true);
    expect((await getFinishedWorkouts()).map((x) => x.id)).toEqual([w.id]);
  });

  it('abandonne une séance sans aucune série validée', async () => {
    const w = await startWorkout();
    await addSet(w.id, 'seed-deadlift', { weightKg: 140, reps: 3 });
    expect(await finishWorkout(w.id)).toBe('discarded');
    expect(await db.workouts.count()).toBe(0);
    expect(await db.sets.count()).toBe(0);
  });

  it('retrouve la performance précédente et l’historique par exercice', async () => {
    await logWorkout('seed-bench-press', 60, 10);
    await new Promise((r) => setTimeout(r, 5)); // startedAt distincts
    await logWorkout('seed-bench-press', 65, 8);

    const current = await startWorkout();
    const last = await getLastPerformance('seed-bench-press', current.id);
    expect(last.map((s) => s.weightKg)).toEqual([65]);

    const history = await getExerciseHistory('seed-bench-press');
    expect(history.map((h) => h.sets[0]?.weightKg)).toEqual([65, 60]);
  });

  it('supprime une séance et ses séries', async () => {
    const w = await logWorkout('seed-pull-up', 0, 12);
    await deleteWorkout(w.id);
    expect(await db.workouts.count()).toBe(0);
    expect(await db.sets.count()).toBe(0);
  });

  it('enregistre les réglages en bornant les valeurs', async () => {
    expect((await getSettings()).restSeconds).toBe(90);
    await saveSettings({ restSeconds: 5000, vibration: false, sound: true });
    expect(await getSettings()).toEqual({ restSeconds: 600, restCompoundSec: 150, vibration: false, sound: true, targetWeightKg: null, defaultBodyweightKg: 70, keepScreenOn: true, lastBackupAt: null, cycle: null, autoRest: true, heightCm: null, sex: null, ageYears: null, waistCm: null, neckCm: null, hipCm: null });
  });
});

// ───────────────────────────── Export / import JSON ─────────────────────────────

describe('export / import JSON', () => {
  it('restaure exactement les données après un aller-retour JSON', async () => {
    await syncSeedExercises();
    const custom = await addExercise({ name: '  Curl araignée ', category: 'free-weight', muscles: ['biceps'], trackingMode: 'weighted' });
    expect(custom.name).toBe('Curl araignée');
    await logWorkout(custom.id, 12.5, 12);
    await saveSettings({ restSeconds: 120, vibration: true, sound: false });

    const exported = await exportAll();
    const json = JSON.stringify(exported);

    await Promise.all(db.tables.map((t) => t.clear()));
    expect(await db.sets.count()).toBe(0);

    await importAll(parseExportPayload(JSON.parse(json)));
    const restored = await exportAll();
    const sortById = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));

    expect(sortById(restored.exercises)).toEqual(sortById(exported.exercises));
    expect(sortById(restored.workouts)).toEqual(sortById(exported.workouts));
    expect(sortById(restored.sets)).toEqual(sortById(exported.sets));
    expect(restored.settings).toEqual({ restSeconds: 120, restCompoundSec: 150, vibration: true, sound: false, targetWeightKg: null, defaultBodyweightKg: 70, keepScreenOn: true, lastBackupAt: null, cycle: null, autoRest: true, heightCm: null, sex: null, ageYears: null, waistCm: null, neckCm: null, hipCm: null });
  });

  it('le mode « replace » efface les données absentes du fichier', async () => {
    const payload = await exportAll(); // base vide
    await logWorkout('seed-dip', 0, 10);
    await importAll(payload, 'replace');
    expect(await db.workouts.count()).toBe(0);
  });

  it('rejette les fichiers invalides avec un message lisible', () => {
    expect(() => parseExportPayload(null)).toThrow(/Import invalide/);
    expect(() => parseExportPayload({ app: 'Autre' })).toThrow(/TrackLab/);
    expect(() => parseExportPayload({ app: 'TrackLab', schemaVersion: 99, exercises: [], workouts: [], sets: [] })).toThrow(
      /version/,
    );
    expect(() =>
      parseExportPayload({
        app: 'TrackLab',
        schemaVersion: 1,
        exercises: [{ id: 'x', name: 'X', category: 'yoga', muscles: [], tracking: 'reps' }],
        workouts: [],
        sets: [],
      }),
    ).toThrow(/catégorie/);
    expect(() =>
      parseExportPayload({
        app: 'TrackLab',
        schemaVersion: 1,
        exercises: [],
        workouts: [],
        sets: [{ id: 's', workoutId: 'w', exerciseId: 'e', order: 0, weightKg: 1, reps: 1, completed: true }],
      }),
    ).toThrow(/absent/);
  });
});

// ───────────────────────────── Garde-fous copilote (V5) ─────────────────────────────

describe('copilote en lecture seule', () => {
  const sources = import.meta.glob('../copilot/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<
    string,
    string
  >;

  it('n’importe que des fonctions de lecture get* depuis la base', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(0);
    for (const [file, code] of Object.entries(sources)) {
      expect(code, `${file} ne doit pas importer dexie`).not.toMatch(/from\s+['"]dexie/);
      const imports = [...code.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/g)];
      for (const match of imports) {
        const [, isType, names = '', source = ''] = match;
        if (!source.includes('db/')) continue;
        expect(isType, `${file} : import de type seulement depuis la base`).toBeUndefined();
        const imported = names
          .split(',')
          .map((n) => n.trim().split(/\s+as\s+/)[0]?.trim() ?? '')
          .filter(Boolean);
        for (const name of imported) {
          expect(name, `${file} importe « ${name} » depuis ${source}`).toMatch(/^get[A-Z]/);
        }
      }
      // Aucun import par défaut / espace de noms de la base (contournerait la liste blanche).
      expect(code).not.toMatch(/import\s+\*\s+as\s+\w+\s+from\s+['"][^'"]*db\//);
      expect(code).not.toMatch(/import\s+\w+\s*(,|from)\s*['"][^'"]*db\//);
    }
  });

  it('expose des données gelées', async () => {
    await syncSeedExercises();
    const exercises = await copilotReadonlyAdapter.listExercises();
    expect(exercises.length).toBe(SEED_EXERCISES.length);
    expect(Object.isFrozen(exercises)).toBe(true);
    expect(Object.isFrozen(exercises[0])).toBe(true);
    expect(Object.isFrozen(copilotReadonlyAdapter)).toBe(true);
  });

  it('expose la fatigue musculaire en lecture seule (gelée)', async () => {
    await syncSeedExercises();
    const fatigue = await copilotReadonlyAdapter.getMuscleFatigue();
    expect(Object.keys(fatigue)).toHaveLength(MUSCLE_GROUPS.length);
    expect(Object.isFrozen(fatigue)).toBe(true);
    expect(Object.isFrozen(fatigue.quads)).toBe(true);
  });
});

// ───────────────────────────── V2 : migration & référentiel musculaire ─────────────────────────────

describe('migration Dexie v1 → dernière version', () => {
  it('conserve toutes les données V1 et convertit les identifiants musculaires', async () => {
    const name = `tracklab-migration-${crypto.randomUUID()}`;
    const legacy = new Dexie(name);
    legacy.version(1).stores({
      exercises: 'id, name, category',
      workouts: 'id, startedAt',
      sets: 'id, workoutId, exerciseId',
      settings: 'key',
    });
    const v1Workout = { id: 'w1', startedAt: 1000, endedAt: 2000 };
    const v1Set = {
      id: 's1',
      workoutId: 'w1',
      exerciseId: 'seed-pull-up',
      order: 0,
      weightKg: 0,
      reps: 10,
      durationSec: 0,
      completed: true,
      completedAt: 1500,
    };
    await legacy.table('exercises').bulkAdd([
      { id: 'seed-pull-up', name: 'Tractions', category: 'bodyweight', muscles: ['back', 'biceps'], tracking: 'reps', isCustom: false, createdAt: 0 },
      { id: 'custom-1', name: 'Gainage lesté', category: 'bodyweight', muscles: ['core', 'full-body', 'core'], tracking: 'duration', isCustom: true, createdAt: 1 },
    ]);
    await legacy.table('workouts').add(v1Workout);
    await legacy.table('sets').add(v1Set);
    await legacy.table('settings').put({ key: 'app', value: { restSeconds: 120, vibration: false, sound: true } });
    legacy.close();

    const upgraded = new TrackLabDB(name);
    await upgraded.open();
    try {
      expect(upgraded.verno).toBe(9);
      expect((await upgraded.exercises.get('seed-pull-up'))?.muscles).toEqual(['traps_mid_rhomboids', 'lats', 'biceps']);
      expect(await upgraded.exercises.get('custom-1')).toMatchObject({ name: 'Gainage lesté', isCustom: true, muscles: ['abs_rectus'] });
      expect(await upgraded.workouts.get('w1')).toEqual({ ...v1Workout, templateId: null, title: null, sessionRpe: null });
      expect(await upgraded.sets.get('s1')).toEqual({ ...v1Set, addedWeightKg: 0, distanceMeters: null, bodyweightKg: null, rpe: null });
      expect((await upgraded.settings.get('app'))?.value).toEqual({ restSeconds: 120, vibration: false, sound: true });
      // Nouveaux index v2 opérationnels
      expect(await upgraded.sets.where('completedAt').aboveOrEqual(0).count()).toBe(1);
      expect(await upgraded.exercises.where('muscles').equals('lats').count()).toBe(1);
    } finally {
      upgraded.close();
      await Dexie.delete(name);
    }
  });

  it('normalise les identifiants V1 / V2 sans doublon, muscle principal en tête', () => {
    expect(normalizeMuscleIds(['back', 'lats', 'core', 'abs'])).toEqual(['traps_mid_rhomboids', 'lats', 'abs_rectus']);
    expect(normalizeMuscleIds(['full-body'])).toEqual([]);
    expect(normalizeMuscleIds(['wings'])).toEqual([]);
    expect(() => normalizeMuscleIds(['wings'], true)).toThrow(/inconnu/);
  });

  it('importe un export V1 en convertissant les muscles', () => {
    const payload = parseExportPayload({
      app: 'TrackLab',
      schemaVersion: 1,
      exercises: [{ id: 'x', name: 'Rowing', category: 'free-weight', muscles: ['back', 'biceps'], tracking: 'weight-reps' }],
      workouts: [],
      sets: [],
    });
    expect(payload.schemaVersion).toBe(18);
    expect(payload.exercises[0]?.muscles).toEqual(['traps_mid_rhomboids', 'lats', 'biceps']);
    expect(() =>
      parseExportPayload({
        app: 'TrackLab',
        schemaVersion: 2,
        exercises: [{ id: 'x', name: 'X', category: 'machine', muscles: ['wings'], tracking: 'reps' }],
        workouts: [],
        sets: [],
      }),
    ).toThrow(/muscles/);
  });

  it('la bibliothèque et la carte couvrent les 12 groupes musculaires', () => {
    for (const muscle of MUSCLE_GROUPS) {
      expect(SEED_EXERCISES.some((e) => e.muscles[0] === muscle), `aucun exercice principal pour ${muscle}`).toBe(true);
      expect(MUSCLE_SIDES[muscle].length, `${muscle} absent de la carte`).toBeGreaterThan(0);
    }
    for (const e of SEED_EXERCISES) {
      expect(e.muscles.length).toBeGreaterThan(0);
      expect(e.muscles.every((m) => (MUSCLE_GROUPS as readonly string[]).includes(m))).toBe(true);
    }
  });
});

// ───────────────────────────── V2 : moteur de fatigue ─────────────────────────────

describe('fatigue musculaire', () => {
  const HOUR = 3_600_000;
  const NOW = Date.UTC(2026, 10, 26, 12);
  const exercises = new Map<string, Pick<Exercise, 'muscles' | 'trackingMode'>>([
    ['press', { muscles: ['quads', 'glutes', 'hamstrings'], trackingMode: 'weighted' }],
    ['dips', { muscles: ['chest_lower', 'triceps_lateral'], trackingMode: 'bodyweight' }],
    ['plank', { muscles: ['abs_rectus'], trackingMode: 'timed' }],
  ]);
  const done = (exerciseId: string, weightKg: number, reps: number, hoursAgo: number, extra: Partial<WorkoutSet> = {}) =>
    makeSet({ exerciseId, weightKg, reps, completed: true, completedAt: NOW - hoursAgo * HOUR, ...extra });

  it('récupération progressive sur 72 h (courbe en S)', () => {
    expect(recoveryResidual(0)).toBe(1);
    expect(recoveryResidual(-5)).toBe(1);
    expect(recoveryResidual(36)).toBeCloseTo(0.5, 10);
    expect(recoveryResidual(72)).toBe(0);
    expect(recoveryResidual(200)).toBe(0);
    expect(recoveryResidual(12)).toBeGreaterThan(recoveryResidual(24));
    expect(recoveryResidual(24)).toBeGreaterThan(recoveryResidual(48));
  });

  it('pondère muscle principal (1) et secondaires (0,5)', () => {
    const weights = muscleWeights({ muscles: ['quads', 'glutes', 'hamstrings'] });
    expect([...weights]).toEqual([
      ['quads', 1],
      ['glutes', 0.5],
      ['hamstrings', 0.5],
    ]);
  });

  it('calcule la sollicitation selon la modalité (PDC + lest, chrono hors tonnage)', () => {
    expect(effectiveSetLoad({ weightKg: 100, reps: 10, durationSec: 0, completed: true }, 'weighted')).toBe(1000);
    // Poids du corps : poids de corps (70 kg par défaut) + lest
    expect(effectiveSetLoad({ weightKg: 0, addedWeightKg: 10, reps: 10, durationSec: 0, completed: true }, 'bodyweight')).toBe(800);
    expect(effectiveSetLoad({ weightKg: 0, reps: 10, durationSec: 0, completed: true }, 'bodyweight', 80)).toBe(800);
    // Le poids relevé à la validation prime sur le poids courant
    expect(
      effectiveSetLoad({ weightKg: 0, addedWeightKg: 5, bodyweightKg: 90, reps: 10, durationSec: 0, completed: true }, 'bodyweight', 80),
    ).toBe(950);
    expect(effectiveSetLoad({ weightKg: 0, reps: 0, durationSec: 60, completed: true }, 'timed')).toBe(180);
    expect(effectiveSetLoad({ weightKg: 100, reps: 10, durationSec: 0, completed: false }, 'weighted')).toBe(0);
  });

  it('répartit la charge d’un exercice sur ses muscles', () => {
    const fatigue = computeMuscleFatigue([done('press', 180, 10, 0)], exercises, NOW);
    expect(fatigue.quads.percent).toBe(Math.round((1800 / MUSCLE_CAPACITY_KG.quads) * 100)); // 20
    expect(fatigue.glutes.percent).toBe(Math.round((900 / MUSCLE_CAPACITY_KG.glutes) * 100)); // 11
    expect(fatigue.hamstrings.percent).toBe(Math.round((900 / MUSCLE_CAPACITY_KG.hamstrings) * 100)); // 18
    expect(fatigue.chest_mid.percent).toBe(0);
    expect(fatigue.quads.status).toBe('fresh');
    expect(fatigue.quads.lastExerciseId).toBe('press');
  });

  it('applique la pondération temporelle sur 72 h', () => {
    expect(computeMuscleFatigue([done('press', 180, 10, 36)], exercises, NOW).quads.percent).toBe(10); // 20 % × 0,5

    const recovered = computeMuscleFatigue([done('press', 180, 10, 80)], exercises, NOW).quads;
    expect(recovered.percent).toBe(0);
    expect(recovered.status).toBe('fresh');
    expect(recovered.lastWorkedAt).toBe(NOW - 80 * HOUR); // toujours dans la fenêtre de 7 jours

    const outside = computeMuscleFatigue([done('press', 180, 10, 8 * 24)], exercises, NOW).quads;
    expect(outside.lastWorkedAt).toBeNull();
  });

  it('cumule les séries récentes, plafonne à 100 % et ignore le reste', () => {
    const sets = [
      ...Array.from({ length: 10 }, (_, i) => done('press', 200, 10, i * 0.1)),
      done('press', 500, 10, 0, { completed: false }),
      done('unknown', 500, 10, 0),
      done('dips', 0, 15, 2, { completedAt: null }),
    ];
    const fatigue = computeMuscleFatigue(sets, exercises, NOW);
    expect(fatigue.quads.percent).toBe(100);
    expect(fatigue.quads.status).toBe('high');
    expect(fatigue.chest_mid.percent).toBe(0);
    expect(fatigue.chest_mid.lastWorkedAt).toBeNull();
  });

  it('conserve la dernière séance ayant sollicité chaque muscle', () => {
    const sets = [done('dips', 0, 12, 50, { workoutId: 'older' }), done('dips', 0, 12, 3, { workoutId: 'recent' })];
    const fatigue = computeMuscleFatigue(sets, exercises, NOW);
    expect(fatigue.triceps_lateral.lastWorkoutId).toBe('recent');
    expect(fatigue.triceps_lateral.lastWorkedAt).toBe(NOW - 3 * HOUR);
  });

  it('classe en 4 états selon les seuils 20 / 55 / 80 %', () => {
    expect([0, 20, 21, 55, 56, 80, 81, 100].map(fatigueStatus)).toEqual([
      'fresh',
      'fresh',
      'recovering',
      'recovering',
      'worked',
      'worked',
      'high',
      'high',
    ]);
  });

  it('colore du gris neutre au rouge en passant par l’acier et l’ambre', () => {
    expect(fatigueColor(0)).toBe('#2c2c2e');
    expect(fatigueColor(20)).toBe('#2c2c2e');
    expect(fatigueColor(55)).toBe('#8e9bae');
    expect(fatigueColor(80)).toBe('#ff9500');
    expect(fatigueColor(100)).toBe('#ff3b30');
    expect(fatigueColor(150)).toBe('#ff3b30');
    expect(fatigueColor(-10)).toBe('#2c2c2e');
    // Chaque état garde sa teinte (pas de mélange bleu + ambre = kaki)
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
    const [r40, , b40] = rgb(fatigueColor(40));
    const [r67, g67, b67] = rgb(fatigueColor(67));
    expect(b40).toBeGreaterThan(r40); // acier (bleu-gris)
    expect(r67).toBeGreaterThan(g67);
    expect(g67).toBeGreaterThan(b67); // ambré
  });

  it('associe les exercices à un muscle, principaux d’abord', () => {
    const lats = exercisesForMuscle(SEED_EXERCISES, 'lats');
    expect(lats.length).toBeGreaterThan(2);
    expect(lats[0]?.muscles[0]).toBe('lats');
    expect(lats.map((e) => e.id)).toContain('seed-barbell-row'); // secondaire
    const firstSecondary = lats.findIndex((e) => e.muscles[0] !== 'lats');
    expect(lats.slice(firstSecondary).every((e) => e.muscles[0] !== 'lats')).toBe(true);
  });

  it('calcule la fatigue depuis la base, séance en cours comprise', async () => {
    await syncSeedExercises();
    const workout = await startWorkout();
    const set = await addSet(workout.id, 'seed-leg-press', { weightKg: 180, reps: 10 });
    expect((await getMuscleFatigue()).quads.percent).toBe(0); // non validée
    await updateSet(set.id, { completed: true });
    const fatigue = await getMuscleFatigue();
    expect(fatigue.quads.percent).toBe(20);
    expect(fatigue.quads.lastWorkoutId).toBe(workout.id);
  });
});

// ───────────────────────────── V3 : progression & biométrie ─────────────────────────────

describe('1RM estimé (Epley)', () => {
  it('applique w × (1 + r / 30) avec garde-fous', () => {
    expect(estimateOneRepMax(100, 10)).toBe(133.33);
    expect(estimateOneRepMax(60, 5)).toBe(70);
    expect(estimateOneRepMax(140, 1)).toBe(140); // 1 rép. = charge réelle
    expect(estimateOneRepMax(0, 15)).toBe(0); // poids du corps pur
    expect(estimateOneRepMax(80, 0)).toBe(0);
    expect(estimateOneRepMax(-10, 5)).toBe(0);
    expect(estimateOneRepMax(Number.NaN, 5)).toBe(0);
  });
});

describe('records personnels', () => {
  const at = (minutes: number, weightKg: number, reps: number, extra: Partial<WorkoutSet> = {}) =>
    makeSet({ weightKg, reps, completedAt: minutes * 60_000, order: minutes, ...extra });

  it('calcule meilleur 1RM, charge max et meilleur volume sur une série', () => {
    const sets = [at(1, 100, 5, { id: 'a' }), at(2, 90, 10, { id: 'b' }), at(3, 110, 1, { id: 'c' })];
    expect(computePersonalRecords(sets, 'weighted')).toEqual([
      { kind: 'oneRepMax', value: 120, distanceMeters: null, setId: 'b', workoutId: 'w1', achievedAt: 120_000 },
      { kind: 'maxWeight', value: 110, distanceMeters: null, setId: 'c', workoutId: 'w1', achievedAt: 180_000 },
      { kind: 'setVolume', value: 900, distanceMeters: null, setId: 'b', workoutId: 'w1', achievedAt: 120_000 },
    ]);
    // PDC pur (70 kg par défaut) : 1RM et volume sur la charge effective, pas de lest
    expect(computePersonalRecords([at(1, 0, 12)], 'bodyweight').map((r) => [r.kind, r.value])).toEqual([
      ['oneRepMax', 98],
      ['maxReps', 12],
      ['setVolume', 840],
    ]);
    expect(computePersonalRecords([], 'weighted')).toEqual([]);
  });

  it('marque PR une série qui bat un record établi (jamais la première, jamais une égalité)', () => {
    const sets = [
      at(1, 100, 5, { id: 'first' }), // rien à battre
      at(2, 100, 5, { id: 'equal' }), // égalité
      at(3, 102.5, 5, { id: 'heavier' }), // 1RM + charge + volume
      at(4, 80, 8, { id: 'volume' }), // volume 640 > 512,5 seulement
      at(5, 150, 5, { id: 'pending', completed: false }), // non validée
    ];
    const marks = markRecordSets(sets, 'weighted');
    expect(marks.has('first')).toBe(false);
    expect(marks.has('equal')).toBe(false);
    expect(marks.get('heavier')).toEqual(['oneRepMax', 'maxWeight', 'setVolume']);
    expect(marks.get('volume')).toEqual(['setVolume']);
    expect(marks.has('pending')).toBe(false);
  });

  it('suit l’ordre chronologique de validation, pas l’ordre du tableau', () => {
    const marks = markRecordSets([at(5, 120, 3, { id: 'late' }), at(1, 100, 3, { id: 'early' })], 'weighted');
    expect(marks.has('late')).toBe(true);
    expect(marks.has('early')).toBe(false);
  });

  it('détecte un PR en séance active depuis la base', async () => {
    await syncSeedExercises();
    await logWorkout('seed-bench-press', 80, 8);
    const workout = await startWorkout();
    const s1 = await addSet(workout.id, 'seed-bench-press', { weightKg: 80, reps: 8 });
    const s2 = await addSet(workout.id, 'seed-bench-press', { weightKg: 85, reps: 8 });
    await updateSet(s1.id, { completed: true });
    await new Promise((r) => setTimeout(r, 2)); // validations à des instants distincts
    await updateSet(s2.id, { completed: true });
    const marks = markRecordSets(await getCompletedSetsForExercise('seed-bench-press'), 'weighted');
    expect(marks.has(s1.id)).toBe(false); // égale le record, ne le bat pas
    expect(marks.get(s2.id)).toEqual(['oneRepMax', 'maxWeight', 'setVolume']);
  });
});

describe('séries temporelles', () => {
  it('agrège 1RM estimé et tonnage par séance, dans l’ordre chronologique', () => {
    const points = exerciseProgression([
      { workout: { id: 'w2', startedAt: 2000 }, sets: [makeSet({ weightKg: 100, reps: 5 }), makeSet({ weightKg: 90, reps: 8 })] },
      { workout: { id: 'w1', startedAt: 1000 }, sets: [makeSet({ weightKg: 80, reps: 10 })] },
      { workout: { id: 'w0', startedAt: 500 }, sets: [makeSet({ weightKg: 80, reps: 10, completed: false })] },
    ]);
    expect(points.map((p) => p.workoutId)).toEqual(['w1', 'w2']);
    expect(points[0]).toMatchObject({ oneRepMax: 106.67, maxWeight: 80, tonnage: 800 });
    expect(points[1]).toMatchObject({ oneRepMax: 116.67, maxWeight: 100, tonnage: 1220 });
    expect(summarizeProgression(points)).toMatchObject({ bestOneRepMax: 116.67, maxWeight: 100, totalTonnage: 2020, sessions: 2 });
  });

  it('lisse le poids de corps sur 7 jours calendaires', () => {
    const points = rollingAverage([
      { date: '2026-11-10', weightKg: 80 },
      { date: '2026-11-01', weightKg: 82 },
      { date: '2026-11-07', weightKg: 81 },
      { date: '2026-11-08', weightKg: 79 },
    ]);
    expect(points.map((p) => p.date)).toEqual(['2026-11-01', '2026-11-07', '2026-11-08', '2026-11-10']);
    // 01 → 07 : 6 jours d'écart (dans la fenêtre) ; 01 → 08 : 7 jours (hors fenêtre)
    expect(points.map((p) => p.average)).toEqual([82, 81.5, 80, 80]);
    expect(dayIndex('2026-11-08') - dayIndex('2026-11-01')).toBe(7);
    expect(dayIndex('2026-03-30') - dayIndex('2026-03-29')).toBe(1); // changement d'heure sans effet
  });

  it('calcule l’écart à l’objectif', () => {
    expect(weightGap(82.4, 80)).toBe(2.4);
    expect(weightGap(78, 80)).toBe(-2);
    expect(weightGap(80, 80)).toBe(0);
    expect(weightGap(null, 80)).toBeNull();
    expect(weightGap(80, null)).toBeNull();
  });
});

describe('biométrie en base', () => {
  it('migre une base v2 vers la dernière version sans perte', async () => {
    const name = `tracklab-v2-${crypto.randomUUID()}`;
    const v2 = new Dexie(name);
    v2.version(1).stores({ exercises: 'id, name, category', workouts: 'id, startedAt', sets: 'id, workoutId, exerciseId', settings: 'key' });
    v2.version(2).stores({
      exercises: 'id, name, category, *muscles',
      workouts: 'id, startedAt',
      sets: 'id, workoutId, exerciseId, completedAt',
      settings: 'key',
    });
    const exercise = { id: 'seed-dip', name: 'Dips', category: 'bodyweight', muscles: ['chest', 'triceps'], tracking: 'reps', isCustom: false, createdAt: 0 };
    const workout = { id: 'w1', startedAt: 1000, endedAt: 2000 };
    const set = { id: 's1', workoutId: 'w1', exerciseId: 'seed-dip', order: 0, weightKg: 0, reps: 12, durationSec: 0, completed: true, completedAt: 1500 };
    await v2.table('exercises').add(exercise);
    await v2.table('workouts').add(workout);
    await v2.table('sets').add(set);
    await v2.table('settings').put({ key: 'app', value: { restSeconds: 60, vibration: true, sound: false } });
    v2.close();

    const upgraded = new TrackLabDB(name);
    await upgraded.open();
    try {
      expect(upgraded.verno).toBe(9);
      const { tracking: _legacy, ...rest } = exercise;
      expect(await upgraded.exercises.get('seed-dip')).toEqual({ ...rest, muscles: ['chest_mid', 'triceps_lateral'], muscleRoles: { chest_mid: 'primary', triceps_lateral: 'secondary' }, trackingMode: 'bodyweight', tracksDistance: false, environment: 'home' });
      expect(await upgraded.workouts.get('w1')).toEqual({ ...workout, templateId: null, title: null, sessionRpe: null });
      expect(await upgraded.sets.get('s1')).toEqual({ ...set, addedWeightKg: 0, distanceMeters: null, bodyweightKg: null, rpe: null });
      expect(await upgraded.bodyMetrics.count()).toBe(0);
      expect((await upgraded.settings.get('app'))?.value).toEqual({ restSeconds: 60, vibration: true, sound: false });
    } finally {
      upgraded.close();
      await Dexie.delete(name);
    }
  });

  it('enregistre une mesure par jour (mise à jour du jour existant)', async () => {
    const first = await saveBodyMetric('2026-11-20', 80.04);
    const again = await saveBodyMetric('2026-11-20', 79.6, ' après footing ');
    await saveBodyMetric('2026-11-18', 81);
    expect(first.weightKg).toBe(80); // arrondi au dixième
    expect(again.id).toBe(first.id);
    expect(await getBodyMetrics()).toEqual([
      expect.objectContaining({ date: '2026-11-18', weightKg: 81 }),
      { id: first.id, date: '2026-11-20', weightKg: 79.6, note: 'après footing' },
    ]);
    await expect(saveBodyMetric('20/11/2026', 80)).rejects.toThrow(/Date invalide/);
    expect(toDayKey(new Date(2026, 0, 5, 23, 30).getTime())).toBe('2026-01-05');
  });

  it('stocke l’objectif de poids dans les réglages', async () => {
    await saveSettings({ restSeconds: 90, vibration: true, sound: true, targetWeightKg: 74.26 });
    expect((await getSettings()).targetWeightKg).toBe(74.3);
    await saveSettings({ ...(await getSettings()), targetWeightKg: null });
    expect((await getSettings()).targetWeightKg).toBeNull();
  });

  it('inclut mesures et objectif dans l’export / import JSON', async () => {
    await saveBodyMetric('2026-11-01', 82);
    await saveBodyMetric('2026-11-02', 81.5);
    await saveSettings({ restSeconds: 90, vibration: true, sound: true, targetWeightKg: 78 });
    const json = JSON.stringify(await exportAll());
    await Promise.all(db.tables.map((t) => t.clear()));

    await importAll(parseExportPayload(JSON.parse(json)));
    expect((await getBodyMetrics()).map((m) => [m.date, m.weightKg])).toEqual([
      ['2026-11-01', 82],
      ['2026-11-02', 81.5],
    ]);
    expect((await getSettings()).targetWeightKg).toBe(78);
  });

  it('importe un export V1 / V2 sans mesures et rejette les mesures invalides', () => {
    const base = { app: 'TrackLab', exercises: [], workouts: [], sets: [] };
    expect(parseExportPayload({ ...base, schemaVersion: 2 }).bodyMetrics).toEqual([]);
    expect(parseExportPayload({ ...base, schemaVersion: 1, settings: { restSeconds: 60 } }).settings.targetWeightKg).toBeNull();
    expect(() => parseExportPayload({ ...base, schemaVersion: 3, bodyMetrics: [{ id: 'x', date: '2026-13', weightKg: 80 }] })).toThrow(
      /mesure/,
    );
    expect(() =>
      parseExportPayload({
        ...base,
        schemaVersion: 3,
        bodyMetrics: [
          { id: 'a', date: '2026-11-01', weightKg: 80 },
          { id: 'b', date: '2026-11-01', weightKg: 81 },
        ],
      }),
    ).toThrow(/même jour/);
  });

  it('relève le poids de corps à la validation d\u2019une série au poids du corps', async () => {
    await syncSeedExercises();
    const workout = await startWorkout();
    const first = await addSet(workout.id, 'seed-dip', { reps: 20 });
    await updateSet(first.id, { completed: true });
    const before = (await getMuscleFatigue()).chest_lower.percent;
    expect((await getSetsForWorkout(workout.id))[0]?.bodyweightKg).toBe(70); // réglage par défaut

    await saveBodyMetric(toDayKey(Date.now()), 100);
    expect((await getMuscleFatigue()).chest_lower.percent).toBe(before); // série déjà validée : poids figé

    const second = await addSet(workout.id, 'seed-dip', { reps: 20 });
    await updateSet(second.id, { completed: true });
    expect((await getSetsForWorkout(workout.id))[1]?.bodyweightKg).toBe(100);
    expect((await getMuscleFatigue()).chest_lower.percent).toBeGreaterThan(before);

    await updateSet(second.id, { completed: false });
    expect((await getSetsForWorkout(workout.id))[1]?.bodyweightKg).toBeNull();
  });

  it('expose progression, records et biométrie au copilote, gelés', async () => {
    await syncSeedExercises();
    await logWorkout('seed-bench-press', 80, 8);
    await saveBodyMetric('2026-11-01', 82);
    const progression = await copilotReadonlyAdapter.getExerciseProgression('seed-bench-press');
    const records = await copilotReadonlyAdapter.getPersonalRecords('seed-bench-press');
    const metrics = await copilotReadonlyAdapter.getBodyMetrics();
    const trend = await copilotReadonlyAdapter.getBodyweightTrend();
    expect(progression).toHaveLength(1);
    expect(records.map((r) => r.kind)).toEqual(['oneRepMax', 'maxWeight', 'setVolume']);
    expect(metrics[0]?.weightKg).toBe(82);
    expect(trend[0]?.average).toBe(82);
    for (const list of [progression, records, metrics, trend]) {
      expect(Object.isFrozen(list)).toBe(true);
      expect(Object.isFrozen(list[0])).toBe(true);
    }
  });
});

// ───────────────────────────── V4 : modalités hybrides ─────────────────────────────

describe('calculs hybrides', () => {
  it('calcule la charge effective selon la modalité', () => {
    expect(effectiveLoadKg({ weightKg: 80 }, 'weighted')).toBe(80);
    expect(effectiveLoadKg({ weightKg: 0, addedWeightKg: 10 }, 'bodyweight', 75)).toBe(85);
    expect(effectiveLoadKg({ weightKg: 0, addedWeightKg: 10, bodyweightKg: 82 }, 'bodyweight', 75)).toBe(92);
    expect(effectiveLoadKg({ weightKg: 0 }, 'bodyweight')).toBe(70); // repli par défaut
    expect(effectiveLoadKg({ weightKg: 50 }, 'timed')).toBe(0);
  });

  it('compte le poids du corps dans le tonnage, jamais un effort chronométré', () => {
    const modes: Record<string, 'weighted' | 'bodyweight' | 'timed'> = { bench: 'weighted', pullup: 'bodyweight', rope: 'timed' };
    const ctx = { modeOf: (id: string) => modes[id] ?? 'weighted', bodyweightKg: 80 };
    const sets = [
      makeSet({ exerciseId: 'bench', weightKg: 60, reps: 10 }),
      makeSet({ exerciseId: 'pullup', addedWeightKg: 10, reps: 8 }),
      makeSet({ exerciseId: 'rope', durationSec: 120, weightKg: 0 }),
    ];
    expect(setVolume(sets[1]!, 'bodyweight', 80)).toBe(720);
    expect(setVolume(sets[2]!, 'timed', 80)).toBe(0);
    expect(totalVolume(sets, ctx)).toBe(1320);
    expect(tonnageByExercise(sets, ctx).get('rope')).toBe(0);
    expect(totalVolume(sets)).toBe(600); // sans contexte : charge externe uniquement
  });

  it('formate chronos et distances', () => {
    expect(formatChrono(12.34)).toBe('0:12.3');
    expect(formatChrono(75)).toBe('1:15.0');
    expect(formatChrono(59.96)).toBe('1:00.0');
    expect(formatDistance(100)).toBe('100 m');
    expect(formatDistance(2000)).toBe('2 km');
  });

  it('convertit les anciennes modalités V1 – V3', () => {
    expect(normalizeTrackingMode('weight-reps')).toBe('weighted');
    expect(normalizeTrackingMode('reps')).toBe('bodyweight');
    expect(normalizeTrackingMode('duration')).toBe('timed');
    expect(normalizeTrackingMode('timed')).toBe('timed');
    expect(normalizeTrackingMode('yoga')).toBeNull();
  });
});

describe('records hybrides', () => {
  const at = (minutes: number, extra: Partial<WorkoutSet>) =>
    makeSet({ completedAt: minutes * 60_000, order: minutes, ...extra });

  it('suit tractions lestées : 1RM et volume sur la charge effective, lest et reps à part', () => {
    const sets = [
      at(1, { id: 'base', reps: 8, bodyweightKg: 80 }), // 80 kg × 8
      at(2, { id: 'lest', reps: 8, addedWeightKg: 5, bodyweightKg: 80 }), // 85 kg × 8
      at(3, { id: 'reps', reps: 10, bodyweightKg: 80 }), // 80 kg × 10
    ];
    const marks = markRecordSets(sets, 'bodyweight');
    expect(marks.has('base')).toBe(false);
    // Premier lest : pas encore de record de lest à battre, mais 1RM et volume progressent
    expect(marks.get('lest')).toEqual(['oneRepMax', 'setVolume']);
    expect(marks.get('reps')).toEqual(['maxReps', 'setVolume']); // 1RM 106,67 < 107,67
    const heavier = at(4, { id: 'lest10', reps: 8, addedWeightKg: 10, bodyweightKg: 80 });
    // 90 kg × 8 : 1RM 114 et lest record, mais volume 720 < 800 (série à 10 reps)
    expect(markRecordSets([...sets, heavier], 'bodyweight').get('lest10')).toEqual(['oneRepMax', 'maxWeight']);
    expect(recordLabel('maxWeight', 'bodyweight')).toBe('Lest max');
    expect(recordLabel('maxWeight', 'weighted')).toBe('Charge max');
  });

  it('suit la durée max sans distance et le meilleur chrono à distance égale', () => {
    const sets = [
      at(1, { id: 'hold45', durationSec: 45 }),
      at(2, { id: 'hold60', durationSec: 60 }),
      at(3, { id: 's1', durationSec: 15.2, distanceMeters: 100 }),
      at(4, { id: 's2', durationSec: 14.8, distanceMeters: 100 }), // plus rapide : PR
      at(5, { id: 's3', durationSec: 30, distanceMeters: 200 }), // première fois sur 200 m
      at(6, { id: 's4', durationSec: 14.9, distanceMeters: 100 }), // moins bien
    ];
    const marks = markRecordSets(sets, 'timed');
    expect([...marks]).toEqual([
      ['hold60', ['maxDuration']],
      ['s2', ['bestTime']],
    ]);
    expect(computePersonalRecords(sets, 'timed').map((r) => [r.kind, r.distanceMeters, r.value])).toEqual([
      ['maxDuration', null, 60],
      ['bestTime', 100, 14.8],
      ['bestTime', 200, 30],
    ]);
  });

  it('agrège le chrono de référence par séance, sans tonnage', () => {
    const points = exerciseProgression(
      [
        { workout: { id: 'w1', startedAt: 1 }, sets: [makeSet({ durationSec: 15.5, distanceMeters: 100 }), makeSet({ durationSec: 15.1, distanceMeters: 100 })] },
        { workout: { id: 'w2', startedAt: 2 }, sets: [makeSet({ durationSec: 31, distanceMeters: 200 })] },
      ],
      { mode: 'timed', referenceDistance: 100 },
    );
    expect(points.map((p) => [p.workoutId, p.bestTime, p.tonnage])).toEqual([['w1', 15.1, 0]]);
    expect(
      mostFrequentDistance([
        makeSet({ distanceMeters: 100 }),
        makeSet({ distanceMeters: 100 }),
        makeSet({ distanceMeters: 200 }),
        makeSet({ distanceMeters: 400, completed: false }),
      ]),
    ).toBe(100);
    expect(mostFrequentDistance([makeSet({})])).toBeNull();
  });
});

describe('modèles de séances & migration v4', () => {
  it('migre une base v3 vers la dernière version sans perte (modalités, lest, distance)', async () => {
    const name = `tracklab-v3-${crypto.randomUUID()}`;
    const v3 = new Dexie(name);
    v3.version(1).stores({ exercises: 'id, name, category', workouts: 'id, startedAt', sets: 'id, workoutId, exerciseId', settings: 'key' });
    v3.version(2).stores({ exercises: 'id, name, category, *muscles', workouts: 'id, startedAt', sets: 'id, workoutId, exerciseId, completedAt', settings: 'key' });
    v3.version(3).stores({
      exercises: 'id, name, category, *muscles',
      workouts: 'id, startedAt',
      sets: 'id, workoutId, exerciseId, completedAt',
      settings: 'key',
      bodyMetrics: 'id, &date',
    });
    const legacy = (id: string, tracking: string, category: string) => ({ id, name: id, category, muscles: ['lats'], tracking, isCustom: false, createdAt: 0 });
    await v3.table('exercises').bulkAdd([legacy('pull', 'reps', 'bodyweight'), legacy('bench', 'weight-reps', 'free-weight'), legacy('plank', 'duration', 'bodyweight')]);
    await v3.table('workouts').add({ id: 'w1', startedAt: 1000, endedAt: 2000 });
    const base = { workoutId: 'w1', durationSec: 0, completed: true, completedAt: 1500 };
    await v3.table('sets').bulkAdd([
      { ...base, id: 's-pull', exerciseId: 'pull', order: 0, weightKg: 10, reps: 8 },
      { ...base, id: 's-bench', exerciseId: 'bench', order: 1, weightKg: 80, reps: 5 },
      { ...base, id: 's-plank', exerciseId: 'plank', order: 2, weightKg: 0, reps: 0, durationSec: 60 },
    ]);
    await v3.table('bodyMetrics').add({ id: 'm1', date: '2026-11-01', weightKg: 81, note: '' });
    v3.close();

    const upgraded = new TrackLabDB(name);
    await upgraded.open();
    try {
      expect(upgraded.verno).toBe(9);
      const pull = await upgraded.exercises.get('pull');
      expect(pull).toMatchObject({ trackingMode: 'bodyweight', tracksDistance: false });
      expect(pull && 'tracking' in pull).toBe(false);
      expect((await upgraded.exercises.get('bench'))?.trackingMode).toBe('weighted');
      expect((await upgraded.exercises.get('plank'))?.trackingMode).toBe('timed');
      expect(await upgraded.sets.get('s-pull')).toMatchObject({ weightKg: 0, addedWeightKg: 10, reps: 8, distanceMeters: null, bodyweightKg: null });
      expect(await upgraded.sets.get('s-bench')).toMatchObject({ weightKg: 80, addedWeightKg: 0, reps: 5 });
      expect(await upgraded.sets.get('s-plank')).toMatchObject({ durationSec: 60, distanceMeters: null });
      expect(await upgraded.workouts.get('w1')).toEqual({ id: 'w1', startedAt: 1000, endedAt: 2000, templateId: null, title: null, sessionRpe: null });
      expect(await upgraded.bodyMetrics.get('m1')).toEqual({ id: 'm1', date: '2026-11-01', weightKg: 81, note: '' });
      expect(await upgraded.templates.count()).toBe(0);
    } finally {
      upgraded.close();
      await Dexie.delete(name);
    }
  });

  it('les modèles fournis référencent des exercices existants avec des cibles cohérentes', () => {
    const ids = new Set(SEED_EXERCISES.map((e) => e.id));
    const modeOf = new Map(SEED_EXERCISES.map((e) => [e.id, e]));
    expect(new Set(SEED_TEMPLATES.map((t) => t.environment))).toEqual(new Set(['gym', 'home', 'outdoor']));
    for (const t of SEED_TEMPLATES) {
      expect(t.items.length).toBeGreaterThan(0);
      for (const item of t.items) {
        expect(ids.has(item.exerciseId), `${t.id} → ${item.exerciseId}`).toBe(true);
        const exercise = modeOf.get(item.exerciseId)!;
        if (exercise.trackingMode === 'timed') expect(item.durationSec ?? item.distanceMeters).toBeGreaterThan(0);
        else expect(item.repsMin).toBeLessThanOrEqual(item.repsMax ?? 0);
      }
    }
  });

  it('synchronise les modèles fournis sans toucher aux modèles personnels', async () => {
    expect(await syncSeedTemplates()).toEqual({ added: SEED_TEMPLATES.length, updated: 0 });
    expect(await syncSeedTemplates()).toEqual({ added: 0, updated: 0 });
    await db.templates.update('tpl-gym-legs', { name: 'Modifié' });
    await db.templates.add({ id: 'mine', name: 'Le mien', environment: 'home', estimatedMinutes: 20, items: [], isCustom: true });
    expect(await syncSeedTemplates()).toEqual({ added: 0, updated: 1 });
    expect((await db.templates.get('tpl-gym-legs'))?.name).toBe('Jambes');
    expect((await db.templates.get('mine'))?.name).toBe('Le mien');
    expect((await getTemplates()).map((t) => t.environment)).toEqual([...(await getTemplates()).map((t) => t.environment)].sort(
      (a, b) => ['gym', 'home', 'outdoor'].indexOf(a) - ['gym', 'home', 'outdoor'].indexOf(b),
    ));
  });

  it('démarre une séance depuis un modèle, pré-remplie avec la dernière performance', async () => {
    await syncSeedExercises();
    await syncSeedTemplates();
    await logWorkout('seed-bench-press', 80, 8);

    const workout = await startWorkoutFromTemplate('tpl-gym-push');
    expect(workout.templateId).toBe('tpl-gym-push');
    expect((await startWorkoutFromTemplate('tpl-home-core')).id).toBe(workout.id); // une seule séance à la fois

    const sets = await getSetsForWorkout(workout.id);
    expect(sets).toHaveLength(4 + 3 + 3 + 3 + 3);
    expect(sets.every((s) => !s.completed)).toBe(true);
    const bench = sets.filter((s) => s.exerciseId === 'seed-bench-press');
    expect(bench.map((s) => [s.weightKg, s.reps])).toEqual([[80, 8], [80, 8], [80, 8], [80, 8]]);
    const incline = sets.find((s) => s.exerciseId === 'seed-incline-db-press');
    expect(incline).toMatchObject({ weightKg: 20, reps: 12 }); // pas d'historique : défaut + haut de fourchette
  });

  it('prépare sprint (distance) et corde (durée) depuis le modèle extérieur', async () => {
    await syncSeedExercises();
    await syncSeedTemplates();
    const workout = await startWorkoutFromTemplate('tpl-outdoor-sprint-rope');
    const sets = await getSetsForWorkout(workout.id);
    expect(sets.filter((s) => s.exerciseId === 'seed-sprint').map((s) => s.distanceMeters)).toEqual(Array(6).fill(100));
    expect(sets.filter((s) => s.exerciseId === 'seed-jump-rope').map((s) => [s.durationSec, s.distanceMeters])).toEqual(
      Array(5).fill([60, null]),
    );
  });

  it('enregistre une séance terminée comme modèle personnel', async () => {
    await syncSeedExercises();
    const workout = await startWorkout();
    for (const reps of [8, 6]) {
      const s = await addSet(workout.id, 'seed-bench-press', { weightKg: 80, reps });
      await updateSet(s.id, { completed: true });
    }
    const plank = await addSet(workout.id, 'seed-plank', { durationSec: 45.3 });
    await updateSet(plank.id, { completed: true });
    await addSet(workout.id, 'seed-dip', { reps: 10 }); // non validée : ignorée
    await finishWorkout(workout.id);

    const template = await saveWorkoutAsTemplate(workout.id);
    expect(template).toMatchObject({ environment: 'gym', isCustom: true });
    expect(template.name).toMatch(/^Séance du /);
    expect(template.items).toEqual([
      expect.objectContaining({ exerciseId: 'seed-bench-press', sets: 2, repsMin: 6, repsMax: 8, durationSec: null }),
      expect.objectContaining({ exerciseId: 'seed-plank', sets: 1, repsMin: null, durationSec: 45 }),
    ]);

    await deleteTemplate(template.id);
    expect(await db.templates.get(template.id)).toBeUndefined();
    await syncSeedTemplates();
    await expect(deleteTemplate('tpl-gym-push')).rejects.toThrow(/fournis/);
  });

  it('exporte et réimporte modèles et champs hybrides (format v4)', async () => {
    await syncSeedExercises();
    await syncSeedTemplates();
    await saveBodyMetric(toDayKey(Date.now()), 78);
    const workout = await startWorkout();
    const pull = await addSet(workout.id, 'seed-pull-up', { addedWeightKg: 10, reps: 6 });
    const sprint = await addSet(workout.id, 'seed-sprint', { durationSec: 13.7, distanceMeters: 100 });
    await updateSet(pull.id, { completed: true });
    await updateSet(sprint.id, { completed: true });
    await finishWorkout(workout.id);
    await db.templates.add({ id: 'mine', name: 'Le mien', environment: 'outdoor', estimatedMinutes: 20, items: [], isCustom: true });

    const json = JSON.stringify(await exportAll());
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(parseExportPayload(JSON.parse(json)));

    const sets = await getSetsForWorkout(workout.id);
    expect(sets.find((s) => s.id === pull.id)).toMatchObject({ addedWeightKg: 10, bodyweightKg: 78, weightKg: 0 });
    expect(sets.find((s) => s.id === sprint.id)).toMatchObject({ durationSec: 13.7, distanceMeters: 100 });
    expect((await db.templates.get('mine'))?.name).toBe('Le mien');
    expect(await db.templates.count()).toBe(SEED_TEMPLATES.length + 1);
  });

  it('importe un export V3 (lest dans weightKg) et rejette un modèle orphelin', () => {
    const v3 = parseExportPayload({
      app: 'TrackLab',
      schemaVersion: 3,
      exercises: [{ id: 'pull', name: 'Tractions', category: 'bodyweight', muscles: ['lats'], tracking: 'reps' }],
      workouts: [{ id: 'w1', startedAt: 1, endedAt: 2 }],
      sets: [{ id: 's1', workoutId: 'w1', exerciseId: 'pull', order: 0, weightKg: 10, reps: 8, completed: true, completedAt: 2 }],
    });
    expect(v3.exercises[0]?.trackingMode).toBe('bodyweight');
    expect(v3.sets[0]).toMatchObject({ weightKg: 0, addedWeightKg: 10, distanceMeters: null, bodyweightKg: null });
    expect(v3.workouts[0]?.templateId).toBeNull();
    expect(v3.templates).toEqual([]);

    expect(() =>
      parseExportPayload({
        app: 'TrackLab',
        schemaVersion: 4,
        exercises: [],
        workouts: [],
        sets: [],
        templates: [{ id: 't', name: 'T', environment: 'gym', estimatedMinutes: 30, items: [{ exerciseId: 'ghost', sets: 3, restSec: 60 }] }],
      }),
    ).toThrow(/modèle/);
  });

  it('expose modèles et performances hybrides au copilote, gelés', async () => {
    await syncSeedExercises();
    await syncSeedTemplates();
    await saveBodyMetric(toDayKey(Date.now()), 80);
    const workout = await startWorkout();
    const pull = await addSet(workout.id, 'seed-pull-up', { addedWeightKg: 10, reps: 6 });
    await updateSet(pull.id, { completed: true });
    await finishWorkout(workout.id);

    const templates = await copilotReadonlyAdapter.listTemplates();
    expect(templates).toHaveLength(SEED_TEMPLATES.length);
    expect(Object.isFrozen(templates)).toBe(true);
    expect(Object.isFrozen(templates[0])).toBe(true);
    expect(Object.isFrozen(templates[0]?.items)).toBe(true);
    expect(Object.isFrozen(templates[0]?.items[0])).toBe(true);

    const hybrid = await copilotReadonlyAdapter.getHybridPerformance('seed-pull-up');
    expect(hybrid).toEqual([expect.objectContaining({ mode: 'bodyweight', effectiveLoadKg: 90, reps: 6, volumeKg: 540 })]);
    expect(Object.isFrozen(hybrid[0])).toBe(true);
  });
});

// ───────────────────────────── V5 : copilote d'analyse ─────────────────────────────

describe('copilote : surcharge progressive', () => {
  const seed = (id: string) => SEED_EXERCISES.find((e) => e.id === `seed-${id}`)!;
  /** Séances de la plus récente à la plus ancienne ; chaque séance = liste de séries. */
  const history = (perSession: Partial<WorkoutSet>[][], templateId: string | null = null) =>
    perSession.map((sets, k) => {
      const id = `w${k}`;
      const startedAt = 10_000 - k * 1000;
      return {
        workout: { id, startedAt, templateId },
        sets: sets.map((s, i) => makeSet({ workoutId: id, order: i, completedAt: startedAt + i, ...s })),
      };
    });
  const repeat = (set: Partial<WorkoutSet>, sets = 3, sessions = 3) =>
    Array.from({ length: sessions }, () => Array.from({ length: sets }, () => ({ ...set })));
  const range = { min: 8, max: 12 };

  it('propose +2,5 kg sur un polyarticulaire maîtrisé 3 séances au haut de la fourchette (effort ≤ 8)', () => {
    const found = analyzeProgressiveOverload(seed('bench-press'), history(repeat({ weightKg: 80, reps: 12, rpe: 8 })), range);
    expect(found).toMatchObject({
      kind: 'progressive-overload',
      exerciseId: 'seed-bench-press',
      target: { weightKg: 82.5, reps: 8 },
      requiresHumanApproval: true,
    });
    expect(found?.message).toMatch(/effort ≤ 8\/10/);
    expect(Object.isFrozen(found)).toBe(true);
  });

  it('propose +1,25 kg sur un exercice d’isolation', () => {
    expect(isCompound(seed('db-curl'))).toBe(false);
    expect(isCompound(seed('pec-deck'))).toBe(false);
    expect(isCompound(seed('back-squat'))).toBe(true);
    const found = analyzeProgressiveOverload(seed('db-curl'), history(repeat({ weightKg: 12, reps: 12 })), range);
    expect(found?.target).toEqual({ weightKg: 13.25, reps: 8 });
    expect(found?.message).toMatch(/effort non renseigné/);
  });

  it('ne propose rien si une série manque le haut de fourchette, si le RPE dépasse 8 ou sans 3 séances', () => {
    const almost = repeat({ weightKg: 80, reps: 12 });
    almost[1]![2] = { weightKg: 80, reps: 11 };
    expect(analyzeProgressiveOverload(seed('bench-press'), history(almost), range)).toBeNull();

    const hard = repeat({ weightKg: 80, reps: 12, rpe: 8 });
    hard[0]![0] = { weightKg: 80, reps: 12, rpe: 9 };
    expect(analyzeProgressiveOverload(seed('bench-press'), history(hard), range)).toBeNull();

    expect(analyzeProgressiveOverload(seed('bench-press'), history(repeat({ weightKg: 80, reps: 12 }, 3, 2)), range)).toBeNull();
    expect(analyzeProgressiveOverload(seed('plank'), history(repeat({ durationSec: 60 })), range)).toBeNull();
  });

  it('au poids du corps : +1 rep, puis +2,5 kg de lest dès 15 reps ou avec un lest déjà utilisé', () => {
    const r = { min: 5, max: 10 };
    expect(analyzeProgressiveOverload(seed('pull-up'), history(repeat({ reps: 10 })), r)?.target).toEqual({ addedWeightKg: 0, reps: 11 });
    expect(analyzeProgressiveOverload(seed('pull-up'), history(repeat({ reps: 10, addedWeightKg: 5 })), r)?.target).toEqual({
      addedWeightKg: 7.5,
      reps: 5,
    });
    expect(analyzeProgressiveOverload(seed('push-up'), history(repeat({ reps: 15 })), r)?.target).toEqual({ addedWeightKg: 2.5, reps: 5 });
  });

  it('lit la fourchette cible dans le modèle de la séance, sinon dans un modèle, sinon 8–12', () => {
    const sessions = history(repeat({ weightKg: 80, reps: 10 }), 'tpl-gym-push');
    expect(targetRepRange('seed-bench-press', sessions, SEED_TEMPLATES)).toEqual({ min: 6, max: 10 });
    expect(targetRepRange('seed-bench-press', history(repeat({ weightKg: 80, reps: 10 })), SEED_TEMPLATES)).toEqual({ min: 6, max: 10 });
    expect(targetRepRange('seed-leg-extension', [], SEED_TEMPLATES)).toEqual({ min: 8, max: 12 });
  });
});

describe('copilote : stagnation & fatigue', () => {
  const seed = (id: string) => SEED_EXERCISES.find((e) => e.id === `seed-${id}`)!;
  const sessionsOf = (weights: number[], reps = 8) =>
    weights.map((weightKg, k) => ({
      workout: { id: `w${k}`, startedAt: 10_000 - k * 1000, templateId: null },
      sets: [0, 1, 2].map((i) => makeSet({ workoutId: `w${k}`, order: i, weightKg, reps })),
    }));

  it('signale un plateau de 3 séances et propose un déload ciblé ou une variante', () => {
    const found = analyzeStagnation(seed('bench-press'), sessionsOf([80, 80, 80, 80]), 70, SEED_EXERCISES);
    expect(found).toMatchObject({ kind: 'stagnation', target: { weightKg: 72.5, reps: 8 }, requiresHumanApproval: true });
    expect(found?.message).toMatch(/Max estimé et volume sans progrès depuis 3 séances/);
    expect(found?.message).toMatch(/variante : Développé couché \(machine\)/);
  });

  it('ne signale rien si la progression continue ou sans historique suffisant', () => {
    expect(analyzeStagnation(seed('bench-press'), sessionsOf([85, 82.5, 80, 80]), 70)).toBeNull();
    expect(analyzeStagnation(seed('bench-press'), sessionsOf([80, 80, 80]), 70)).toBeNull();
  });

  it('détecte aussi un plateau de volume seul', () => {
    // 1RM en hausse (100 × 3 → 110 kg > 101,3 kg) mais volume en baisse (900 < 1 920 kg)
    const sessions = [
      ...sessionsOf([100], 3).map((s) => ({ ...s, workout: { ...s.workout, id: 'a' } })),
      ...sessionsOf([98, 96], 3).map((s, i) => ({ ...s, workout: { ...s.workout, id: `b${i}` } })),
      ...sessionsOf([80], 8).map((s) => ({ ...s, workout: { ...s.workout, id: 'ref' } })),
    ];
    expect(analyzeStagnation(seed('bench-press'), sessions, 70)?.message).toMatch(/^Volume sans progrès/);
  });

  it('alerte avant un modèle dont un muscle principal dépasse 80 % de fatigue', () => {
    const byId = new Map(SEED_EXERCISES.map((e) => [e.id, e]));
    const fatigue = Object.fromEntries(MUSCLE_GROUPS.map((m) => [m, { percent: 10 }])) as Record<(typeof MUSCLE_GROUPS)[number], { percent: number }>;
    fatigue.chest_mid = { percent: 86 };
    const push = SEED_TEMPLATES.find((t) => t.id === 'tpl-gym-push')!;
    const warning = analyzeTemplateFatigue(push, byId, fatigue, SEED_TEMPLATES);
    expect(warning).toMatchObject({ kind: 'fatigue-warning', exerciseId: null, target: null, muscles: [{ muscle: 'chest_mid', percent: 86 }] });
    expect(warning?.message).toMatch(/Pectoraux · Faisceau sternal \(milieu\) 86 %/);
    expect(warning?.alternativeTemplateId).not.toBeNull();
    expect(warning?.alternativeTemplateId).not.toBe('tpl-gym-push');
    expect(analyzeTemplateFatigue(SEED_TEMPLATES.find((t) => t.id === 'tpl-gym-legs')!, byId, fatigue)).toBeNull();
  });

  it('planifie l’application sur les seules séries non validées de l’exercice', () => {
    const sets = [
      makeSet({ id: 'done', exerciseId: 'seed-bench-press', completed: true }),
      makeSet({ id: 'todo1', exerciseId: 'seed-bench-press', completed: false }),
      makeSet({ id: 'todo2', exerciseId: 'seed-bench-press', completed: false }),
      makeSet({ id: 'other', exerciseId: 'seed-dip', completed: false }),
    ];
    expect(planSuggestion({ exerciseId: 'seed-bench-press', target: { weightKg: 82.5, reps: 8 } }, sets)).toEqual([
      { setId: 'todo1', patch: { weightKg: 82.5, reps: 8 } },
      { setId: 'todo2', patch: { weightKg: 82.5, reps: 8 } },
    ]);
    expect(planSuggestion({ exerciseId: null, target: null }, sets)).toEqual([]);
  });
});

describe('copilote : isolation lecture seule & local', () => {
  const sources = import.meta.glob('../copilot/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

  it('le moteur d’analyse ne touche jamais la base directement', () => {
    const analyzer = Object.entries(sources).find(([file]) => file.endsWith('analyzer.ts'))?.[1];
    expect(analyzer).toBeDefined();
    expect(analyzer).not.toMatch(/from\s+['"][^'"]*db\//);
    expect(analyzer).not.toMatch(/from\s+['"]dexie/);
    expect(analyzer).toMatch(/from '\.\/readonly-adapter'/);
  });

  it('réseau : seul gemini-parser.ts appelle l\u2019API officielle Google, aucun SDK tiers ni clé dans le code', () => {
    const app = import.meta.glob(['../**/*.{ts,tsx}', '!../__tests__/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const NETWORK = /globalThis\.fetch|window\.fetch|\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/;
    for (const [file, code] of Object.entries(app)) {
      // Motif reconstruit pour ne laisser aucune référence littérale au fournisseur exclu dans le dépôt.
      expect(code, `${file} : SDK d'IA tiers interdit`).not.toMatch(new RegExp(['open', 'ai'].join(''), 'i'));
      expect(code, `${file} : import distant interdit`).not.toMatch(/from\s+['"]https?:/);
      expect(code, `${file} : clé API en dur interdite`).not.toMatch(/AIza[0-9A-Za-z_-]{30,}/);
      if (!file.endsWith('copilot/gemini-parser.ts')) expect(code, `${file} : accès réseau interdit`).not.toMatch(NETWORK);
    }
    const gemini = Object.entries(app).find(([file]) => file.endsWith('copilot/gemini-parser.ts'))![1];
    const hosts = [...gemini.matchAll(/https:\/\/([^/`'"$\s;]+)/g)].map((m) => m[1]);
    expect(new Set(hosts.map((h) => (h === '${GEMINI_HOST}' ? 'generativelanguage.googleapis.com' : h)))).toEqual(new Set(['generativelanguage.googleapis.com']));
    expect(gemini).toContain("export const GEMINI_HOST = 'generativelanguage.googleapis.com';");
    expect(gemini).not.toMatch(/[?&]key=/); // la clé ne passe jamais dans l'URL
    expect(COPILOT_ENGINE).toEqual({ mode: 'local', remoteEnabled: false, remoteEndpoint: null, languageProvider: 'gemini' });
    expect(Object.isFrozen(COPILOT_ENGINE)).toBe(true);
  });

  it('analyse sans rien écrire en base, et ne fait que proposer', async () => {
    await syncSeedExercises();
    await syncSeedTemplates();
    for (let k = 0; k < 3; k++) {
      const w = await startWorkout();
      for (let i = 0; i < 3; i++) {
        const s = await addSet(w.id, 'seed-bench-press', { weightKg: 80, reps: 12 });
        await updateSet(s.id, { completed: true, rpe: 8 });
      }
      await finishWorkout(w.id);
    }
    const before = JSON.stringify({ ...(await exportAll()), exportedAt: '', checksum: '' }); // la somme de contrôle dépend de la date d'export
    const suggestions = await buildSessionSuggestions(copilotReadonlyAdapter, ['seed-bench-press', 'seed-dip']);
    const warnings = await buildTemplateWarnings(copilotReadonlyAdapter);
    const after = JSON.stringify({ ...(await exportAll()), exportedAt: '', checksum: '' });

    expect(after).toBe(before);
    expect(suggestions).toHaveLength(1); // surcharge progressive prioritaire sur la stagnation
    expect(suggestions[0]).toMatchObject({ kind: 'progressive-overload', target: { weightKg: 82.5, reps: 6 } });
    expect(suggestions.every((s) => s.requiresHumanApproval)).toBe(true);
    // 9 × 80 kg × 12 aujourd'hui : pectoraux à 100 % → alerte sur les modèles qui les sollicitent
    expect(warnings.get('tpl-gym-push')?.muscles[0]).toEqual({ muscle: 'chest_mid', percent: 100 });
    expect(warnings.has('tpl-gym-legs')).toBe(false);
  });

  it('enregistre et réimporte le RPE (format v5)', async () => {
    await syncSeedExercises();
    const w = await startWorkout();
    const s = await addSet(w.id, 'seed-bench-press', { weightKg: 60, reps: 10 });
    await updateSet(s.id, { completed: true, rpe: 7 });
    await finishWorkout(w.id);
    const payload = parseExportPayload(JSON.parse(JSON.stringify(await exportAll())));
    expect(payload.sets.find((x) => x.id === s.id)?.rpe).toBe(7);
    const tampered = JSON.parse(JSON.stringify(await exportAll()));
    tampered.sets[0].rpe = 42;
    tampered.checksum = computeChecksum(tampered); // fichier re-signé : on teste la validation du RPE, pas l'intégrité
    expect(parseExportPayload(tampered).sets[0]?.rpe).toBeNull();
  });
});

// ───────────────────────────── V6 : export avancé & finitions ─────────────────────────────

describe('export CSV', () => {
  /** Lignes du CSV sans BOM ni ligne vide finale (aucune cellule de test ne contient de saut de ligne). */
  const linesOf = (csv: string) => csv.slice(1).split('\r\n').filter(Boolean);
  const at = (day: number, hour: number, minute: number) => new Date(2026, 10, day, hour, minute).getTime();

  it('échappe séparateur, guillemets et sauts de ligne, et neutralise les formules', () => {
    expect(escapeCsvCell('Développé couché')).toBe('Développé couché');
    expect(escapeCsvCell('Squat; pause')).toBe('"Squat; pause"');
    expect(escapeCsvCell('Curl "araignée"')).toBe('"Curl ""araignée"""');
    expect(escapeCsvCell('ligne 1\nligne 2')).toBe('"ligne 1\nligne 2"');
    expect(escapeCsvCell(' espace ')).toBe('" espace "');
    expect(escapeCsvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(escapeCsvCell('+33')).toBe("'+33");
    expect(escapeCsvCell('-5')).toBe("'-5"); // texte : neutralisé
    expect(escapeCsvCell('@SUM')).toBe("'@SUM");
    expect(escapeCsvCell(-5)).toBe('-5'); // nombre : laissé tel quel
    expect(escapeCsvCell(62.5)).toBe('62,5');
    expect(escapeCsvCell(1 / 3)).toBe('0,33');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(Number.NaN)).toBe('');
  });

  it('produit un document compatible Excel : BOM UTF-8, séparateur ; et fins de ligne CRLF', () => {
    const csv = toCsv(['A', 'B'], [[1.5, 'x'], [null, 'é']]);
    expect(CSV_BOM).toBe('\uFEFF');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toBe('\uFEFFA;B\r\n1,5;x\r\n;é\r\n');
    expect(new TextEncoder().encode(csv).slice(0, 3)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
  });

  it('liste chaque série validée avec les 19 colonnes attendues (V11.5.1 : + Échauffement ; V12.2 : + cardio)', () => {
    const exercises = ['bench-press', 'pull-up', 'sprint'].map((id) => SEED_EXERCISES.find((e) => e.id === `seed-${id}`)!);
    const workouts = [
      { id: 'w2', startedAt: at(21, 18, 0), endedAt: at(21, 19, 0), templateId: null, title: null, sessionRpe: null },
      { id: 'w1', startedAt: at(20, 18, 0), endedAt: at(20, 19, 0), templateId: 'tpl-gym-push', title: null, sessionRpe: null },
    ];
    const sets = [
      makeSet({ id: 'b1', workoutId: 'w1', exerciseId: 'seed-bench-press', order: 0, weightKg: 80, reps: 10, rpe: 8, completedAt: at(20, 18, 5) }),
      makeSet({ id: 'b2', workoutId: 'w1', exerciseId: 'seed-bench-press', order: 1, weightKg: 82.5, reps: 8, completedAt: at(20, 18, 9) }),
      makeSet({ id: 'skip', workoutId: 'w1', exerciseId: 'seed-bench-press', order: 2, weightKg: 85, reps: 5, completed: false, completedAt: null }),
      makeSet({ id: 'p1', workoutId: 'w2', exerciseId: 'seed-pull-up', order: 0, addedWeightKg: 10, bodyweightKg: 80, reps: 8, completedAt: at(21, 18, 10) }),
      makeSet({ id: 's1', workoutId: 'w2', exerciseId: 'seed-sprint', order: 1, durationSec: 13.84, distanceMeters: 100, completedAt: at(21, 18, 20) }),
    ];
    const lines = linesOf(buildSetsCsv({ exercises, workouts, sets, templates: SEED_TEMPLATES, bodyweightKg: 75 }));

    expect(SETS_CSV_HEADER).toHaveLength(19);
    expect(lines[0]).toBe(SETS_CSV_HEADER.join(';'));
    expect(lines).toHaveLength(1 + 4); // série non validée exclue
    expect(lines.slice(1).every((l) => l.split(';').length === 19)).toBe(true);
    // Charge : 1RM Epley 80 × (1 + 10/30) = 106,67 ; tonnage 800
    expect(lines[1]).toBe('2026-11-20 18:05;Haut du corps · Poussée;Développé couché (barre);Poids libres;Pectoraux · faisceau sternal;1;80;;10;;;8;106,67;800;;;;;');
    expect(lines[2]).toBe('2026-11-20 18:09;Haut du corps · Poussée;Développé couché (barre);Poids libres;Pectoraux · faisceau sternal;2;82,5;;8;;;;104,5;660;;;;;');
    // Poids du corps : poids relevé (80) + lest (10) = 90 kg → 1RM 114, tonnage 720
    expect(lines[3]).toBe('2026-11-21 18:10;Séance libre;Tractions;Poids du corps;Grand dorsal;1;;10;8;;;;114;720;;;;;');
    // Chrono : durée et distance, pas de 1RM, tonnage 0
    expect(lines[4]).toBe('2026-11-21 18:20;Séance libre;Sprint;Cardio;Quadriceps;1;;;;13,84;100;;;0;;;;;');
  });

  it('exporte la biométrie avec la moyenne glissante sur 7 jours', () => {
    const csv = buildBodyweightCsv([
      { id: 'b', date: '2026-11-03', weightKg: 79, note: 'après "cheat meal"' },
      { id: 'a', date: '2026-11-01', weightKg: 81, note: '' },
    ]);
    expect(linesOf(csv)).toEqual([
      'Date;Poids (kg);Moyenne 7 jours (kg);Note',
      '2026-11-01;81;81;',
      '2026-11-03;79;80;"après ""cheat meal"""',
    ]);
  });

  it('nomme les fichiers avec la date du jour', () => {
    const day = new Date(2026, 0, 5, 23, 59).getTime();
    expect(backupFileName(day)).toBe('tracklab-backup-2026-01-05.json');
    expect(setsCsvFileName(day)).toBe('tracklab-seances-2026-01-05.csv');
    expect(bodyweightCsvFileName(day)).toBe('tracklab-biometrie-2026-01-05.csv');
  });
});

describe('sauvegarde JSON v6 vérifiée', () => {
  it('calcule une somme de contrôle indépendante de l\u2019ordre des clés et du champ checksum', () => {
    expect(stableStringify({ b: 1, a: { d: [2, { f: 1, e: 0 }], c: null } })).toBe('{"a":{"c":null,"d":[2,{"e":0,"f":1}]},"b":1}');
    const sum = computeChecksum({ x: 1, y: [1, 2] });
    expect(sum).toMatch(/^fnv1a-[0-9a-f]{8}$/);
    expect(computeChecksum({ y: [1, 2], x: 1, checksum: 'ignoré' })).toBe(sum);
    expect(computeChecksum({ x: 1, y: [1, 3] })).not.toBe(sum);
  });

  it('signe l\u2019export et réimporte un fichier intact', async () => {
    await syncSeedExercises();
    await logWorkout('seed-bench-press', 80, 8);
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(18);
    expect(isChecksumValid({ ...exported })).toBe(true);
    const file = JSON.parse(JSON.stringify(exported, null, 2)); // aller-retour comme un vrai fichier
    expect(() => parseExportPayload(file)).not.toThrow();
  });

  it('rejette un fichier v6 modifié, tronqué ou sans somme de contrôle', async () => {
    await syncSeedExercises();
    await logWorkout('seed-bench-press', 80, 8);
    const exported = await exportAll();
    const file = () => JSON.parse(JSON.stringify(exported));

    const edited = file();
    edited.sets[0].reps = 20;
    expect(() => parseExportPayload(edited)).toThrow(/somme de contrôle invalide/);

    const truncated = file();
    truncated.workouts = [];
    truncated.sets = [];
    expect(() => parseExportPayload(truncated)).toThrow(/somme de contrôle invalide/);

    const unsigned = file();
    delete unsigned.checksum;
    expect(() => parseExportPayload(unsigned)).toThrow(/somme de contrôle invalide/);
  });

  it('accepte toujours les sauvegardes V1 à V5, qui n\u2019ont pas de somme de contrôle', () => {
    for (const schemaVersion of [1, 2, 3, 4, 5]) {
      expect(() => parseExportPayload({ app: 'TrackLab', schemaVersion, exercises: [], workouts: [], sets: [] })).not.toThrow();
    }
  });

  it('mémorise la dernière sauvegarde et la conserve lors d\u2019un import', async () => {
    expect((await getSettings()).lastBackupAt).toBeNull();
    const file = JSON.parse(JSON.stringify(await exportAll())); // contient lastBackupAt = null
    await markBackupDone(1_800_000_000_000);
    expect((await getSettings()).lastBackupAt).toBe(1_800_000_000_000);
    await importAll(parseExportPayload(file));
    expect((await getSettings()).lastBackupAt).toBe(1_800_000_000_000); // pas écrasée par le fichier
  });

  it('rappelle une sauvegarde au-delà de 7 jours (V11.3)', () => {
    const now = new Date(2026, 10, 27, 12).getTime();
    const daysAgo = (d: number) => now - d * 86_400_000;
    expect(backupStatus(null, now)).toEqual({ daysSince: null, overdue: true });
    expect(backupStatus(daysAgo(0.5), now)).toEqual({ daysSince: 0, overdue: false });
    expect(backupStatus(daysAgo(7), now)).toEqual({ daysSince: 7, overdue: false });
    expect(backupStatus(daysAgo(8), now)).toEqual({ daysSince: 8, overdue: true });
  });

  it('compte les données enregistrées pour le diagnostic', async () => {
    await syncSeedExercises();
    await syncSeedTemplates();
    await logWorkout('seed-bench-press', 80, 8);
    const active = await startWorkout();
    await addSet(active.id, 'seed-dip', { reps: 10 }); // séance en cours, série non validée
    await saveBodyMetric('2026-11-01', 80);
    expect(await getDataStats()).toEqual({
      workouts: 1,
      completedSets: 1,
      exercises: SEED_EXERCISES.length,
      bodyMetrics: 1,
      templates: SEED_TEMPLATES.length,
    });
  });
});

// ───────────────────────────── V6.1 : saisie en langage naturel & terminologie ─────────────────────────────

describe('copilote : saisie en langage naturel (parseur local)', () => {
  const parse = (text: string) => parseWorkoutCommand(text, SEED_EXERCISES);
  const ok = (text: string) => {
    const result = parse(text);
    if (!result.ok) throw new Error(result.error);
    return result.command;
  };

  it('comprend « 3x10 développé couché 75kg »', () => {
    const command = ok('3x10 développé couché 75kg');
    expect(command.exercise.id).toBe('seed-bench-press');
    expect(command.sets).toBe(3);
    expect(command.values).toEqual({ weightKg: 75, addedWeightKg: 0, reps: 10, durationSec: 0, distanceMeters: null });
    expect(command.summary).toBe('3 × 10 réps · 75 kg · Développé couché (barre)');
  });

  it('accepte ×, *, @, virgule décimale, ordre libre et RPE', () => {
    expect(ok('développé couché machine 4×8 @60')).toMatchObject({ sets: 4, exercise: { id: 'seed-chest-press' }, values: { reps: 8, weightKg: 60 } });
    expect(ok('3*12 curl haltères 12,5 kg rpe 8')).toMatchObject({ sets: 3, rpe: 8, exercise: { id: 'seed-db-curl' }, values: { weightKg: 12.5 } });
    expect(ok('SQUAT BARRE 5x5 100KG').exercise.id).toBe('seed-back-squat');
  });

  it('gère poids du corps (lest), chrono et distance', () => {
    expect(ok('tractions 4x8 +10kg')).toMatchObject({ exercise: { id: 'seed-pull-up' }, values: { reps: 8, addedWeightKg: 10, weightKg: 0 } });
    expect(ok('pompes 3x20').values).toMatchObject({ reps: 20, addedWeightKg: 0 });
    expect(ok('gainage 3x45s')).toMatchObject({ exercise: { id: 'seed-plank' }, values: { durationSec: 45 } });
    expect(ok('corde à sauter 2x3min').values.durationSec).toBe(180);
    expect(ok('sprint 6x100m')).toMatchObject({ sets: 6, exercise: { id: 'seed-sprint' }, values: { distanceMeters: 100 } });
  });

  it('explique ce qui manque au lieu de deviner', () => {
    expect(parse('développé couché 75kg')).toMatchObject({ ok: false, error: expect.stringMatching(/séries × répétitions/) });
    expect(parse('3x10 yoga')).toMatchObject({ ok: false, error: expect.stringMatching(/Exercice non reconnu : « yoga »/) });
    expect(parse('3x10 75kg')).toMatchObject({ ok: false, error: expect.stringMatching(/Précisez l/) });
    expect(parse('25x10 squat')).toMatchObject({ ok: false, error: expect.stringMatching(/Entre 1 et 20/) });
    expect(parse('squat barre 3x30s')).toMatchObject({ ok: false, error: expect.stringMatching(/répétitions et en kg/) });
  });

  it('reconnaît un exercice sans dépendre de l\u2019ordre de la liste', () => {
    expect(matchExercise('développé couché', SEED_EXERCISES)?.id).toBe('seed-bench-press');
    expect(matchExercise('développé couché', [...SEED_EXERCISES].reverse())?.id).toBe('seed-bench-press');
    expect(matchExercise('gainage', SEED_EXERCISES)?.id).toBe('seed-plank'); // correspondance exacte prioritaire
    expect(matchExercise('xyz', SEED_EXERCISES)).toBeNull();
  });

  it('regroupe les alertes de fatigue en une seule recommandation', () => {
    const byId = new Map(SEED_EXERCISES.map((e) => [e.id, e]));
    const fatigue = Object.fromEntries(MUSCLE_GROUPS.map((m) => [m, { percent: 10 }])) as Record<(typeof MUSCLE_GROUPS)[number], { percent: number }>;
    fatigue.chest_mid = { percent: 92 };
    fatigue.triceps_lateral = { percent: 85 };
    const warnings = new Map(
      SEED_TEMPLATES.map((t) => [t.id, analyzeTemplateFatigue(t, byId, fatigue, SEED_TEMPLATES)] as const).filter(
        (entry): entry is readonly [string, NonNullable<(typeof entry)[1]>] => entry[1] !== null,
      ),
    );
    expect(warnings.size).toBeGreaterThan(1);
    const summary = summarizeFatigueWarnings(warnings, SEED_TEMPLATES);
    expect(summary).toMatchObject({ kind: 'fatigue-warning', target: null, requiresHumanApproval: true });
    expect(summary?.muscles.map((m) => m.muscle)).toEqual(['chest_mid', 'triceps_lateral']);
    expect(summary?.message).toMatch(/Pectoraux · Faisceau sternal \(milieu\) 92 %, Triceps[^,%]* 85 %/);
    expect(summary?.message).toMatch(/« Haut du corps · Poussée »/);
    expect(summarizeFatigueWarnings(new Map(), SEED_TEMPLATES)).toBeNull();
  });
});

describe('terminologie : « Volume total »', () => {
  const ui = import.meta.glob(['../**/*.{ts,tsx}', '!../__tests__/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

  it('n\u2019affiche plus « Tonnage » nulle part (noms internes en minuscules conservés)', () => {
    expect(Object.keys(ui).length).toBeGreaterThan(10);
    for (const [file, code] of Object.entries(ui)) {
      expect(code, `${file} contient « Tonnage »`).not.toMatch(/(?<![A-Za-z])Tonnage/);
    }
    expect(SETS_CSV_HEADER).toContain('Volume total (kg)');
  });
});

// ───────────────────────────── V7 : copilote Gemini, modèles personnels, carnet rétroactif ─────────────────────────────

describe('copilote IA : requête et réponses Gemini', () => {
  const NOW = new Date(2026, 10, 27, 10, 0).getTime();
  const gemini = (actions: unknown, extra: Record<string, unknown> = {}) => ({
    candidates: [{ content: { parts: [{ text: JSON.stringify({ actions, ...extra }) }] } }],
  });
  const set = (fields: Record<string, unknown>) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...fields });

  it('construit une requête JSON structurée vers l\u2019hôte officiel, clé dans l\u2019en-tête', () => {
    const { url, init } = buildGeminiRequest('4x10 dc 75 kg', { apiKey: 'AIzaTEST', model: 'gemini-2.5-flash', exercises: SEED_EXERCISES, now: NOW });
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    expect(url).not.toContain('AIzaTEST');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIzaTEST');
    const body = JSON.parse(String(init.body));
    expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', temperature: 0.2 });
    expect(body.generationConfig.responseSchema).toEqual(JSON.parse(JSON.stringify(GEMINI_RESPONSE_SCHEMA)));
    const system: string = body.systemInstruction.parts[0].text;
    expect(system).toContain('seed-bench-press | Développé couché (barre) | weighted');
    expect(system).toContain('dc'); // synonymes français injectés
    expect(system).toContain('2026-11-27');
    expect(body.contents[0].parts[0].text).toBe('4x10 dc 75 kg');
  });

  it('extrait le texte JSON et signale blocage ou réponse vide', () => {
    expect(extractGeminiText(gemini([]))).toEqual({ text: '{"actions":[]}' });
    expect(extractGeminiText({ promptFeedback: { blockReason: 'SAFETY' } })).toEqual({ error: expect.stringMatching(/SAFETY/) });
    expect(extractGeminiText({ candidates: [] })).toEqual({ error: 'Réponse Gemini vide.' });
    expect(extractGeminiText('n/a')).toEqual({ error: 'Réponse Gemini illisible.' });
  });

  it('valide les actions : identifiants connus, champs cohérents avec la modalité, bornes', () => {
    const { actions, warnings, error } = parseGeminiActions(
      {
        actions: [
          { kind: 'add-sets', exerciseId: 'seed-bench-press', sets: Array.from({ length: 4 }, () => set({ weightKg: 75, reps: 10, rpe: 8, addedWeightKg: 99 })) },
          { kind: 'add-sets', exerciseId: 'seed-pull-up', sets: [set({ reps: 12, addedWeightKg: 10, weightKg: 50 })] },
          { kind: 'add-sets', exerciseId: 'seed-plank', sets: [set({ durationSec: 45, reps: 30 })] },
          { kind: 'add-sets', exerciseId: 'seed-inconnu', sets: [set({ reps: 10 })] },
          { kind: 'add-sets', exerciseId: 'seed-squat', sets: Array.from({ length: 30 }, () => set({ weightKg: 1e6, reps: 5 })) },
          { kind: 'adjust-load', exerciseId: 'seed-bench-press', weightKg: 80, addedWeightKg: 5, reps: null },
        ],
      },
      SEED_EXERCISES,
      NOW,
    );
    expect(error).toBeNull();
    expect(warnings).toEqual(['Exercice inconnu ignoré (seed-inconnu).', 'Exercice inconnu ignoré (seed-squat).']);
    expect(actions[0]).toEqual({ kind: 'add-sets', exerciseId: 'seed-bench-press', sets: Array(4).fill({ weightKg: 75, addedWeightKg: 0, reps: 10, durationSec: 0, distanceMeters: null, rpe: 8 }) });
    expect(actions[1]).toMatchObject({ sets: [{ weightKg: 0, addedWeightKg: 10, reps: 12 }] });
    expect(actions[2]).toMatchObject({ sets: [{ durationSec: 45, reps: 0 }] });
    expect(actions[3]).toEqual({ kind: 'adjust-load', exerciseId: 'seed-bench-press', weightKg: 80, addedWeightKg: null, reps: null });
  });

  it('borne charges et nombre de séries proposés par le modèle', () => {
    const { actions } = parseGeminiActions(
      { actions: [{ kind: 'add-sets', exerciseId: 'seed-back-squat', sets: Array.from({ length: 30 }, () => set({ weightKg: 1e6, reps: 5 })) }] },
      SEED_EXERCISES,
      NOW,
    );
    expect(actions[0]?.kind === 'add-sets' && actions[0].sets).toHaveLength(20);
    expect(actions[0]?.kind === 'add-sets' && actions[0].sets[0]?.weightKg).toBe(1000);
  });

  it('date les séances passées en heure locale, jamais dans le futur', () => {
    const { actions } = parseGeminiActions(
      {
        actions: [
          { kind: 'log-past-session', date: '2026-11-26T19:30', title: 'Maison', entries: [{ exerciseId: 'seed-pull-up', sets: [set({ reps: 12, addedWeightKg: 10 })] }] },
          { kind: 'log-past-session', date: '2026-11-25', entries: [{ exerciseId: 'seed-plank', sets: [set({ durationSec: 45 })] }] },
          { kind: 'log-past-session', date: '2030-01-01T10:00', entries: [{ exerciseId: 'seed-plank', sets: [set({ durationSec: 30 })] }] },
          { kind: 'log-past-session', date: 'hier', entries: [{ exerciseId: 'seed-plank', sets: [set({ durationSec: 30 })] }] },
        ],
      },
      SEED_EXERCISES,
      NOW,
    );
    expect(actions.map((a) => a.kind === 'log-past-session' && a.startedAt)).toEqual([
      new Date(2026, 10, 26, 19, 30).getTime(),
      new Date(2026, 10, 25, 18, 0).getTime(),
      NOW, // futur ramené à maintenant
    ]);
    expect(actions[0]).toMatchObject({ title: 'Maison' });
  });

  it('rejette un JSON au mauvais format avec un message lisible', () => {
    expect(parseGeminiActions({ nope: true }, SEED_EXERCISES, NOW).error).toBe('Réponse Gemini au mauvais format.');
    expect(parseGeminiActions({ actions: [], error: 'Phrase incomprise.' }, SEED_EXERCISES, NOW).error).toBe('Phrase incomprise.');
  });
});

describe('copilote IA : appel, repli hors ligne, test de connexion', () => {
  const NOW = new Date(2026, 10, 27, 10, 0).getTime();
  const okResponse = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  const base = { models: ['gemini-2.5-flash'], exercises: SEED_EXERCISES, now: NOW };
  const geminiBody = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                actions: [{ kind: 'add-sets', exerciseId: 'seed-bench-press', sets: Array(4).fill({ weightKg: 75, addedWeightKg: 0, reps: 10, durationSec: 0, rpe: 8 }) }],
              }),
            },
          ],
        },
      },
    ],
  };

  it('utilise Gemini quand la clé est là et le réseau disponible', async () => {
    const calls: Array<[string, RequestInit]> = [];
    const result = await interpretCommand("J'ai fait 4 séries de 10 au développé couché à 75 kg, RPE 8", {
      ...base,
      apiKey: 'AIzaTEST',
      online: true,
      fetchImpl: (url, init) => {
        calls.push([url, init]);
        return okResponse(geminiBody);
      },
    });
    expect(result).toMatchObject({ source: 'gemini', model: 'gemini-2.5-flash', error: null });
    expect(result.actions).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).not.toContain('AIza');
    expect((calls[0]![1].headers as Record<string, string>)['x-goog-api-key']).toBe('AIzaTEST');
  });

  it('bascule sur le parseur local hors ligne, sans clé ou si Gemini échoue', async () => {
    const neverCalled = () => {
      throw new Error('réseau appelé à tort');
    };
    const offline = await interpretCommand('4x10 développé couché 75kg', { ...base, apiKey: 'AIzaTEST', online: false, fetchImpl: neverCalled });
    expect(offline).toMatchObject({ source: 'local', notice: 'Hors ligne : analyse locale.', error: null });
    expect(offline.actions[0]).toMatchObject({ kind: 'add-sets', exerciseId: 'seed-bench-press' });

    const noKey = await interpretCommand('tractions 4x8 +10kg', { ...base, apiKey: null, online: true, fetchImpl: neverCalled });
    expect(noKey).toMatchObject({ source: 'local', notice: 'Clé API non configurée : analyse locale.' });

    const down = await interpretCommand('sprint 100m 13.4s', { ...base, apiKey: 'AIzaTEST', online: true, fetchImpl: () => Promise.reject(new TypeError('Failed to fetch')) });
    expect(down).toMatchObject({ source: 'local', notice: 'Gemini injoignable : analyse locale.' });
    expect(down.actions[0]).toMatchObject({ exerciseId: 'seed-sprint', sets: [{ distanceMeters: 100, durationSec: 13.4 }] });

    const refused = await interpretCommand('4x10 développé couché 75kg', {
      ...base,
      apiKey: 'AIzaBAD',
      online: true,
      fetchImpl: () => Promise.resolve({ ok: false, status: 403, json: () => Promise.resolve({}) }),
    });
    expect(refused.source).toBe('local');
    expect(refused.notice).toMatch(/Clé API refusée/);

    const confused = await interpretCommand('3x12 curl haltères 12 kg', {
      ...base,
      apiKey: 'AIzaTEST',
      online: true,
      fetchImpl: () => okResponse({ candidates: [{ content: { parts: [{ text: '{"actions":[]}' }] } }] }),
    });
    expect(confused).toMatchObject({ source: 'local', notice: "Gemini n'a rien reconnu : analyse locale." });
  });

  it('teste la connexion : clé absente, hors ligne, connecté, clé refusée, erreur', async () => {
    const listing = { models: [{ name: 'models/gemini-9.9-flash', supportedGenerationMethods: ['generateContent'] }] };
    const status = (code: number, body: unknown = {}) => () => Promise.resolve({ ok: code === 200, status: code, json: () => Promise.resolve(body) });
    expect((await testGeminiConnection({ apiKey: ' ' })).status).toBe('missing-key');
    expect((await testGeminiConnection({ apiKey: 'AIzaX', online: false })).status).toBe('offline');
    expect(await testGeminiConnection({ apiKey: 'AIzaX', fetchImpl: status(200, listing) })).toMatchObject({ status: 'connected', models: ['gemini-9.9-flash'] });
    expect((await testGeminiConnection({ apiKey: 'AIzaX', fetchImpl: status(200, { models: [] }) })).status).toBe('error');
    expect((await testGeminiConnection({ apiKey: 'AIzaX', fetchImpl: status(400) })).status).toBe('invalid-key');
    expect((await testGeminiConnection({ apiKey: 'AIzaX', fetchImpl: status(500) })).status).toBe('error');
    expect((await testGeminiConnection({ apiKey: 'AIzaX', fetchImpl: () => Promise.reject(new TypeError('x')) })).status).toBe('offline');
    expect(looksLikeGeminiKey('AIza' + 'x'.repeat(35))).toBe(true);
    expect(looksLikeGeminiKey('sk-123')).toBe(false);
  });

  it('comprend localement plusieurs exercices et une séance d\u2019hier', () => {
    const now = new Date(2026, 10, 27, 10, 0).getTime();
    const result = interpretLocally('Hier à la maison : 4x12 tractions lestées à 10 kg et 3x45s gainage', SEED_EXERCISES, now);
    expect(result.error).toBeNull();
    expect(result.actions).toEqual([
      {
        kind: 'log-past-session',
        startedAt: new Date(2026, 10, 26, 18, 0).getTime(),
        title: null,
        entries: [
          { exerciseId: 'seed-pull-up', sets: Array(4).fill({ weightKg: 0, addedWeightKg: 10, reps: 12, durationSec: 0, distanceMeters: null, rpe: null }) },
          { exerciseId: 'seed-plank', sets: Array(3).fill({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 45, distanceMeters: null, rpe: null }) },
        ],
      },
    ]);
    const today = interpretLocally("J'ai fait 4 séries de 10 au développé couché à 75 kg, RPE 8", SEED_EXERCISES, now);
    expect(today.actions).toEqual([
      { kind: 'add-sets', exerciseId: 'seed-bench-press', sets: Array(4).fill({ weightKg: 75, addedWeightKg: 0, reps: 10, durationSec: 0, distanceMeters: null, rpe: 8 }) },
    ]);
  });
});

describe('modèles personnels & carnet rétroactif', () => {
  it('crée, modifie et supprime un modèle personnel par environnement', async () => {
    await syncSeedExercises();
    await syncSeedTemplates();
    const item = (exerciseId: string) => ({ exerciseId, sets: 3, repsMin: 12, repsMax: 8, durationSec: null, distanceMeters: null, restSec: 75 });
    const created = await saveTemplate({ name: '  Parc du dimanche ', environment: 'outdoor', estimatedMinutes: 40, items: [item('seed-pull-up'), item('seed-dip')] });
    expect(created).toMatchObject({ name: 'Parc du dimanche', environment: 'outdoor', isCustom: true, estimatedMinutes: 40 });
    expect(created.items[0]).toMatchObject({ repsMin: 8, repsMax: 12, restSec: 75 }); // fourchette remise dans l'ordre
    expect((await getTemplates()).filter((t) => t.environment === 'outdoor').map((t) => t.id)).toContain(created.id);

    const updated = await saveTemplate({ name: 'Parc', environment: 'home', estimatedMinutes: 30, items: [item('seed-push-up')] }, created.id);
    expect(updated.id).toBe(created.id);
    expect(await db.templates.get(created.id)).toMatchObject({ name: 'Parc', environment: 'home', items: [{ exerciseId: 'seed-push-up' }] });

    // Éditer un modèle fourni crée une copie personnelle, l'original reste intact.
    const copy = await saveTemplate({ name: 'Jambes (perso)', environment: 'gym', estimatedMinutes: 50, items: [item('seed-leg-press')] }, 'tpl-gym-legs');
    expect(copy.id).not.toBe('tpl-gym-legs');
    expect((await db.templates.get('tpl-gym-legs'))?.name).toBe('Jambes');

    await expect(saveTemplate({ name: ' ', environment: 'gym', estimatedMinutes: 30, items: [item('seed-dip')] })).rejects.toThrow(/nom/);
    await expect(saveTemplate({ name: 'Vide', environment: 'gym', estimatedMinutes: 30, items: [] })).rejects.toThrow(/au moins un exercice/);
    await expect(saveTemplate({ name: 'Fantôme', environment: 'gym', estimatedMinutes: 30, items: [item('seed-yoga')] })).rejects.toThrow(/introuvable/);

    await deleteTemplate(created.id);
    expect(await db.templates.get(created.id)).toBeUndefined();
  });

  it('consigne une séance passée datée, avec séries validées, dans le Carnet', async () => {
    await syncSeedExercises();
    await saveBodyMetric('2026-11-20', 80);
    await saveBodyMetric('2026-11-27', 90); // mesure postérieure : ne doit pas servir
    const startedAt = new Date(2026, 10, 25, 18, 30).getTime();
    const draftSet = (fields: Partial<{ weightKg: number; addedWeightKg: number; reps: number; durationSec: number; rpe: number | null }>) => ({
      weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...fields,
    });
    const workout = await logPastWorkout(
      {
        startedAt,
        title: 'Rattrapage',
        templateId: null,
        entries: [
          { exerciseId: 'seed-bench-press', sets: [draftSet({ weightKg: 75, reps: 10, rpe: 8 }), draftSet({ weightKg: 75, reps: 9 })] },
          { exerciseId: 'seed-pull-up', sets: [draftSet({ reps: 8, addedWeightKg: 10, weightKg: 40 })] },
          { exerciseId: 'seed-dip', sets: [] }, // ignoré
        ],
      },
      new Date(2026, 10, 27, 12).getTime(),
    );
    expect(workout).toMatchObject({ startedAt, title: 'Rattrapage', templateId: null });
    expect(workout.endedAt).toBeGreaterThan(startedAt);
    expect(await getActiveWorkout()).toBeUndefined(); // séance terminée, pas en cours

    const sets = await getSetsForWorkout(workout.id);
    expect(sets).toHaveLength(3);
    expect(sets.every((s) => s.completed && (s.completedAt ?? 0) > startedAt)).toBe(true);
    expect(sets[0]).toMatchObject({ weightKg: 75, reps: 10, rpe: 8 });
    expect(sets[2]).toMatchObject({ weightKg: 0, addedWeightKg: 10, reps: 8, bodyweightKg: 80 }); // poids du 20/11
    expect((await getFinishedWorkouts()).map((w) => w.id)).toContain(workout.id);
    expect((await getExerciseHistory('seed-bench-press'))[0]?.workout.id).toBe(workout.id);
  });

  it('refuse une séance future ou vide', async () => {
    await syncSeedExercises();
    const now = new Date(2026, 10, 27, 12).getTime();
    const entries = [{ exerciseId: 'seed-dip', sets: [{ weightKg: 0, addedWeightKg: 0, reps: 10, durationSec: 0, distanceMeters: null, rpe: null }] }];
    await expect(logPastWorkout({ startedAt: now + 3_600_000, title: null, templateId: null, entries }, now)).rejects.toThrow(/futur/);
    await expect(logPastWorkout({ startedAt: now - 3_600_000, title: null, templateId: null, entries: [] }, now)).rejects.toThrow(/au moins une série/);
  });

  it('exporte le titre des séances (format 7) et accepte encore un fichier v6 signé', async () => {
    await syncSeedExercises();
    const entries = [{ exerciseId: 'seed-dip', sets: [{ weightKg: 0, addedWeightKg: 0, reps: 10, durationSec: 0, distanceMeters: null, rpe: null }] }];
    const workout = await logPastWorkout({ startedAt: Date.now() - 86_400_000, title: 'Au parc', templateId: null, entries });
    const file = JSON.parse(JSON.stringify(await exportAll()));
    expect(file.schemaVersion).toBe(18);
    expect(parseExportPayload(file).workouts.find((w) => w.id === workout.id)?.title).toBe('Au parc');

    const v6 = { ...file, schemaVersion: 6, workouts: file.workouts.map(({ title: _t, ...w }: Record<string, unknown>) => w) };
    v6.checksum = computeChecksum(v6);
    expect(parseExportPayload(v6).workouts.find((w) => w.id === workout.id)?.title).toBeNull();
  });
});

// ───────────────────────────── V7.1 : circuits ─────────────────────────────

describe('modèles en circuit', () => {
  const item = (exerciseId: string, circuit: boolean, restSec = 90) => ({
    exerciseId, sets: 3, repsMin: 10, repsMax: 15, durationSec: null, distanceMeters: null, restSec, circuit,
  });

  it('enchaîne les exercices sans repos, repos en fin de tour, jamais de lien après le dernier', async () => {
    await syncSeedExercises();
    const saved = await saveTemplate({
      name: 'Circuit poids du corps',
      environment: 'outdoor',
      estimatedMinutes: 25,
      items: [item('seed-push-up', true, 60), item('seed-air-squat', true, 60), item('seed-pull-up', true, 120)],
    });
    expect(saved.items.map((i) => [i.circuit ?? false, i.restSec])).toEqual([
      [true, 0],
      [true, 0],
      [false, 120], // dernier : pas de lien, repos de fin de tour conservé
    ]);
    expect(saved.environment).toBe('outdoor');
  });

  it('conserve les circuits à l export / import et les normalise', async () => {
    await syncSeedExercises();
    await saveTemplate({ name: 'Tour', environment: 'home', estimatedMinutes: 20, items: [item('seed-push-up', true), item('seed-crunch', false)] });
    const file = JSON.parse(JSON.stringify(await exportAll()));
    const parsed = parseExportPayload(file).templates.find((t) => t.name === 'Tour');
    expect(parsed?.items.map((i) => i.circuit ?? false)).toEqual([true, false]);

    const tampered = JSON.parse(JSON.stringify(file));
    const tour = tampered.templates.find((t: { name: string }) => t.name === 'Tour');
    tour.items[1].circuit = true; // lien sur le dernier exercice : ignoré
    tampered.checksum = computeChecksum(tampered);
    expect(parseExportPayload(tampered).templates.find((t) => t.name === 'Tour')?.items[1]?.circuit).toBeUndefined();
  });
});

// ───────────────────────────── V8.4 : muscles sollicités ─────────────────────────────

describe('muscles sollicités (v8.4)', () => {
  const seed = (id: string) => SEED_EXERCISES.find((e) => e.id === `seed-${id}`)!;
  const draftSet = (o: Partial<{ weightKg: number; reps: number }>) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });

  it('le rowing barre sollicite bien les avant-bras', () => {
    expect(seed('barbell-row').muscles).toContain('forearms');
    expect(seed('barbell-row').muscles[0]).toBe('lats'); // V9.1 : grand dorsal principal
  });

  it('les tirages et la préhension forte sollicitent les avant-bras', () => {
    for (const id of ['barbell-row', 'lat-pulldown', 'cable-row', 'seated-row', 'pull-up', 'deadlift', 'romanian-deadlift', 'shrug', 'hammer-curl', 'db-curl', 'barbell-curl', 'cable-curl']) {
      expect(seed(id).muscles, id).toContain('forearms');
    }
  });

  it('chaque exercice a un mapping anatomique valide et sans doublon', () => {
    for (const e of SEED_EXERCISES) {
      expect(e.muscles.length, e.id).toBeGreaterThan(0);
      expect(new Set(e.muscles).size, e.id).toBe(e.muscles.length);
      for (const m of e.muscles) expect(MUSCLE_GROUPS, `${e.id} : ${m}`).toContain(m);
    }
  });

  it('ajouter un muscle à un exercice de la séance met à jour sa fatigue 72 h', async () => {
    await syncSeedExercises();
    const now = Date.now();
    const workout = await logPastWorkout({
      startedAt: now - 2 * 3_600_000,
      title: null,
      templateId: null,
      entries: [{ exerciseId: 'seed-bench-press', sets: [draftSet({ weightKg: 80, reps: 8 }), draftSet({ weightKg: 80, reps: 8 })] }],
    });
    expect((await getMuscleFatigue(now)).forearms.percent).toBe(0);

    await setWorkoutExerciseMuscles(workout.id, 'seed-bench-press', ['chest_mid', 'triceps_lateral', 'deltoid_anterior', 'forearms']);
    const fatigue = await getMuscleFatigue(now);
    expect(fatigue.forearms.percent).toBeGreaterThan(0);
    expect(fatigue.forearms.lastExerciseId).toBe('seed-bench-press');
    // Réglage propre à la séance : la bibliothèque n'a pas changé.
    expect((await db.exercises.get('seed-bench-press'))?.muscles).not.toContain('forearms');
    expect(await getWorkoutExerciseMuscles(workout.id, 'seed-bench-press')).toMatchObject({ overridden: true, muscles: ['chest_mid', 'triceps_lateral', 'deltoid_anterior', 'forearms'] });

    // Retirer un muscle fonctionne aussi ; revenir au défaut supprime l'ajustement.
    await setWorkoutExerciseMuscles(workout.id, 'seed-bench-press', ['chest_mid']);
    expect((await getMuscleFatigue(now)).triceps_lateral.percent).toBe(0);
    await setWorkoutExerciseMuscles(workout.id, 'seed-bench-press', seed('bench-press').muscles);
    expect((await db.workouts.get(workout.id))?.muscleOverrides).toBeUndefined();
    await expect(setWorkoutExerciseMuscles(workout.id, 'seed-bench-press', [])).rejects.toThrow(/au moins un muscle/);
  });

  it('« Mémoriser » change le défaut de l’exercice, préservé par la bibliothèque', async () => {
    await syncSeedExercises();
    const workout = await logPastWorkout({ startedAt: Date.now() - 3_600_000, title: null, templateId: null, entries: [{ exerciseId: 'seed-leg-press', sets: [draftSet({ weightKg: 100, reps: 10 })] }] });
    await setWorkoutExerciseMuscles(workout.id, 'seed-leg-press', ['quads', 'glutes', 'calves'], { remember: true });
    expect(await db.exercises.get('seed-leg-press')).toMatchObject({ muscles: ['quads', 'glutes', 'calves'], musclesCustomized: true });
    expect((await db.workouts.get(workout.id))?.muscleOverrides).toBeUndefined(); // identique au nouveau défaut
    await syncSeedExercises();
    expect((await db.exercises.get('seed-leg-press'))?.muscles).toEqual(['quads', 'glutes', 'calves']);
  });

  it('modifier une séance du Carnet garde ses muscles ajustés', async () => {
    await syncSeedExercises();
    const workout = await logPastWorkout({
      startedAt: new Date(2026, 10, 20, 18).getTime(),
      title: null,
      templateId: null,
      entries: [
        { exerciseId: 'seed-bench-press', sets: [draftSet({ weightKg: 80, reps: 8 })] },
        { exerciseId: 'seed-dip', sets: [draftSet({ reps: 10 })] },
      ],
    });
    await setWorkoutExerciseMuscles(workout.id, 'seed-bench-press', ['chest_mid', 'forearms']);
    await setWorkoutExerciseMuscles(workout.id, 'seed-dip', ['triceps_lateral', 'chest_mid']);
    const draft = (await getWorkoutDraft(workout.id))!;
    await updatePastWorkout(workout.id, { ...draft, entries: draft.entries.filter((e) => e.exerciseId === 'seed-bench-press') });
    expect((await db.workouts.get(workout.id))?.muscleOverrides).toEqual({ 'seed-bench-press': { chest_mid: 'primary', forearms: 'secondary' } });
  });

  it('exporte et restaure les muscles ajustés (format 10)', async () => {
    await syncSeedExercises();
    const workout = await logPastWorkout({ startedAt: Date.now() - 3_600_000, title: null, templateId: null, entries: [{ exerciseId: 'seed-barbell-row', sets: [draftSet({ weightKg: 60, reps: 10 })] }] });
    await setWorkoutExerciseMuscles(workout.id, 'seed-barbell-row', ['traps_mid_rhomboids', 'lats', 'forearms']);
    await setWorkoutExerciseMuscles(workout.id, 'seed-barbell-row', ['traps_mid_rhomboids', 'forearms'], { remember: false });
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(18);
    const json = JSON.stringify(exported);
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(parseExportPayload(JSON.parse(json)));
    expect((await db.workouts.get(workout.id))?.muscleOverrides).toEqual({ 'seed-barbell-row': { traps_mid_rhomboids: 'primary', forearms: 'secondary' } });
  });
});

// ───────────────────────────── V9 : sensations, bilans & questions ─────────────────────────────

describe('copilote sensations & bilans (v9)', () => {
  const draftSet = (o: Partial<{ weightKg: number; reps: number; addedWeightKg: number }>) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });

  it('comprend un bilan : note, RPE estimé, muscle en crampe, note technique', () => {
    const review = parseSensations("J'étais mort, crampes aux avant-bras, impossible de tenir l'haltère au curl marteau", SEED_EXERCISES)!;
    expect(review.suggestedRpe).toBe(9);
    expect(review.extraMuscles).toEqual(['forearms']);
    expect(review.exerciseNotes).toEqual([{ exerciseId: 'seed-hammer-curl', note: "Impossible de tenir l'haltère au curl marteau" }]);
    expect(review.note).toBe("J'étais mort. Crampes aux avant-bras. Impossible de tenir l'haltère au curl marteau.");
  });

  it('estime la difficulté ressentie, du plus facile au plus dur', () => {
    expect(parseSensations('Séance facile, bonne énergie', SEED_EXERCISES)).toMatchObject({ suggestedRpe: 5, extraMuscles: [], exerciseNotes: [] });
    expect(estimateRpe('très facile aujourd’hui')).toBe(4);
    expect(estimateRpe('un peu fatigué')).toBe(7);
    expect(estimateRpe('pas facile du tout')).toBe(8);
    expect(estimateRpe('3x10 développé couché')).toBeNull();
    expect(parseSensations('3x10 développé couché 75kg', SEED_EXERCISES)).toBeNull();
  });

  it('sépare séries et sensations dans la même phrase (hors ligne)', () => {
    const result = interpretLocalFull('3x10 curl marteau 14kg, crampes aux avant-bras, mal aux biceps', SEED_EXERCISES);
    expect(result.error).toBeNull();
    expect(result.actions).toEqual([{ kind: 'add-sets', exerciseId: 'seed-hammer-curl', sets: Array(3).fill(draftSet({ weightKg: 14, reps: 10 })) }]);
    expect(result.review?.extraMuscles).toEqual(['forearms', 'biceps']);
    // Un bilan seul est compris, sans erreur « séries manquantes ».
    const only = interpretLocalFull('Très fatigué, les ischios brûlent', SEED_EXERCISES);
    expect(only).toMatchObject({ actions: [], error: null, question: null });
    expect(only.review).toMatchObject({ suggestedRpe: 7, extraMuscles: ['hamstrings'] });
  });

  it('reconnaît les questions du mode Question', () => {
    expect(detectQuestion('Quels muscles sont encore fatigués ?', SEED_EXERCISES)).toEqual({ intent: 'fatigue', exerciseId: null, muscle: null });
    expect(detectQuestion('Combien de séances j’ai faites cette semaine ?', SEED_EXERCISES)).toMatchObject({ intent: 'sessions-week' });
    expect(detectQuestion('Quel était mon dernier poids au rowing barre ?', SEED_EXERCISES)).toEqual({ intent: 'last-performance', exerciseId: 'seed-barbell-row', muscle: null });
    expect(detectQuestion('Mon record au développé couché ?', SEED_EXERCISES)).toMatchObject({ intent: 'personal-record', exerciseId: 'seed-bench-press' });
    expect(detectQuestion('Est-ce que mes biceps sont récupérés ?', SEED_EXERCISES)).toMatchObject({ intent: 'fatigue', muscle: 'biceps' });
    expect(detectQuestion('3x10 rowing barre 60kg', SEED_EXERCISES)).toBeNull();
    // Une question n'est jamais lue comme un bilan (« fatigués »).
    expect(interpretLocalFull('Quels muscles sont encore fatigués ?', SEED_EXERCISES)).toMatchObject({ review: null, actions: [], question: { intent: 'fatigue' } });
  });

  it('répond localement, en lecture seule, à partir des données de l’appareil', async () => {
    await syncSeedExercises();
    const NOW = new Date(2026, 10, 25, 12).getTime(); // mercredi
    await logPastWorkout({
      startedAt: new Date(2026, 10, 24, 18).getTime(),
      title: 'Dos',
      templateId: null,
      entries: [
        { exerciseId: 'seed-barbell-row', sets: [draftSet({ weightKg: 60, reps: 10 }), draftSet({ weightKg: 62.5, reps: 8 })] },
        { exerciseId: 'seed-bench-press', sets: [draftSet({ weightKg: 80, reps: 8 })] },
      ],
    });
    const before = await db.workouts.count();
    const last = await answerQuestion({ intent: 'last-performance', exerciseId: 'seed-barbell-row', muscle: null }, copilotReadonlyAdapter, NOW);
    expect(last.title).toBe('Rowing barre : 62,5 kg');
    expect(last.lines[0]).toContain('60 kg × 10 · 62,5 kg × 8');
    expect((await answerQuestion({ intent: 'sessions-week', exerciseId: null, muscle: null }, copilotReadonlyAdapter, NOW)).title).toBe('1 séance cette semaine');
    expect((await answerQuestion({ intent: 'fatigue', exerciseId: null, muscle: 'chest_mid' }, copilotReadonlyAdapter, NOW)).title).toMatch(/^Pectoraux : jusqu'à \d+ %$/);
    expect((await answerQuestion({ intent: 'unknown', exerciseId: null, muscle: null }, copilotReadonlyAdapter, NOW)).title).toBe('Question non reconnue');
    expect(await db.workouts.count()).toBe(before); // rien n'est écrit
  });

  it('valide le bilan renvoyé par Gemini (muscles, RPE, exercices bornés)', () => {
    const parsed = parseGeminiActions(
      {
        actions: [],
        mode: 'log',
        review: {
          sessionNote: '  Séance très dure. Crampes aux avant-bras.  ',
          suggestedRpe: 12,
          extraFatiguedMuscles: ['forearms', 'cou', 'forearms'],
          exerciseNotes: [
            { exerciseId: 'seed-hammer-curl', note: 'Prise qui lâche' },
            { exerciseId: 'seed-inconnu', note: 'x' },
          ],
        },
      },
      SEED_EXERCISES,
      Date.now(),
    );
    expect(parsed.error).toBeNull();
    expect(parsed.review).toEqual({
      note: 'Séance très dure. Crampes aux avant-bras.',
      suggestedRpe: 10,
      extraMuscles: ['forearms'],
      exerciseNotes: [{ exerciseId: 'seed-hammer-curl', note: 'Prise qui lâche' }],
    });
    const question = parseGeminiActions({ actions: [], mode: 'question', question: { intent: 'last-performance', exerciseId: 'seed-barbell-row', muscle: null } }, SEED_EXERCISES, Date.now());
    expect(question).toMatchObject({ error: null, actions: [], question: { intent: 'last-performance', exerciseId: 'seed-barbell-row' } });
  });

  it('enregistre le bilan validé : note, RPE, muscles 72 h, note technique', async () => {
    await syncSeedExercises();
    const now = Date.now();
    const workout = await logPastWorkout({
      startedAt: now - 2 * 3_600_000,
      title: null,
      templateId: null,
      entries: [
        { exerciseId: 'seed-bench-press', sets: [draftSet({ weightKg: 80, reps: 8 })] },
        { exerciseId: 'seed-dip', sets: [draftSet({ reps: 10 })] },
      ],
    });
    expect((await getMuscleFatigue(now)).forearms.percent).toBe(0);
    await db.exercisePrefs.put({ exerciseId: 'seed-bench-press', note: 'Banc cran 4', restSec: null, updatedAt: 0 });
    const { musclesUpdated } = await applySessionReview(workout.id, {
      note: 'Séance dure. Crampes aux avant-bras.',
      rpe: 9,
      extraMuscles: ['forearms'],
      exerciseNotes: [{ exerciseId: 'seed-bench-press', note: 'Poignets douloureux' }],
    });
    expect(musclesUpdated).toBe(2);
    const saved = await db.workouts.get(workout.id);
    expect(saved).toMatchObject({ sessionNote: 'Séance dure. Crampes aux avant-bras.', sessionRpe: 9 });
    expect(saved?.muscleOverrides?.['seed-dip']).toMatchObject({ forearms: 'secondary' });
    expect((await getMuscleFatigue(now)).forearms.percent).toBeGreaterThan(0);
    expect((await db.exercisePrefs.get('seed-bench-press'))?.note).toBe('Banc cran 4 · Poignets douloureux');

    // Un second bilan complète la note sans l'écraser.
    await applySessionReview(workout.id, { note: 'Bonne récupération le soir.', rpe: null, extraMuscles: [], exerciseNotes: [] });
    expect((await db.workouts.get(workout.id))?.sessionNote).toBe('Séance dure. Crampes aux avant-bras.\nBonne récupération le soir.');
    expect((await db.workouts.get(workout.id))?.sessionRpe).toBe(9);
  });

  it('garde le bilan d’une séance en cours, et le RPE estimé à la fin', async () => {
    await syncSeedExercises();
    const active = await startWorkout();
    await applySessionReview(active.id, { note: 'Pas de séries, juste le ressenti.', rpe: 7, extraMuscles: [], exerciseNotes: [] });
    expect(await finishWorkout(active.id)).toBe('saved'); // une séance avec bilan n'est pas jetée
    expect((await db.workouts.get(active.id))?.sessionRpe).toBe(7);
    const empty = await startWorkout();
    expect(await finishWorkout(empty.id)).toBe('discarded');
  });

  it('crée une séance du jour pour un bilan, et la note se modifie à la main', async () => {
    const workout = await createReviewWorkout(Date.now() - 60_000);
    expect(workout).toMatchObject({ title: 'Bilan du jour', templateId: null });
    expect((await getFinishedWorkouts()).map((w) => w.id)).toContain(workout.id);
    await setWorkoutNote(workout.id, '  Jambes lourdes après le vélo.  ');
    expect((await db.workouts.get(workout.id))?.sessionNote).toBe('Jambes lourdes après le vélo.');
    await setWorkoutNote(workout.id, '   ');
    expect((await db.workouts.get(workout.id))?.sessionNote).toBeUndefined();
    await expect(setWorkoutNote('inconnue', 'x')).rejects.toThrow(/introuvable/);
  });

  it('conserve la note quand on modifie la séance, et l’exporte (format 11)', async () => {
    await syncSeedExercises();
    const workout = await logPastWorkout({ startedAt: new Date(2026, 10, 20, 18).getTime(), title: null, templateId: null, entries: [{ exerciseId: 'seed-bench-press', sets: [draftSet({ weightKg: 80, reps: 8 })] }] });
    await setWorkoutNote(workout.id, 'Épaule droite sensible.');
    await updatePastWorkout(workout.id, (await getWorkoutDraft(workout.id))!);
    expect((await db.workouts.get(workout.id))?.sessionNote).toBe('Épaule droite sensible.');
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(18);
    const json = JSON.stringify(exported);
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(parseExportPayload(JSON.parse(json)));
    expect((await db.workouts.get(workout.id))?.sessionNote).toBe('Épaule droite sensible.');
  });

  it('affiche la note de bilan dans le Carnet (aperçu et détail modifiable)', async () => {
    expect(noteExcerpt('Séance dure.\nCrampes aux avant-bras.')).toBe('Séance dure. Crampes aux avant-bras.');
    expect(noteExcerpt('a'.repeat(120), 20)).toBe(`${'a'.repeat(19)}…`);
    expect(noteExcerpt('   ')).toBeNull();
    expect(noteExcerpt(undefined)).toBeNull();
    const view = (await import('../views/HistoryView.tsx?raw')).default as string;
    expect(view).toContain('noteExcerpt(workout.sessionNote)');
    expect(view).toContain('<SessionNote workoutId={workout.id} note={workout.sessionNote ?? null} />');
    expect(view).toContain('Modifier la note');
    expect(view).toContain('setWorkoutNote(workoutId, draft)');
  });

  it('copilote : les nouveaux modules restent en lecture seule et hors réseau', () => {
    const files = import.meta.glob(['../copilot/answers.ts', '../copilot/questions.ts', '../copilot/sensations.ts', '../copilot/understand.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    expect(Object.keys(files)).toHaveLength(4);
    for (const [file, code] of Object.entries(files)) {
      expect(code, file).not.toMatch(/from\s+['"][^'"]*db\//);
      expect(code, file).not.toMatch(/from\s+['"]dexie/);
      expect(code, file).not.toMatch(/\bfetch\s*\(/);
    }
    expect(files['../copilot/answers.ts']).toMatch(/from '\.\/readonly-adapter'/);
  });
});

// ───────────────────────────── V9.1 : 3 niveaux, Gemini dynamique, séances sur mesure ─────────────────────────────

describe('hiérarchie musculaire à 3 niveaux (v9.1)', () => {
  const draftSet = (o: Partial<{ weightKg: number; reps: number; addedWeightKg: number }>) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });
  const seed = (id: string) => SEED_EXERCISES.find((e) => e.id === `seed-${id}`)!;

  it('pondère principal 100 %, secondaire 50 %, stabilisateur 22 %', () => {
    expect(MUSCLE_ROLE_WEIGHTS).toEqual({ primary: 1, secondary: 0.5, tertiary: 0.22 });
    expect(TERTIARY_WEIGHT).toBe(0.22);
    expect(rolesOf(seed('barbell-row'))).toEqual({ lats: 'primary', traps_mid_rhomboids: 'secondary', biceps: 'secondary', deltoid_posterior: 'secondary', forearms: 'tertiary' });
    expect(muscleWeights(seed('barbell-row')).get('forearms')).toBe(0.22);
    // Préhension en stabilisateur sur les tirages et les curls ; isolation directe : principal.
    for (const id of ['lat-pulldown', 'seated-row', 'cable-row', 'pull-up', 'deadlift', 'romanian-deadlift', 'shrug', 'db-curl', 'barbell-curl', 'cable-curl']) {
      expect(rolesOf(seed(id)).forearms, id).toBe('tertiary');
    }
    expect(rolesOf(seed('wrist-curl')).forearms).toBe('primary');
    // Ancien format (liste) : 1er principal, suivants secondaires.
    expect(normalizeRoles(['chest', 'triceps'])).toEqual({ chest_mid: 'primary', triceps_lateral: 'secondary' });
    expect(normalizeRoles({ forearms: 'tertiary' })).toEqual({ forearms: 'primary' }); // toujours un principal
    expect(normalizeRoles({ cou: 'primary' })).toBeNull();
  });

  it('une séance dos / bras complète place les avant-bras vers 45–55 %, sans saturer', async () => {
    await syncSeedExercises();
    const now = Date.now();
    await logPastWorkout({
      startedAt: now - 3_600_000,
      title: 'Dos & bras',
      templateId: null,
      entries: [
        { exerciseId: 'seed-barbell-row', sets: Array(4).fill(draftSet({ weightKg: 60, reps: 10 })) },
        { exerciseId: 'seed-lat-pulldown', sets: Array(4).fill(draftSet({ weightKg: 50, reps: 10 })) },
        { exerciseId: 'seed-pull-up', sets: Array(3).fill(draftSet({ reps: 8 })) },
        { exerciseId: 'seed-barbell-curl', sets: Array(3).fill(draftSet({ weightKg: 30, reps: 10 })) },
      ],
    });
    const fatigue = await getMuscleFatigue(now);
    expect(fatigue.forearms.percent).toBeGreaterThanOrEqual(45);
    expect(fatigue.forearms.percent).toBeLessThanOrEqual(55);
    expect(fatigue.forearms.status).not.toBe('high');
    expect(fatigue.lats.percent).toBeGreaterThan(fatigue.forearms.percent);
  });

  it('le menu « = » fait tourner les niveaux et enregistre des rôles par séance', async () => {
    expect([undefined, 'tertiary', 'secondary', 'primary'].map((r) => nextRole(r as never))).toEqual(['tertiary', 'secondary', 'primary', undefined]);
    await syncSeedExercises();
    const now = Date.now();
    const workout = await logPastWorkout({ startedAt: now - 3_600_000, title: null, templateId: null, entries: [{ exerciseId: 'seed-bench-press', sets: [draftSet({ weightKg: 80, reps: 8 })] }] });
    await setWorkoutExerciseMuscles(workout.id, 'seed-bench-press', { chest_mid: 'primary', triceps_lateral: 'secondary', forearms: 'tertiary' });
    expect(await getWorkoutExerciseMuscles(workout.id, 'seed-bench-press')).toMatchObject({
      overridden: true,
      roles: { chest_mid: 'primary', triceps_lateral: 'secondary', forearms: 'tertiary' },
      muscles: ['chest_mid', 'triceps_lateral', 'forearms'],
    });
    const f = await getMuscleFatigue(now);
    expect(f.forearms.percent).toBeGreaterThan(0);
    expect(f.forearms.percent).toBeLessThan(f.triceps_lateral.percent);
    await expect(setWorkoutExerciseMuscles(workout.id, 'seed-bench-press', { triceps_lateral: 'secondary' })).rejects.toThrow(/principal/);
    await setWorkoutExerciseMuscles(workout.id, 'seed-bench-press', { chest_mid: 'primary', deltoid_anterior: 'tertiary' }, { remember: true });
    expect(await db.exercises.get('seed-bench-press')).toMatchObject({ muscleRoles: { chest_mid: 'primary', deltoid_anterior: 'tertiary' }, musclesCustomized: true });
  });

  it('migre les muscles ajustés de la v8.4 (listes) vers des rôles', async () => {
    const name = `tracklab-v91-${crypto.randomUUID()}`;
    const legacy = new Dexie(name);
    legacy.version(7).stores({
      exercises: 'id, name, category, *muscles',
      workouts: 'id, startedAt',
      sets: 'id, workoutId, exerciseId, completedAt',
      settings: 'key',
      bodyMetrics: 'id, &date',
      templates: 'id, environment',
      routes: 'id, createdAt, kind',
      exercisePrefs: 'exerciseId',
    });
    await legacy.open();
    await legacy.table('workouts').put({ id: 'w', startedAt: 1, endedAt: 2, templateId: null, title: null, sessionRpe: null, muscleOverrides: { 'seed-bench-press': ['chest', 'forearms'] } });
    legacy.close();
    const upgraded = new TrackLabDB(name);
    await upgraded.open();
    expect(upgraded.verno).toBe(9);
    expect((await upgraded.workouts.get('w'))?.muscleOverrides).toEqual({ 'seed-bench-press': { chest_mid: 'primary', forearms: 'secondary' } });
    upgraded.close();
  });
});

describe('Gemini : modèle le plus récent et routage des ressentis (v9.1)', () => {
  const listing = {
    models: [
      { name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
      { name: 'models/gemini-3.0-flash-preview', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-1.5-flash', supportedGenerationMethods: ['countTokens'] },
    ],
  };
  const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });

  it('choisit le flash le plus récent compatible generateContent, sans nom figé', () => {
    expect(pickFlashModels(listing)).toEqual(['gemini-3.0-flash-preview', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash']);
    expect(pickFlashModels(null)).toEqual([]);
    const source = import.meta.glob('../copilot/gemini-parser.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.values(source)[0]).not.toMatch(/['"]gemini-\d/); // aucun modèle écrit en dur
  });

  it('lit la liste des modèles avec la clé dans l’en-tête, jamais dans l’URL', async () => {
    const calls: Array<[string, RequestInit]> = [];
    const result = await fetchGeminiModels({ apiKey: 'AIzaTEST', fetchImpl: (url, init) => (calls.push([url, init]), ok(listing)) });
    expect(result).toMatchObject({ ok: true });
    expect(calls[0]![0]).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000');
    expect(calls[0]![0]).not.toMatch(/key=/);
    expect((calls[0]![1].headers as Record<string, string>)['x-goog-api-key']).toBe('AIzaTEST');
  });

  it('garde la liste 24 h en cache et place le modèle choisi en premier', async () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    (globalThis as { window?: unknown }).window ??= { dispatchEvent: () => true };
    try {
      let calls = 0;
      const fetchImpl = () => (calls++, ok(listing));
      const t0 = 1_000_000;
      expect(await resolveGeminiModels({ apiKey: 'AIzaX', online: true, preferred: AUTO_MODEL, now: t0, fetchImpl })).toEqual(pickFlashModels(listing));
      await resolveGeminiModels({ apiKey: 'AIzaX', online: true, preferred: AUTO_MODEL, now: t0 + 3_600_000, fetchImpl });
      expect(calls).toBe(1); // cache valide
      await resolveGeminiModels({ apiKey: 'AIzaX', online: true, preferred: AUTO_MODEL, now: t0 + 25 * 3_600_000, fetchImpl });
      expect(calls).toBe(2); // plus de 24 h : relu
      expect(await resolveGeminiModels({ apiKey: 'AIzaX', online: false, preferred: AUTO_MODEL, now: t0 + 60 * 3_600_000, fetchImpl })).toHaveLength(4); // hors ligne : liste périmée
      expect(orderModels(['a-flash', 'b-flash'], 'gemini-x-flash')[0]).toBe('gemini-x-flash');
      saveModelCache([]);
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it('passe au modèle suivant en cas d’indisponibilité ou de quota', async () => {
    const tried: string[] = [];
    const reply = { candidates: [{ content: { parts: [{ text: '```json\n{"actions":[],"mode":"log","review":{"sessionNote":"Séance correcte.","suggestedRpe":6}}\n```' }] } }] };
    const result = await interpretCommand('Ressenti sur la séance : correcte, sans plus', {
      apiKey: 'AIzaTEST',
      online: true,
      models: ['modele-a-flash', 'modele-b-flash'],
      exercises: SEED_EXERCISES,
      fetchImpl: (url) => {
        tried.push(url);
        return url.includes('modele-a') ? Promise.resolve({ ok: false, status: 429, json: () => Promise.resolve({}) }) : ok(reply);
      },
    });
    expect(tried.map((u) => /models\/([^:]+)/.exec(u)![1])).toEqual(['modele-a-flash', 'modele-b-flash']);
    expect(result).toMatchObject({ source: 'gemini', model: 'modele-b-flash', review: { note: 'Séance correcte.', suggestedRpe: 6 } });
  });

  it('extrait le JSON même dans un bloc Markdown ou avec du texte autour', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Voici : {"a":{"b":2}} merci')).toEqual({ a: { b: 2 } });
    expect(extractJson('pas de json')).toBeNull();
  });

  it('comprend une phrase « ressenti sur la séance… » sans exercice ni chiffre (hors ligne)', () => {
    const result = interpretLocalFull('Ressenti sur la séance : bonne séance mais épaules un peu raides', SEED_EXERCISES);
    expect(result.error).toBeNull();
    expect(result.actions).toEqual([]);
    expect(result.review?.note).toBe('Bonne séance. Épaules un peu raides.');
    expect(result.review?.extraMuscles).toEqual(['deltoid_anterior', 'deltoid_lateral', 'deltoid_posterior']);
    const feeling = interpretLocalFull('Je me suis senti lourd aujourd’hui', SEED_EXERCISES);
    expect(feeling.review?.note).toBe('Je me suis senti lourd aujourd’hui.');
    expect(interpretLocalFull('Bilan', SEED_EXERCISES).review).toBeNull(); // rien à retenir
  });
});

describe('séance sur mesure : create_workout (v9.1)', () => {
  const draftSet = (o: Partial<{ weightKg: number; reps: number; addedWeightKg: number }>) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });

  it('comprend la demande : muscles visés et muscles à ménager', () => {
    const request = detectWorkoutRequest("Crée-moi une séance dos, arrière d'épaule et biceps en ménageant mes avant-bras")!;
    expect(new Set(request.targetMuscles)).toEqual(new Set(['traps_mid_rhomboids', 'lats', 'deltoid_posterior', 'biceps']));
    expect(request.avoidMuscles).toEqual(['forearms']);
    expect(detectWorkoutRequest('Propose une séance jambes à la maison, 4 exercices')).toMatchObject({ environment: 'home', exerciseCount: 4 });
    expect(detectWorkoutRequest('3x10 rowing barre 60kg')).toBeNull();
    expect(interpretLocalFull('Prépare-moi un entraînement haut du corps', SEED_EXERCISES).workoutRequest).toMatchObject({ targetMuscles: expect.arrayContaining(['chest_mid', 'lats']) });
  });

  it('prépare la séance sur l’appareil avec les poids habituels du Carnet', async () => {
    await syncSeedExercises();
    const NOW = new Date(2026, 10, 27, 10).getTime();
    await logPastWorkout({
      startedAt: new Date(2026, 10, 18, 18).getTime(),
      title: null,
      templateId: null,
      entries: [
        { exerciseId: 'seed-lat-pulldown', sets: [draftSet({ weightKg: 55, reps: 10 }), draftSet({ weightKg: 57.5, reps: 8 })] },
        { exerciseId: 'seed-pull-up', sets: [draftSet({ addedWeightKg: 10, reps: 6 })] },
      ],
    });
    const before = await db.workouts.count();
    const request = detectWorkoutRequest("Crée-moi une séance dos, arrière d'épaule et biceps en ménageant mes avant-bras")!;
    const plan = (await planWorkout(request, copilotReadonlyAdapter, NOW))!;
    expect(plan.name).toMatch(/^Séance /);
    expect(plan.items.length).toBeGreaterThanOrEqual(4);
    expect(plan.items.length).toBeLessThanOrEqual(6);
    const byId = new Map(SEED_EXERCISES.map((e) => [e.id, e]));
    for (const item of plan.items) {
      const roles = rolesOf(byId.get(item.exerciseId)!);
      // Chaque exercice charge un muscle visé ; les avant-bras ne sont jamais principaux ni secondaires.
      expect(request.targetMuscles.some((t) => roles[t] === 'primary' || roles[t] === 'secondary'), item.exerciseId).toBe(true);
      expect(['primary', 'secondary']).not.toContain(roles.forearms);
    }
    // Couverture : un exercice principal pour chaque muscle visé.
    for (const t of request.targetMuscles) expect(plan.items.some((i) => rolesOf(byId.get(i.exerciseId)!)[t] === 'primary'), t).toBe(true);
    // Poids habituels repris du Carnet.
    const pulldown = plan.items.find((i) => i.exerciseId === 'seed-lat-pulldown');
    if (pulldown) expect(pulldown.weightKg).toBe(57.5);
    const pullUp = plan.items.find((i) => i.exerciseId === 'seed-pull-up');
    if (pullUp) expect(pullUp.addedWeightKg).toBe(10);
    expect(plan.items.some((i) => i.weightKg !== null || i.addedWeightKg !== null)).toBe(true);
    expect(plan.notes.join(' ')).toMatch(/Avant-bras & poigne ménagés/);
    expect(await db.workouts.count()).toBe(before); // rien n'est écrit sans validation
  });

  it('écarte un muscle visé trop fatigué en principal et retire une série au-delà de 60 %', async () => {
    await syncSeedExercises();
    const now = Date.now();
    await logPastWorkout({
      startedAt: now - 2 * 3_600_000,
      title: null,
      templateId: null,
      entries: [{ exerciseId: 'seed-barbell-curl', sets: Array(8).fill(draftSet({ weightKg: 35, reps: 10 })) }],
    });
    expect((await getMuscleFatigue(now)).biceps.percent).toBeGreaterThanOrEqual(80);
    const plan = (await planWorkout({ targetMuscles: ['biceps', 'lats'], avoidMuscles: [], exerciseIds: [], environment: null, exerciseCount: 4 }, copilotReadonlyAdapter, now))!;
    const byId = new Map(SEED_EXERCISES.map((e) => [e.id, e]));
    expect(plan.items.every((i) => rolesOf(byId.get(i.exerciseId)!).biceps !== 'primary')).toBe(true);
    expect(plan.notes.join(' ')).toMatch(/Biceps & brachial trop fatigués \(\d+ %\)/);
  });

  it('valide la demande renvoyée par Gemini (muscles fermés, exercices connus)', () => {
    const parsed = parseGeminiActions(
      {
        actions: [],
        mode: 'create_workout',
        workoutRequest: {
          targetMuscles: ['lats', 'biceps', 'cou'],
          avoidMuscles: ['forearms'],
          exerciseIds: ['seed-lat-pulldown', 'seed-inconnu', 'seed-cable-row'],
          environment: 'gym',
          exerciseCount: 12,
        },
      },
      SEED_EXERCISES,
      Date.now(),
    );
    expect(parsed).toMatchObject({ error: null, actions: [], review: null });
    expect(parsed.workoutRequest).toEqual({
      targetMuscles: ['lats', 'biceps'],
      avoidMuscles: ['forearms'],
      exerciseIds: ['seed-lat-pulldown', 'seed-cable-row'],
      environment: 'gym',
      exerciseCount: 8,
    });
  });

  it('copilote : planner et détection restent en lecture seule et hors réseau', () => {
    const files = import.meta.glob(['../copilot/planner.ts', '../copilot/workoutRequest.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(files)).toHaveLength(2);
    for (const [file, code] of Object.entries(files)) {
      expect(code, file).not.toMatch(/from\s+['"][^'"]*db\//);
      expect(code, file).not.toMatch(/\bfetch\s*\(/);
    }
    expect(files['../copilot/planner.ts']).toMatch(/from '\.\/readonly-adapter'/);
  });
});

// ───────────────────────────── V10 : mains libres, réflexion minimale, mémoire de discussion ─────────────────────────────

describe('copilote V10 : réflexion minimale et mémoire de discussion', () => {
  const draftSet = (o: Partial<{ weightKg: number; reps: number; addedWeightKg: number }>) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });
  const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  const reply = (json: unknown) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] } }] });

  it('règle la réflexion au minimum (thinkingBudget 0) et la température à 0,2', () => {
    const { init } = buildGeminiRequest('bilan', { apiKey: 'AIzaTEST', model: 'modele-flash', exercises: SEED_EXERCISES, now: Date.now() });
    const body = JSON.parse(init.body as string);
    expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', temperature: 0.2, thinkingConfig: { thinkingBudget: 0 } });
    expect(FAST_THINKING).toEqual({ thinkingBudget: 0 });
    const without = JSON.parse(buildGeminiRequest('bilan', { apiKey: 'AIzaTEST', model: 'modele-flash', exercises: SEED_EXERCISES, now: Date.now(), thinking: false }).init.body as string);
    expect(without.generationConfig.thinkingConfig).toBeUndefined();
  });

  it('renvoie la requête sans thinkingConfig si le modèle le refuse (pas d’erreur 400 visible)', async () => {
    const bodies: Array<Record<string, any>> = [];
    const result = await interpretCommand('Ressenti : séance correcte', {
      apiKey: 'AIzaTEST',
      online: true,
      models: ['modele-ancien-flash'],
      exercises: SEED_EXERCISES,
      fetchImpl: (_url, init) => {
        const body = JSON.parse(init.body as string);
        bodies.push(body);
        return body.generationConfig.thinkingConfig
          ? Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({ error: { message: 'Thinking is not supported for this model.' } }) })
          : ok(reply({ actions: [], mode: 'log', review: { sessionNote: 'Séance correcte.' } }));
      },
    });
    expect(bodies).toHaveLength(2);
    expect(bodies[1]!.generationConfig.thinkingConfig).toBeUndefined();
    expect(result).toMatchObject({ source: 'gemini', model: 'modele-ancien-flash', error: null, review: { note: 'Séance correcte.' } });
  });

  it('affine une séance au second tour grâce à conversationHistory (Gemini)', async () => {
    clearConversation();
    const first = { mode: 'create_workout', actions: [], workoutRequest: { targetMuscles: ['lats', 'biceps'], avoidMuscles: [], exerciseIds: ['seed-lat-pulldown'], environment: 'gym', exerciseCount: 5 } };
    addExchange('Crée une séance dos et biceps', JSON.stringify(first), null);
    const bodies: Array<Record<string, any>> = [];
    const second = { mode: 'create_workout', actions: [], workoutRequest: { targetMuscles: ['lats', 'biceps'], avoidMuscles: [], exerciseIds: ['seed-pull-up'], environment: 'home', exerciseCount: 4 } };
    const result = await interpretCommand('Plutôt à la maison, 4 exercices', {
      apiKey: 'AIzaTEST',
      online: true,
      models: ['modele-flash'],
      exercises: SEED_EXERCISES,
      history: getConversation().turns,
      fetchImpl: (_url, init) => (bodies.push(JSON.parse(init.body as string)), ok(reply(second))),
    });
    // Le tour précédent part avec la nouvelle phrase, dans l'ordre.
    expect(bodies[0]!.contents.map((c: { role: string }) => c.role)).toEqual(['user', 'model', 'user']);
    expect(bodies[0]!.contents[0].parts[0].text).toBe('Crée une séance dos et biceps');
    expect(JSON.parse(bodies[0]!.contents[1].parts[0].text)).toEqual(first);
    expect(bodies[0]!.contents[2].parts[0].text).toBe('Plutôt à la maison, 4 exercices');
    expect(result.workoutRequest).toMatchObject({ environment: 'home', exerciseCount: 4 });
    clearConversation();
  });

  it('affine aussi une séance hors ligne avec la demande précédente', async () => {
    await syncSeedExercises();
    const previous = detectWorkoutRequest('Crée-moi une séance dos et biceps')!;
    const byId = new Map(SEED_EXERCISES.map((e) => [e.id, e]));
    // Tour 2 : à la maison, épaules fatiguées.
    const refined = interpretLocalFull('Plutôt à la maison, mes épaules sont fatiguées', SEED_EXERCISES, Date.now(), { previousRequest: previous });
    expect(refined.notice).toBe('Séance précédente ajustée.');
    expect(refined.workoutRequest).toMatchObject({ environment: 'home', avoidMuscles: ['deltoid_anterior', 'deltoid_lateral', 'deltoid_posterior'] });
    expect(refined.workoutRequest!.targetMuscles).toEqual(expect.arrayContaining(['traps_mid_rhomboids', 'lats', 'biceps']));
    const plan = (await planWorkout(refined.workoutRequest!, copilotReadonlyAdapter))!;
    expect(plan.items.length).toBeGreaterThan(0);
    expect(plan.items.every((i) => byId.get(i.exerciseId)!.environment === 'home')).toBe(true);
    expect(plan.items.every((i) => !['primary', 'secondary'].includes(rolesOf(byId.get(i.exerciseId)!).deltoid_anterior ?? ''))).toBe(true);
    // Tour 3 : biceps fatigués aussi ; rien ne convient à la maison → exercices d'autres lieux, signalés.
    const third = refineWorkoutRequest(refined.workoutRequest!, 'mes biceps sont fatigués')!;
    expect(third.avoidMuscles).toEqual(expect.arrayContaining(['deltoid_anterior', 'biceps']));
    const wider = (await planWorkout(third, copilotReadonlyAdapter))!;
    expect(wider.notes.join(' ')).toMatch(/Aucun exercice à la maison ne convient/);
    expect(wider.items.every((i) => !['primary', 'secondary'].includes(rolesOf(byId.get(i.exerciseId)!).biceps ?? ''))).toBe(true);
    // Sans demande précédente, la même phrase n'est pas une séance.
    expect(interpretLocalFull('Plutôt à la maison, mes biceps sont fatigués', SEED_EXERCISES).workoutRequest).toBeNull();
    expect(refineWorkoutRequest(previous, 'merci')).toBeNull();
  });

  it('garde la discussion en mémoire vive : 12 messages au plus, effacée après 30 min', () => {
    clearConversation();
    const t0 = 1_000_000;
    for (let i = 0; i < 8; i++) addExchange(`phrase ${i}`, `{"n":${i}}`, null, t0 + i);
    const memory = getConversation(t0 + 10);
    expect(memory.turns).toHaveLength(MAX_MESSAGES);
    expect(memory.turns[0]!.text).toBe('phrase 2');
    expect(exchangeCount(memory)).toBe(6);
    expect(getConversation(t0 + 8 + CONVERSATION_IDLE_MS + 1).turns).toHaveLength(0);
    addExchange('a', '{}', null);
    clearConversation();
    expect(getConversation().turns).toHaveLength(0);
  });

  it('n’envoie le contexte d’entraînement que si l’utilisateur l’a activé', async () => {
    await syncSeedExercises();
    const now = Date.now();
    await logPastWorkout({
      startedAt: now - 3_600_000,
      title: null,
      templateId: null,
      entries: [{ exerciseId: 'seed-lat-pulldown', sets: Array(4).fill(draftSet({ weightKg: 57.5, reps: 8 })) }],
    });
    const context = await buildCompactContext(copilotReadonlyAdapter, now);
    expect(context).toMatch(/Fatigue 72 h : .*lats \d+ %/);
    expect(context).toContain('seed-lat-pulldown: 57,5 kg × 8');
    const base = { apiKey: 'AIzaTEST', model: 'modele-flash', exercises: SEED_EXERCISES, now };
    const off = JSON.parse(buildGeminiRequest('bilan', base).init.body as string);
    expect(JSON.stringify(off)).not.toContain('Fatigue 72 h');
    const on = JSON.parse(buildGeminiRequest('bilan', { ...base, context }).init.body as string);
    expect(on.systemInstruction.parts[0].text).toContain('seed-lat-pulldown: 57,5 kg × 8');
    const dock = (await import('../components/CopilotDock.tsx?raw')).default as string;
    expect(dock).toMatch(/gemini\.shareContext && gemini\.apiKey && online \? await buildCompactContext/);
  });

  it('mains libres : la fin de la dictée envoie la phrase sans clic, la saisie clavier non', async () => {
    const dock = (await import('../components/CopilotDock.tsx?raw')).default as string;
    expect(dock).toMatch(/if \(heard && transcript\.trim\(\) && !manual\.current\) callbacks\.current\.onFinal\(transcript\)/);
    expect(dock).toContain('(heard) => void runAnalyse(heard)');
    expect(dock).toMatch(/onFocus=\{\(\) => \{\s*if \(dictation\.listening\) dictation\.cancel\(\)/);
    expect(dock).toContain('Modifier le texte au clavier');
    // Toute écriture reste derrière une carte de confirmation.
    for (const label of ['Valider et enregistrer', 'Démarrer cette séance', 'Enregistrer dans mes modèles']) expect(dock).toContain(label);
  });

  it('Réglages en deux onglets : Entraînement & Données, Système & IA', async () => {
    const view = (await import('../views/SettingsView.tsx?raw')).default as string;
    expect(view).toContain("{ id: 'training', label: 'Entraînement & Données' }");
    expect(view).toContain("{ id: 'system', label: 'Système & IA' }");
    const training = view.slice(view.indexOf("{tab === 'training' && ("), view.indexOf("{tab === 'system' && ("));
    const system = view.slice(view.indexOf("{tab === 'system' && ("));
    for (const title of ['Profil & poids', 'Minuteurs de repos', 'Sauvegarde & transfert']) expect(training).toContain(title);
    for (const part of ['<GeminiSection />', '<MapSection />', 'À propos & mises à jour', 'v{version}', '<UpdateCheckButton />']) expect(system).toContain(part);
    expect(view).toContain('Vider la mémoire de discussion');
    expect(view).toContain('Rapide / Bas');
  });

  it('hygiène : aucun exemple d’exercice ou de sensation figé dans les textes et consignes', () => {
    const app = import.meta.glob(['../**/*.{ts,tsx}', '!../__tests__/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    for (const [file, code] of Object.entries(app)) {
      expect(code, file).not.toMatch(/placeholder="Ex\./);
      expect(code, file).not.toMatch(/par exemple « /);
      expect(code, file).not.toMatch(/crampes aux avant-bras|curl marteau\. »|banc cran/i);
    }
  });
});

// ───────────────────────────── V10.1 : séance, repos automatique, charges de référence ─────────────────────────────

describe('séance et Anatomie (v10.1)', () => {
  const draftSet = (o: Partial<{ weightKg: number; reps: number; addedWeightKg: number; durationSec: number; distanceMeters: number | null }>) => ({
    weightKg: 0,
    addedWeightKg: 0,
    reps: 0,
    durationSec: 0,
    distanceMeters: null,
    rpe: null,
    ...o,
  });

  it('retrouve les exercices d’un muscle avec leur dernière charge et leur PR', async () => {
    await syncSeedExercises();
    await logPastWorkout({
      startedAt: new Date(2026, 10, 10, 18).getTime(),
      title: null,
      templateId: null,
      entries: [{ exerciseId: 'seed-barbell-row', sets: [draftSet({ weightKg: 75, reps: 5 }), draftSet({ weightKg: 60, reps: 10 })] }],
    });
    await logPastWorkout({
      startedAt: new Date(2026, 10, 20, 18).getTime(),
      title: null,
      templateId: null,
      entries: [
        { exerciseId: 'seed-barbell-row', sets: [draftSet({ weightKg: 65, reps: 10 }), draftSet({ weightKg: 70, reps: 10 })] },
        { exerciseId: 'seed-pull-up', sets: [draftSet({ addedWeightKg: 10, reps: 6 }), draftSet({ reps: 10 })] },
      ],
    });
    const refs = await getExerciseReferences();
    const exercises = await db.exercises.toArray();
    const byId = new Map(exercises.map((e) => [e.id, e]));
    const row = refs.get('seed-barbell-row')!;
    expect(row.last).toMatchObject({ weightKg: 70, reps: 10, at: new Date(2026, 10, 20, 18).getTime() });
    expect(row.record).toMatchObject({ kind: 'maxWeight', value: 75 });
    expect(row.sessions).toBe(2);
    expect(lastLoadText(row, byId.get('seed-barbell-row')!)).toBe('70 kg × 10');
    expect(recordText(row, byId.get('seed-barbell-row')!)).toBe('75 kg');
    const pullUp = refs.get('seed-pull-up')!;
    expect(lastLoadText(pullUp, byId.get('seed-pull-up')!)).toBe('+10 kg × 6');
    expect(recordText(pullUp, byId.get('seed-pull-up')!)).toBe('+10 kg');
    // Exercice jamais fait : aucune donnée.
    expect(refs.get('seed-lat-pulldown')).toBeUndefined();
    expect(lastLoadText(undefined, byId.get('seed-lat-pulldown')!)).toBeNull();
    // Association au muscle : avant-bras en stabilisateur sur le rowing, dorsaux en principal.
    expect(rolesOf(byId.get('seed-barbell-row')!).forearms).toBe('tertiary');
    expect(rolesOf(byId.get('seed-barbell-row')!).lats).toBe('primary');
    const view = (await import('../views/AnatomyView.tsx?raw')).default as string;
    expect(view).toContain("'Aucune donnée'");
    expect(view).toContain('Record : {record}');
    expect(view).toContain('Rechercher un exercice ou un muscle');
  });

  it('mode classique : la coche lance le repos tout de suite (si activé)', () => {
    expect(decideAfterSet({ exerciseId: 'a', items: null, restSec: 90, autoRest: true })).toEqual({ restSec: 90, focusExerciseId: null, endOfRound: false });
    expect(decideAfterSet({ exerciseId: 'a', items: null, restSec: 90, autoRest: false })).toEqual({ restSec: null, focusExerciseId: null, endOfRound: false });
    const items = [{ exerciseId: 'a' }, { exerciseId: 'b' }];
    expect(decideAfterSet({ exerciseId: 'b', items, restSec: 120, autoRest: true }).restSec).toBe(120);
  });

  it('mode circuit : exercice suivant sans repos, repos complet seulement en fin de tour', () => {
    const items = [{ exerciseId: 'warm' }, { exerciseId: 'a', circuit: true }, { exerciseId: 'b', circuit: true }, { exerciseId: 'c' }, { exerciseId: 'after' }];
    expect(decideAfterSet({ exerciseId: 'a', items, restSec: 75, autoRest: true })).toEqual({ restSec: null, focusExerciseId: 'b', endOfRound: false });
    expect(decideAfterSet({ exerciseId: 'b', items, restSec: 75, autoRest: true })).toEqual({ restSec: null, focusExerciseId: 'c', endOfRound: false });
    // Dernier exercice du circuit : repos complet et retour au premier exercice du tour.
    expect(decideAfterSet({ exerciseId: 'c', items, restSec: 90, autoRest: true })).toEqual({ restSec: 90, focusExerciseId: 'a', endOfRound: true });
    // Même sans déclenchement auto, la fin de tour lance le repos du circuit.
    expect(decideAfterSet({ exerciseId: 'c', items, restSec: 90, autoRest: false }).restSec).toBe(90);
    // Hors circuit, le réglage s'applique.
    expect(decideAfterSet({ exerciseId: 'after', items, restSec: 60, autoRest: false }).restSec).toBeNull();
  });

  it('active le déclenchement auto du repos par défaut, réglable dans Réglages', async () => {
    expect(DEFAULT_SETTINGS.autoRest).toBe(true);
    await saveSettings({ ...(await getSettings()), autoRest: false });
    expect((await getSettings()).autoRest).toBe(false);
    const view = (await import('../views/SettingsView.tsx?raw')).default as string;
    const training = view.slice(view.indexOf("{tab === 'training' && ("), view.indexOf("{tab === 'system' && ("));
    expect(training).toContain('Déclenchement auto du repos');
  });

  it('séance : séries validées et durée à la place du tonnage ; minuteur avec ±15 s et Passer', async () => {
    const session = (await import('../views/WorkoutActiveView.tsx?raw')).default as string;
    expect(session).not.toMatch(/Volume total|totalVolume|tonnageByExercise/);
    expect(session).toContain('séries</span>');
    expect(session).toContain('<div className="stat-label">Durée</div>');
    expect(session).toMatch(/decideAfterSet\(\{ exerciseId: set\.exerciseId/);
    const timer = (await import('../components/RestTimer.tsx?raw')).default as string;
    expect(timer).toContain('Passer');
    expect(timer).toContain('adjust(15)');
    expect(timer).toContain('adjust(-15)');
    expect(timer).toContain('navigator.vibrate(REST_DONE_VIBRATION)');
    expect(timer).toMatch(/endsAt: Date\.now\(\) \+ seconds \* 1000/); // exact même écran verrouillé
  });

  it('règle des hooks : aucun hook après un retour anticipé dans la séance (régression v8.4)', async () => {
    const session = (await import('../views/WorkoutActiveView.tsx?raw')).default as string;
    const body = session.slice(session.indexOf('export function WorkoutActiveView'));
    const afterReturns = body.slice(body.indexOf('if (workout === undefined) return'));
    expect(afterReturns).not.toMatch(/use(State|Memo|Effect|LiveQuery|Ref|Callback)\(/);
  });
});

// ───────────────────────────── V10.1.1 : une séance active ne bloque plus jamais l'écran ─────────────────────────────

describe('stabilité : séance active et filets de sécurité (v10.1.1)', () => {
  it('abandonne au démarrage une séance vide restée ouverte plus de 6 h, jamais une séance utile', async () => {
    await syncSeedExercises();
    const now = Date.now();
    const empty = await startWorkout();
    await db.workouts.update(empty.id, { startedAt: now - 7 * 3_600_000 });
    expect(await discardStaleEmptyWorkout(now)).toBe(true);
    expect(await getActiveWorkout()).toBeUndefined();

    const recent = await startWorkout();
    expect(await discardStaleEmptyWorkout(now)).toBe(false); // trop récente
    await db.workouts.update(recent.id, { startedAt: now - 7 * 3_600_000 });
    await addSet(recent.id, 'seed-bench-press', { weightKg: 60, reps: 10 });
    expect(await discardStaleEmptyWorkout(now)).toBe(false); // contient une série
    expect((await getActiveWorkout())?.id).toBe(recent.id);
    await db.sets.where('workoutId').equals(recent.id).delete();
    await db.workouts.update(recent.id, { sessionNote: 'Bilan' });
    expect(await discardStaleEmptyWorkout(now)).toBe(false); // porte un bilan
  });

  it('« Terminer la séance en cours » récupère sans rien perdre', async () => {
    await syncSeedExercises();
    expect(await recoverActiveWorkout()).toBe('none');
    const w = await startWorkout();
    const set = await addSet(w.id, 'seed-bench-press', { weightKg: 60, reps: 10 });
    await updateSet(set.id, { completed: true });
    await addSet(w.id, 'seed-bench-press', { weightKg: 60, reps: 10 }); // non validée
    expect(await recoverActiveWorkout()).toBe('saved');
    expect(await getActiveWorkout()).toBeUndefined();
    expect((await getSetsForWorkout(w.id)).map((s) => s.completed)).toEqual([true]);
    await startWorkout();
    expect(await recoverActiveWorkout()).toBe('discarded'); // séance vide
  });

  it('chaque écran, le copilote, le minuteur et l’application entière sont isolés par un filet', async () => {
    const app = (await import('../App.tsx?raw')).default as string;
    expect(app).toMatch(/<ErrorBoundary label=\{screen\} resetKey=\{screen\}>[\s\S]*<WorkoutActiveView[\s\S]*<\/ErrorBoundary>\s*<\/main>/);
    expect(app).toMatch(/<ErrorBoundary label="minuteur" silent>/);
    expect(app).toMatch(/<ErrorBoundary label="copilote" silent/);
    expect(app).toContain('discardStaleEmptyWorkout()');
    const main = (await import('../main.tsx?raw')).default as string;
    expect(main).toMatch(/<ErrorBoundary label="application">\s*<App \/>/);
    const boundary = (await import('../components/ErrorBoundary.tsx?raw')).default as string;
    for (const label of ['Réessayer', 'Terminer la séance en cours', 'Rechercher une mise à jour', 'Recharger l’application']) expect(boundary).toContain(label);
  });

  it('copilote : fermer la barre annule la dictée sans envoi ; une erreur ne le bloque jamais', async () => {
    const dock = (await import('../components/CopilotDock.tsx?raw')).default as string;
    expect(dock).toContain('if (!open) dictation.cancel();');
    expect(dock).toMatch(/\} finally \{\s*busyRef\.current = false;\s*setBusy\(false\);/);
  });
});

// ───────────────────────────── V10.1.2 : import CSV (séances, biométrie) ─────────────────────────────

describe('import CSV (v10.1.2)', () => {
  const draftSet = (o: Partial<{ weightKg: number; reps: number; addedWeightKg: number; durationSec: number; distanceMeters: number | null; rpe: number | null }>) => ({
    weightKg: 0,
    addedWeightKg: 0,
    reps: 0,
    durationSec: 0,
    distanceMeters: null,
    rpe: null,
    ...o,
  });

  async function exportSetsCsv() {
    const [exercises, workouts, templates] = await Promise.all([db.exercises.toArray(), getFinishedWorkouts(), db.templates.toArray()]);
    const sets = await db.sets.toArray();
    return buildSetsCsv({ exercises, workouts, sets, templates, bodyweightKg: 75 });
  }

  it('réimporte un CSV de séances généré par l’application, sans doublon', async () => {
    await syncSeedExercises();
    const custom = await addExercise({ name: 'Tirage unilatéral', category: 'machine', muscles: ['lats'], trackingMode: 'weighted' });
    const first = await logPastWorkout({
      startedAt: new Date(2026, 10, 18, 18, 0).getTime(),
      title: 'Haut du corps',
      templateId: null,
      entries: [
        { exerciseId: 'seed-bench-press', sets: [draftSet({ weightKg: 80, reps: 8, rpe: 8 }), draftSet({ weightKg: 82.5, reps: 6 })] },
        { exerciseId: 'seed-pull-up', sets: [draftSet({ addedWeightKg: 10, reps: 6 })] },
        { exerciseId: custom.id, sets: [draftSet({ weightKg: 40, reps: 12 })] },
      ],
    });
    await logPastWorkout({
      startedAt: new Date(2026, 10, 20, 9, 0).getTime(),
      title: null,
      templateId: null,
      entries: [{ exerciseId: 'seed-sprint', sets: [draftSet({ durationSec: 13.8, distanceMeters: 100 })] }],
    });
    const original = new Map((await getSetsForWorkout(first.id)).map((s) => [s.completedAt, s]));
    const csv = await exportSetsCsv();

    // Appareil neuf : bibliothèque seule, sans l'exercice personnel ni les séances.
    await Promise.all(db.tables.map((t) => t.clear()));
    await syncSeedExercises();
    const parsed = parseSetsCsv(csv);
    expect(parsed.skippedRows).toBe(0);
    expect(parsed.sessions.map((s) => [s.title, s.rows.length])).toEqual([
      ['Haut du corps', 4],
      ['Séance libre', 1],
    ]);
    const result = await importCsvSessions(parsed.sessions);
    expect(result).toEqual({ workouts: 2, sets: 5, exercisesCreated: 1, duplicates: 0 });

    const workouts = (await getFinishedWorkouts()).sort((a, b) => a.startedAt - b.startedAt);
    expect(workouts.map((w) => w.title)).toEqual(['Haut du corps', null]);
    const restored = await getSetsForWorkout(workouts[0]!.id);
    expect(restored.map((s) => [s.weightKg, s.addedWeightKg, s.reps])).toEqual([
      [80, 0, 8],
      [82.5, 0, 6],
      [0, 10, 6],
      [40, 0, 12],
    ]);
    expect(restored.every((s) => s.completed && original.has(s.completedAt))).toBe(true); // heure exacte de chaque série
    expect(restored[0]!.rpe).toBe(8);
    const created = (await db.exercises.toArray()).find((e) => e.name === 'Tirage unilatéral')!;
    expect(created).toMatchObject({ isCustom: true, trackingMode: 'weighted', category: 'machine', muscles: ['lats'] });
    const sprint = await getSetsForWorkout(workouts[1]!.id);
    expect(sprint[0]).toMatchObject({ exerciseId: 'seed-sprint', durationSec: 13.8, distanceMeters: 100 });

    // Réimporter le même fichier (ou le CSV réexporté) n'ajoute rien.
    expect(await importCsvSessions(parseSetsCsv(csv).sessions)).toEqual({ workouts: 0, sets: 0, exercisesCreated: 0, duplicates: 2 });
    expect(await importCsvSessions(parseSetsCsv(await exportSetsCsv()).sessions)).toMatchObject({ workouts: 0, duplicates: 2 });
  });

  it('réimporte un CSV de biométrie généré par l’application', async () => {
    await saveBodyMetric('2026-11-01', 81.2, 'Matin');
    await saveBodyMetric('2026-11-08', 80.4);
    const csv = buildBodyweightCsv(await getBodyMetrics());
    await db.bodyMetrics.clear();
    const parsed = parseBodyweightCsv(csv);
    expect(parsed.metrics).toEqual([
      { date: '2026-11-01', weightKg: 81.2, note: 'Matin' },
      { date: '2026-11-08', weightKg: 80.4, note: '' },
    ]);
    expect(await importCsvBodyMetrics(parsed.metrics)).toEqual({ metrics: 2, duplicates: 0 });
    expect((await getBodyMetrics()).map((m) => [m.date, m.weightKg, m.note])).toEqual([
      ['2026-11-01', 81.2, 'Matin'],
      ['2026-11-08', 80.4, ''],
    ]);
    expect(await importCsvBodyMetrics(parsed.metrics)).toEqual({ metrics: 0, duplicates: 2 });
  });

  it('lit aussi un CSV « , » avec guillemets, points décimaux et dates JJ/MM/AAAA', () => {
    const csv = 'Date,Exercice,Poids,Reps,Notes\n"20/11/2026 18:30","Développé couché (barre)",62.5,8,"lourd, mais propre"\n';
    const { rows, separator } = parseCsv(csv);
    expect(separator).toBe(',');
    expect(rows[1]).toEqual(['20/11/2026 18:30', 'Développé couché (barre)', '62.5', '8', 'lourd, mais propre']);
    expect(detectCsvKind(rows[0]!)).toBe('sets');
    const { sessions } = parseSetsCsv(csv);
    expect(sessions[0]).toMatchObject({ title: 'Séance importée', rows: [{ exercise: 'Développé couché (barre)', weightKg: 62.5, reps: 8 }] });
    expect(sessions[0]!.startedAt).toBe(new Date(2026, 10, 20, 18, 30).getTime());
    expect(parseCsvNumber('1 234,5')).toBe(1234.5);
    expect(parseCsvNumber('')).toBeNull();
    expect(detectCsvKind(['Date', 'Poids (kg)', 'Note'])).toBe('bodyweight');
    expect(detectCsvKind(['Nom', 'Ville'])).toBeNull();
    // Cellule neutralisée à l'export (injection de formule) : texte d'origine restauré.
    expect(parseCsv("Date;Note\n2026-11-01;'=SOMME(A1)\n").rows[1]).toEqual(['2026-11-01', '=SOMME(A1)']);
  });

  it('résume l’import et accepte .json, .csv et .pdf, plusieurs fichiers à la fois', async () => {
    expect(formatImportSummary({ workouts: 3, sets: 24, metrics: 12, exercisesCreated: 2, duplicates: 1, unknownFiles: [] })).toBe(
      'Import CSV : 3 séances (24 séries), 12 pesées, 2 exercices importés. 1 élément déjà présent, ignoré.',
    );
    const view = (await import('../views/SettingsView.tsx?raw')).default as string;
    expect(view).toContain('accept=".json,.csv,.pdf,application/json,text/csv,application/pdf"');
    expect(view).toMatch(/\n\s+multiple\n/);
  });

  it('la sauvegarde JSON contient toutes les tables et restaure 100 % de l’application', async () => {
    await syncSeedExercises();
    await syncSeedTemplates();
    await logPastWorkout({ startedAt: new Date(2026, 10, 18, 18).getTime(), title: null, templateId: null, entries: [{ exerciseId: 'seed-bench-press', sets: [draftSet({ weightKg: 80, reps: 8 })] }] });
    await saveBodyMetric('2026-11-18', 80);
    await saveExercisePref('seed-bench-press', { note: 'Prise large' });
    await saveRoute('Boucle', [
      [48.85, 2.35],
      [48.86, 2.36],
    ]);
    const exported = await exportAll();
    for (const k of ['exercises', 'workouts', 'sets', 'bodyMetrics', 'templates', 'routes', 'exercisePrefs', 'settings'] as const) expect(exported, k).toHaveProperty(k);
    const counts = { exercises: exported.exercises.length, workouts: exported.workouts.length, sets: exported.sets.length, bodyMetrics: exported.bodyMetrics.length, templates: exported.templates.length, routes: exported.routes.length, prefs: exported.exercisePrefs.length };
    expect(Object.values(counts).every((n) => n > 0)).toBe(true);
    const json = JSON.stringify(exported);
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(parseExportPayload(JSON.parse(json)));
    const again = await exportAll();
    expect({ exercises: again.exercises.length, workouts: again.workouts.length, sets: again.sets.length, bodyMetrics: again.bodyMetrics.length, templates: again.templates.length, routes: again.routes.length, prefs: again.exercisePrefs.length }).toEqual(counts);
  });
});

// ───────────────────────────── V10.2 : pilules accordéon (Anatomie, Progression) ─────────────────────────────

describe('pilules accordéon (v10.2)', () => {
  it('fermée par défaut : en-tête tactile, chevron, contenu non monté ; ouverte sur demande', () => {
    const closed = renderToStaticMarkup(createElement(Disclosure, { title: 'Pectoraux', meta: '3 exercices', children: 'Contenu' }));
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).toContain('Pectoraux');
    expect(closed).toContain('3 exercices');
    expect(closed).toContain('disclosure-chevron');
    expect(closed).not.toContain('Contenu');
    const open = renderToStaticMarkup(createElement(Disclosure, { title: 'Cycle', defaultOpen: true, children: 'Contenu' }));
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('is-open');
    expect(open).toContain('Contenu');
    expect(renderToStaticMarkup(createElement(Disclosure, { title: 'Dos', forceOpen: true, children: 'Trouvé' }))).toContain('Trouvé');
  });

  it('chevron à 90°, zone tactile ≥ 48 px, animation ≤ 150 ms, sans débordement', async () => {
    const fsModule = 'node:fs';
    const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: URL, encoding: 'utf8') => string };
    const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
    const block = css.slice(css.indexOf('V10.2 : pilules accordéon'));
    expect(block).toMatch(/\.disclosure\.is-open \.disclosure-chevron \{\s*transform: rotate\(90deg\);/);
    expect(block).toMatch(/\.disclosure-head \{[^}]*min-height: var\(--touch-lg\);/);
    expect(block).toMatch(/\.disclosure-title \{[^}]*min-width: 0;[^}]*text-overflow: ellipsis;/);
    for (const ms of block.match(/(\d+)ms/g) ?? []) expect(Number.parseInt(ms, 10)).toBeLessThanOrEqual(150);
    expect(block).toContain('prefers-reduced-motion: reduce');
  });

  it('Anatomie : charges regroupées par muscle ; Progression : cycle ouvert, le reste replié', async () => {
    const anatomy = (await import('../views/AnatomyView.tsx?raw')).default as string;
    expect(anatomy).toContain('<Disclosure');
    expect(anatomy).toMatch(/title=\{parent\.label\}/);
    const progression = (await import('../views/ProgressionView.tsx?raw')).default as string;
    expect(progression).toMatch(/title="Cycle d'entraînement"[\s\S]*?defaultOpen/);
    expect(progression.match(/defaultOpen/g)).toHaveLength(1);
    for (const t of ['Poids de corps', 'Performances', 'Records Chronos & Sprints']) expect(progression.replace(/\s+/g, ' ')).toContain(`<Disclosure title="${t}"`);
    expect(progression).not.toContain('className="section-title"');
  });

  it('poids du corps : « Poids du corps » ou « +X kg », jamais « 0 kg »', () => {
    const pullUp = { trackingMode: 'bodyweight' } as Parameters<typeof lastLoadText>[1];
    const last = { weightKg: 0, addedWeightKg: 0, reps: 10, durationSec: 0, distanceMeters: null, at: 0 };
    const ref = (o: Partial<typeof last>) => ({ exerciseId: 'x', last: { ...last, ...o }, record: null, sessions: 1 });
    expect(lastLoadText(ref({}), pullUp)).toBe('Poids du corps × 10');
    expect(lastLoadText(ref({ addedWeightKg: 12.5, reps: 5 }), pullUp)).toBe('+12,5 kg × 5');
    expect(lastLoadText(ref({}), { trackingMode: 'weighted' } as typeof pullUp)).toBe('Poids du corps × 10');
    expect(recordText({ ...ref({}), record: { kind: 'maxReps', value: 15, distanceMeters: null } }, pullUp)).toBe('15 réps');
  });
});
