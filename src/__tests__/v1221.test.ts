/**
 * V12.2.1 : un seul référentiel musculaire (`src/data/muscles.ts`) pour l'onglet Corps, le
 * sélecteur d'exercices, le créateur, la feuille « = » et le copilote.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { addExercise, db, getMuscleFatigue, logPastWorkout, syncSeedExercises } from '../db/database';
import { SEED_EXERCISES } from '../db/seed';
import {
  MAP_MUSCLES,
  MUSCLE_GROUPS,
  MUSCLE_HEAD_LABELS,
  MUSCLE_PARENTS,
  mapMuscleInfo,
  mapMuscleOf,
  mapMusclesOfParent,
  muscleDisplayLabel,
} from '../types/workout';
import * as reference from '../data/muscles';
import { MUSCLE_FILTERS, searchExercises } from '../utils/exerciseSearch';
import { exercisesForMuscles } from '../utils/muscleFatigue';
import { musclesSummary } from '../utils/muscleRoles';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

describe('référentiel unique (v12.2.1)', () => {
  it('src/types/workout.ts réexporte le référentiel, sans copie', () => {
    expect(MUSCLE_GROUPS).toBe(reference.MUSCLE_GROUPS);
    expect(MUSCLE_PARENTS).toBe(reference.MUSCLE_PARENTS);
    expect(MAP_MUSCLES).toBe(reference.MAP_MUSCLES);
  });

  it('aucun autre fichier de src/ ne définit de libellés ou de listes de muscles', () => {
    const sources = import.meta.glob(['../**/*.{ts,tsx}', '!../__tests__/**', '!../data/muscles.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    const offenders = Object.entries(sources)
      .filter(([, code]) => /Record<MuscleGroup, string>|'Deltoïde latéral'|'Faisceau claviculaire|\['Pecs', /.test(code))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });

  it('chaque faisceau a un groupe parent et un muscle de la silhouette', () => {
    for (const m of MUSCLE_GROUPS) {
      expect(MUSCLE_PARENTS.some((p) => (p.muscles as readonly string[]).includes(m)), m).toBe(true);
      expect(mapMuscleInfo(mapMuscleOf(m)).muscles).toContain(m);
    }
    expect(mapMusclesOfParent('arms').map((g) => g.label)).toEqual(['Biceps', 'Triceps', 'Avant-bras']);
  });
});

describe('libellés comme sur la silhouette (v12.2.1)', () => {
  it('« Épaules · Deltoïde latéral », « Pectoraux · Faisceau claviculaire (haut) », « Triceps · Chef long »', () => {
    expect(muscleDisplayLabel('deltoid_lateral')).toBe('Épaules · Deltoïde latéral');
    expect(muscleDisplayLabel('chest_upper')).toBe('Pectoraux · Faisceau claviculaire (haut)');
    expect(muscleDisplayLabel('triceps_long')).toBe('Triceps · Chef long');
    expect(muscleDisplayLabel('traps_upper')).toBe('Trapèzes · Supérieurs');
    expect(muscleDisplayLabel('quads')).toBe('Quadriceps');
    expect(MUSCLE_HEAD_LABELS.triceps_lateral).toBe('Chefs latéral & médial');
  });

  it('cartes du sélecteur : jamais d’identifiant brut ni d’ancien groupe', () => {
    const lateral = SEED_EXERCISES.find((e) => e.id === 'seed-db-lateral-raise')!;
    expect(musclesSummary(lateral)).toBe('Épaules · Deltoïde latéral');
    for (const e of SEED_EXERCISES) {
      const text = musclesSummary(e);
      expect(text, e.name).not.toMatch(/\b(chest|shoulders|back_upper|abs|triceps|[a-z]+_[a-z_]+)\b/);
      expect(text, e.name).not.toBe('');
    }
  });

  it('puces : les 6 groupes parents puis Cardio, dérivées du référentiel', () => {
    expect(MUSCLE_FILTERS.map((f) => f.id)).toEqual([...MUSCLE_PARENTS.map((p) => p.id), 'cardio']);
    expect(MUSCLE_FILTERS.map((f) => f.label)).toEqual(['Épaules', 'Pectoraux', 'Dos', 'Bras', 'Jambes', 'Abdominaux', 'Cardio']);
  });

  it('filtre par faisceau précis dans un groupe', () => {
    const shoulders = searchExercises(SEED_EXERCISES, '', 'shoulders');
    const lateral = searchExercises(exercisesForMuscles(SEED_EXERCISES, ['deltoid_lateral']), '', 'shoulders');
    expect(lateral.length).toBeGreaterThan(0);
    expect(lateral.length).toBeLessThan(shoulders.length);
    expect(lateral.map((e) => e.name)).toContain('Élévations latérales (haltères)');
    expect(lateral.map((e) => e.name)).not.toContain('Oiseau (machine)');
  });
});

describe('exercice personnalisé aux faisceaux (v12.2.1)', () => {
  it('principal, secondaire et stabilisateur enregistrés ; visible sur la silhouette et dans la fatigue', async () => {
    const e = await addExercise({
      name: 'Élévations Y à la poulie',
      category: 'machine',
      muscles: [],
      muscleRoles: { deltoid_lateral: 'primary', traps_upper: 'secondary', forearms: 'tertiary' },
      trackingMode: 'weighted',
    });
    expect(e.muscleRoles).toEqual({ deltoid_lateral: 'primary', traps_upper: 'secondary', forearms: 'tertiary' });
    expect(e.muscles).toEqual(['deltoid_lateral', 'traps_upper', 'forearms']);
    // Corps : panneau Épaules (exercices ciblés) et zone colorée du deltoïde latéral.
    const all = await db.exercises.toArray();
    expect(exercisesForMuscles(all, mapMuscleInfo('shoulders').muscles).map((x) => x.id)).toContain(e.id);
    await logPastWorkout({
      startedAt: Date.now() - 3_600_000,
      title: null,
      templateId: null,
      entries: [{ exerciseId: e.id, sets: [1, 2, 3].map(() => ({ weightKg: 10, addedWeightKg: 0, reps: 12, durationSec: 0, distanceMeters: null, rpe: null })) }],
    });
    const fatigue = await getMuscleFatigue();
    expect(fatigue.deltoid_lateral.percent).toBeGreaterThan(0);
    expect(fatigue.deltoid_lateral.percent).toBeGreaterThan(fatigue.traps_upper.percent);
    expect(fatigue.deltoid_anterior.percent).toBe(0);
  });

  it('refusé sans faisceau principal', async () => {
    await expect(
      addExercise({ name: 'Sans principal', category: 'machine', muscles: [], muscleRoles: { traps_upper: 'secondary' }, trackingMode: 'weighted' }),
    ).rejects.toThrow(/principal/);
  });

  it('créateur : grille commune à trois niveaux, rangée par groupe puis par muscle', async () => {
    const creator = (await import('../components/ExerciseCreator.tsx?raw')).default as string;
    expect(creator).toContain('<MuscleRoleGrid');
    expect(creator).toContain('muscleRoles: roles');
    expect(creator).toContain('Stabilisateurs');
    const grid = (await import('../components/MuscleRoleGrid.tsx?raw')).default as string;
    expect(grid).toContain('mapMusclesOfParent(parent.id)');
  });
});
