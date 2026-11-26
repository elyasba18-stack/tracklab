import { beforeEach, describe, expect, it } from 'vitest';
import {
  addExercise,
  addSet,
  db,
  deleteWorkout,
  ensureSeeded,
  exportAll,
  finishWorkout,
  getActiveWorkout,
  getExerciseHistory,
  getExercises,
  getFinishedWorkouts,
  getLastPerformance,
  getSetsForWorkout,
  getSettings,
  importAll,
  parseExportPayload,
  saveSettings,
  startWorkout,
  updateSet,
} from '../db/database';
import { SEED_EXERCISES } from '../db/seed';
import { copilotReadonlyAdapter } from '../copilot/readonly-adapter';
import type { WorkoutSet } from '../types/workout';
import {
  completedSetCount,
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
    expect(formatSetSummary({ weightKg: 62.5, reps: 8, durationSec: 0 }, 'weight-reps')).toBe('62,5 kg × 8');
    expect(formatSetSummary({ weightKg: 0, reps: 12, durationSec: 0 }, 'reps')).toBe('12 reps');
    expect(formatSetSummary({ weightKg: 10, reps: 6, durationSec: 0 }, 'reps')).toBe('+10 kg × 6');
    expect(formatSetSummary({ weightKg: 0, reps: 0, durationSec: 90 }, 'duration')).toBe('1:30');
  });
});

// ───────────────────────────── Persistance Dexie ─────────────────────────────

describe('persistance IndexedDB', () => {
  it('installe la bibliothèque initiale une seule fois', async () => {
    expect(await ensureSeeded()).toBe(SEED_EXERCISES.length);
    expect(await ensureSeeded()).toBe(0);
    expect(await getExercises()).toHaveLength(SEED_EXERCISES.length);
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
    expect(await getSettings()).toEqual({ restSeconds: 600, vibration: false, sound: true });
  });
});

// ───────────────────────────── Export / import JSON ─────────────────────────────

describe('export / import JSON', () => {
  it('restaure exactement les données après un aller-retour JSON', async () => {
    await ensureSeeded();
    const custom = await addExercise({ name: '  Curl araignée ', category: 'free-weight', muscles: ['biceps'], tracking: 'weight-reps' });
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
    expect(restored.settings).toEqual({ restSeconds: 120, vibration: true, sound: false });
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
    await ensureSeeded();
    const exercises = await copilotReadonlyAdapter.listExercises();
    expect(exercises.length).toBe(SEED_EXERCISES.length);
    expect(Object.isFrozen(exercises)).toBe(true);
    expect(Object.isFrozen(exercises[0])).toBe(true);
    expect(Object.isFrozen(copilotReadonlyAdapter)).toBe(true);
  });
});
