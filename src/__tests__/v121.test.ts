/**
 * V12.1 : sélecteur d'exercices trié par historique, dernière performance sur la carte,
 * première série pré-remplie depuis la dernière séance. Tout vient du Carnet de l'utilisateur.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { db, getExerciseReferences, getLastPerformance, logPastWorkout, syncSeedExercises } from '../db/database';
import { SEED_EXERCISES } from '../db/seed';
import { formatLastPerformance, formatRelativeDay, lastDoneMap, splitByHistory } from '../utils/pickerHistory';
import { prefillFromLastSession } from '../utils/sessionAids';
import { searchExercises } from '../utils/exerciseSearch';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

const draft = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });
const DAY = 86_400_000;
const log = (exerciseId: string, daysAgo: number, sets: object[]) =>
  logPastWorkout({ startedAt: Date.now() - daysAgo * DAY, title: null, templateId: null, entries: [{ exerciseId, sets: sets.map(draft) }] });

describe('tri par historique (v12.1)', () => {
  it('« Mes exercices » du plus récent au plus ancien, puis les autres par ordre alphabétique', async () => {
    await log('seed-incline-bench-press', 5, [{ weightKg: 60, reps: 8 }]);
    await log('seed-bench-press', 1, [{ weightKg: 80, reps: 8 }]);
    const chest = searchExercises(SEED_EXERCISES, '', 'chest');
    const { recent, others } = splitByHistory(chest, lastDoneMap(await getExerciseReferences()));
    expect(recent.map((e) => e.id)).toEqual(['seed-bench-press', 'seed-incline-bench-press']);
    expect(others.length).toBe(chest.length - 2);
    expect(others.map((e) => e.name)).toEqual([...others.map((e) => e.name)].sort((a, b) => a.localeCompare(b, 'fr')));
    expect(others.map((e) => e.id)).not.toContain('seed-bench-press');
  });

  it('aucun historique : une seule liste alphabétique', async () => {
    const legs = searchExercises(SEED_EXERCISES, '', 'legs');
    const { recent, others } = splitByHistory(legs, lastDoneMap(await getExerciseReferences()));
    expect(recent).toEqual([]);
    expect(others).toHaveLength(legs.length);
  });

  it('une série seulement non validée ou une séance en cours ne compte pas comme historique', async () => {
    expect(lastDoneMap(await getExerciseReferences()).size).toBe(0);
    expect(lastDoneMap(undefined).size).toBe(0);
  });
});

describe('dernière performance sur la carte (v12.1)', () => {
  it('« Dernière : 80 kg × 8 réps (il y a 3j) » depuis la séance la plus récente', async () => {
    await log('seed-bench-press', 10, [{ weightKg: 90, reps: 3 }]);
    await log('seed-bench-press', 3, [{ weightKg: 75, reps: 10 }, { weightKg: 80, reps: 8 }]);
    const last = (await getExerciseReferences()).get('seed-bench-press')!.last!;
    expect(formatLastPerformance(last, 'weighted', Date.now())).toBe('Dernière : 80 kg × 8 réps (il y a 3j)');
  });

  it('poids du corps, lest et chronométré', () => {
    const now = new Date(2026, 11, 2, 12).getTime();
    const base = { weightKg: 0, addedWeightKg: 0, reps: 12, durationSec: 0, distanceMeters: null, at: now };
    expect(formatLastPerformance(base, 'bodyweight', now)).toBe("Dernière : Poids du corps × 12 réps (aujourd'hui)");
    expect(formatLastPerformance({ ...base, addedWeightKg: 10, reps: 6, at: now - DAY }, 'bodyweight', now)).toBe('Dernière : Poids du corps +10 kg × 6 réps (hier)');
    expect(formatLastPerformance({ ...base, reps: 1, weightKg: 100 }, 'weighted', now)).toBe("Dernière : 100 kg × 1 rép (aujourd'hui)");
    expect(formatLastPerformance({ ...base, reps: 0, durationSec: 90 }, 'timed', now)).toMatch(/^Dernière : .+ \(aujourd'hui\)$/);
  });

  it('date relative', () => {
    const now = new Date(2026, 11, 2, 9).getTime();
    expect(formatRelativeDay(new Date(2026, 11, 2, 7).getTime(), now)).toBe("aujourd'hui");
    expect(formatRelativeDay(new Date(2026, 11, 1, 22).getTime(), now)).toBe('hier');
    expect(formatRelativeDay(new Date(2026, 10, 29).getTime(), now)).toBe('il y a 3j');
    expect(formatRelativeDay(new Date(2026, 10, 11).getTime(), now)).toBe('il y a 3 sem.');
    expect(formatRelativeDay(new Date(2026, 6, 1).getTime(), now)).toBe('il y a 5 mois');
    expect(formatRelativeDay(new Date(2024, 11, 1).getTime(), now)).toBe('il y a 2 ans');
  });
});

describe('pré-remplissage depuis la dernière séance (v12.1)', () => {
  it('meilleure série de la dernière séance, sans échauffement ni effort', async () => {
    const w = await log('seed-bench-press', 2, [{ weightKg: 40, reps: 12 }, { weightKg: 80, reps: 8, rpe: 9 }, { weightKg: 77.5, reps: 8 }]);
    const sets = await db.sets.where('workoutId').equals(w.id).toArray();
    await db.sets.update(sets.find((s) => s.weightKg === 40)!.id, { isWarmup: true });
    const prefill = prefillFromLastSession(await getLastPerformance('seed-bench-press'), 'weighted');
    expect(prefill).toEqual({ weightKg: 80, addedWeightKg: 0, reps: 8, durationSec: 0, distanceMeters: null });
    expect(prefillFromLastSession([], 'weighted')).toBeNull();
  });

  it('séance active et Carnet utilisent la dernière séance ; sélecteur : sections et ligne « Dernière »', async () => {
    const view = (await import('../views/WorkoutActiveView.tsx?raw')).default as string;
    expect(view).toContain('prefillFromLastSession(prev, exercise.trackingMode) ??');
    const editor = (await import('../components/PastWorkoutEditor.tsx?raw')).default as string;
    expect(editor).toContain('prefillFromLastSession(await getLastPerformance(');
    const picker = (await import('../components/ExercisePicker.tsx?raw')).default as string;
    for (const t of ['Mes exercices', 'Autres exercices', 'splitByHistory(results, lastAt)', 'formatLastPerformance(last, e.trackingMode, now)', 'useLiveQuery(getExerciseReferences']) expect(picker).toContain(t);
  });
});
