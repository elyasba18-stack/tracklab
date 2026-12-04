/**
 * V13 : modèles depuis la séance en cours, supersets de séance, surcharge progressive
 * (copier la dernière séance, badge « + »), repos isolation / polyarticulaire, équilibre
 * biomécanique par faisceaux, courbe de progression ouverte depuis un exercice.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addSet,
  db,
  exportAll,
  getActiveWorkout,
  getEffectiveSets,
  getSettings,
  getTemplate,
  importAll,
  logPastWorkout,
  saveSettings,
  saveWorkoutAsTemplate,
  setWorkoutSupersets,
  startWorkout,
  startWorkoutFromTemplate,
  syncSeedExercises,
} from '../db/database';
import { SEED_EXERCISES } from '../db/seed';
import { decideAfterSet } from '../utils/restFlow';
import { beatsPrevious, copyLastSessionPlan } from '../utils/sessionAids';
import { isCompound } from '../utils/muscleRoles';
import { detectImbalances } from '../utils/balance';
import { MUSCLE_GROUPS, type MuscleGroup } from '../types/workout';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

const ex = (slug: string) => SEED_EXERCISES.find((e) => e.id === `seed-${slug}`)!;
const set = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, completed: true, ...o });
const zero = () => Object.fromEntries(MUSCLE_GROUPS.map((m) => [m, 0])) as Record<MuscleGroup, number>;

describe('modèles depuis la séance (v13)', () => {
  it('séance en cours → modèle : ordre, séries prévues, supersets, repos selon le type', async () => {
    const w = await startWorkout();
    for (let i = 0; i < 4; i++) await addSet(w.id, 'seed-back-squat', { weightKg: 100, reps: 5 });
    for (let i = 0; i < 3; i++) await addSet(w.id, 'seed-leg-extension', { weightKg: 50, reps: 12 });
    for (let i = 0; i < 3; i++) await addSet(w.id, 'seed-seated-leg-curl', { weightKg: 40, reps: 12 });
    await setWorkoutSupersets(w.id, ['seed-leg-extension']);
    const t = await saveWorkoutAsTemplate(w.id, 'Jambes');
    expect(t.name).toBe('Jambes');
    expect(t.items.map((i) => [i.exerciseId, i.sets, Boolean(i.circuit), i.restSec])).toEqual([
      ['seed-back-squat', 4, false, 150],
      ['seed-leg-extension', 3, true, 90],
      ['seed-seated-leg-curl', 3, false, 90],
    ]);
    expect(await getTemplate(t.id)).toBeDefined();
  });

  it('séance vide : refus explicite', async () => {
    const w = await startWorkout();
    await expect(saveWorkoutAsTemplate(w.id, 'Vide')).rejects.toThrow(/exercice/);
  });

  it('lancer un modèle reprend ses supersets dans la séance', async () => {
    const w = await startWorkout();
    await addSet(w.id, 'seed-bench-press', { weightKg: 80, reps: 8 });
    await addSet(w.id, 'seed-pec-deck', { weightKg: 40, reps: 12 });
    await addSet(w.id, 'seed-triceps-pushdown', { weightKg: 30, reps: 12 });
    await setWorkoutSupersets(w.id, ['seed-pec-deck']);
    const t = await saveWorkoutAsTemplate(w.id, 'Pecs / Triceps');
    await db.workouts.clear();
    await db.sets.clear();
    await startWorkoutFromTemplate(t.id);
    expect((await getActiveWorkout())!.supersets).toEqual(['seed-pec-deck']);
  });
});

describe('supersets de séance (v13)', () => {
  const items = [
    { exerciseId: 'a', circuit: false },
    { exerciseId: 'b', circuit: true },
    { exerciseId: 'c', circuit: false },
  ];
  it('repos seulement à la fin du tour des exercices liés', () => {
    expect(decideAfterSet({ exerciseId: 'b', items, restSec: 90, autoRest: true })).toEqual({ restSec: null, focusExerciseId: 'c', endOfRound: false });
    expect(decideAfterSet({ exerciseId: 'c', items, restSec: 90, autoRest: true })).toEqual({ restSec: 90, focusExerciseId: 'b', endOfRound: true });
    expect(decideAfterSet({ exerciseId: 'a', items, restSec: 150, autoRest: true }).restSec).toBe(150);
  });

  it('sauvegarde JSON (format 18) : supersets et repos polyarticulaire restaurés ; format 17 encore accepté', async () => {
    const w = await startWorkout();
    await setWorkoutSupersets(w.id, ['seed-pec-deck']);
    await saveSettings({ ...(await getSettings()), restCompoundSec: 180 });
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(18);
    const json = JSON.parse(JSON.stringify(exported));
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(json);
    expect((await db.workouts.get(w.id))!.supersets).toEqual(['seed-pec-deck']);
    expect((await getSettings()).restCompoundSec).toBe(180);
    // Ancienne sauvegarde sans ces champs : valeurs par défaut.
    const old = { ...json, schemaVersion: 17, settings: { ...json.settings, restCompoundSec: undefined }, workouts: json.workouts.map((x: object) => ({ ...x, supersets: undefined })) };
    const { computeChecksum } = await import('../utils/export');
    const { checksum: _drop, ...body } = old;
    const signed = { ...body, checksum: computeChecksum(body) };
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(signed);
    expect((await getSettings()).restCompoundSec).toBe(150);
    expect((await db.workouts.get(w.id))!.supersets).toBeUndefined();
  });
});

describe('surcharge progressive (v13)', () => {
  it('badge « + » : charge ou répétitions au-dessus de la même série précédente', () => {
    const prev = set({ weightKg: 70, reps: 10 });
    expect(beatsPrevious(set({ weightKg: 72.5, reps: 10 }), prev, 'weighted')).toBe(true);
    expect(beatsPrevious(set({ weightKg: 70, reps: 11 }), prev, 'weighted')).toBe(true);
    expect(beatsPrevious(set({ weightKg: 70, reps: 10 }), prev, 'weighted')).toBe(false);
    expect(beatsPrevious(set({ weightKg: 75, reps: 8 }), prev, 'weighted')).toBe(false);
    expect(beatsPrevious(set({ weightKg: 75, reps: 10, isWarmup: true }), prev, 'weighted')).toBe(false);
    expect(beatsPrevious(set({ weightKg: 75, reps: 10, completed: false }), prev, 'weighted')).toBe(false);
    expect(beatsPrevious(set({ weightKg: 75, reps: 10 }), undefined, 'weighted')).toBe(false);
    expect(beatsPrevious(set({ addedWeightKg: 10, reps: 8 }), set({ addedWeightKg: 5, reps: 8 }), 'bodyweight')).toBe(true);
    expect(beatsPrevious(set({ durationSec: 13.2, distanceMeters: 100 }), set({ durationSec: 13.8, distanceMeters: 100 }), 'timed')).toBe(true);
    expect(beatsPrevious(set({ durationSec: 75 }), set({ durationSec: 60 }), 'timed')).toBe(true);
  });

  it('« Copier la dernière séance » : valeurs, échauffement et nombre de séries', () => {
    const current = [
      { id: 's1', ...set({ weightKg: 60, reps: 10 }) },
      { id: 's2', ...set({ weightKg: 0, reps: 0, completed: false }) },
    ];
    const previous = [set({ weightKg: 40, reps: 12, isWarmup: true }), set({ weightKg: 80, reps: 8 }), set({ weightKg: 80, reps: 7 })];
    const plan = copyLastSessionPlan(current, previous);
    expect(plan.updates).toEqual([{ id: 's2', patch: { weightKg: 80, addedWeightKg: 0, reps: 8, durationSec: 0, distanceMeters: null, isWarmup: false } }]);
    expect(plan.extra).toEqual([{ weightKg: 80, addedWeightKg: 0, reps: 7, durationSec: 0, distanceMeters: null, isWarmup: false }]);
  });

  it('polyarticulaire ou isolation', () => {
    expect(isCompound(ex('back-squat'))).toBe(true);
    expect(isCompound(ex('bench-press'))).toBe(true);
    expect(isCompound(ex('db-lateral-raise'))).toBe(false);
    expect(isCompound(ex('leg-extension'))).toBe(false);
  });
});

describe('équilibre biomécanique (v13)', () => {
  it('poussée nettement au-dessus du tirage arrière : signalé, faisceau en retard d’abord', () => {
    const s = zero();
    Object.assign(s, { chest_mid: 10, chest_upper: 4, deltoid_anterior: 4, deltoid_posterior: 1, traps_mid_rhomboids: 3 });
    const list = detectImbalances(s);
    const pp = list.find((i) => i.id === 'push-pull')!;
    expect(pp.title).toBe('Poussée > Tirage arrière');
    expect(pp.lagging[0]).toBe('deltoid_posterior');
  });

  it('équilibré ou trop peu de séries : rien n’est signalé', () => {
    const s = zero();
    Object.assign(s, { chest_mid: 4, deltoid_anterior: 2, deltoid_posterior: 3, traps_mid_rhomboids: 3, quads: 6, hamstrings: 5, deltoid_lateral: 2 });
    expect(detectImbalances(s)).toEqual([]);
    const few = zero();
    Object.assign(few, { quads: 4, hamstrings: 0 });
    expect(detectImbalances(few)).toEqual([]);
  });

  it('quadriceps / ischios et faisceaux internes', () => {
    const s = zero();
    Object.assign(s, { quads: 12, hamstrings: 4, chest_mid: 10, chest_lower: 4, chest_upper: 1 });
    const ids = detectImbalances(s).map((i) => i.id);
    expect(ids).toContain('quads-hams');
    expect(ids).toContain('heads-chest');
    expect(detectImbalances(s).find((i) => i.id === 'heads-chest')!.lagging).toEqual(['chest_upper']);
  });

  it('séries effectives sur 14 jours (au lieu de 7)', async () => {
    const day = 86_400_000;
    await logPastWorkout({ startedAt: Date.now() - 10 * day, title: null, templateId: null, entries: [{ exerciseId: 'seed-leg-extension', sets: [{ weightKg: 50, addedWeightKg: 0, reps: 12, durationSec: 0, distanceMeters: null, rpe: null }] }] });
    expect((await getEffectiveSets(Date.now())).quads).toBe(0);
    expect((await getEffectiveSets(Date.now(), 14)).quads).toBe(1);
  });
});

describe('interface (v13)', () => {
  it('séance, Corps, Carnet, Réglages', async () => {
    const view = (await import('../views/WorkoutActiveView.tsx?raw')).default as string;
    for (const t of ['Lier en superset', 'Copier la dernière séance', 'Enregistrer en modèle', 'Mes modèles', 'exercise-card--superset', 'settings.restCompoundSec']) expect(view).toContain(t);
    const row = (await import('../components/SetLoggerRow.tsx?raw')).default as string;
    expect(row).toContain('beat-badge');
    const anatomy = (await import('../views/AnatomyView.tsx?raw')).default as string;
    expect(anatomy).toContain('Équilibre biomécanique');
    expect(anatomy).toContain('openExerciseProgress(exercise.id)');
    const history = (await import('../views/HistoryView.tsx?raw')).default as string;
    expect(history).toContain('openExerciseProgress(filteredExercise.id)');
    const settings = (await import('../views/SettingsView.tsx?raw')).default as string;
    expect(settings).toContain('Polyarticulaire');
  });

  it('écran actif : Wake Lock pendant la séance, ré-acquis au retour, réglable', async () => {
    const view = (await import('../views/WorkoutActiveView.tsx?raw')).default as string;
    for (const t of ["navigator.wakeLock.request('screen')", 'visibilitychange', 'settings.keepScreenOn']) expect(view).toContain(t);
  });
});
