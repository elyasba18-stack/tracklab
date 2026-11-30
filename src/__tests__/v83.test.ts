import { describe, expect, it } from 'vitest';
import { MUSCLE_GROUPS, type Exercise, type WorkoutSet } from '../types/workout';
import { formatChange, weeklyTraining } from '../utils/weekly';

const NOW = new Date(2026, 10, 27, 12).getTime(); // vendredi ; semaine du lundi 23
const day = (d: number, h = 18) => new Date(2026, 10, d, h).getTime();

const EXERCISES = new Map<string, Pick<Exercise, 'muscles' | 'trackingMode'>>([
  ['bench', { muscles: ['chest_mid', 'triceps_lateral', 'deltoid_anterior'], trackingMode: 'weighted' }],
  ['pull', { muscles: ['lats', 'biceps'], trackingMode: 'bodyweight' }],
  ['plank', { muscles: ['abs_rectus'], trackingMode: 'timed' }],
  ['squat', { muscles: ['quads', 'glutes'], trackingMode: 'weighted' }],
]);

let n = 0;
function set(exerciseId: string, at: number, values: Partial<WorkoutSet> = {}): WorkoutSet {
  return {
    id: `s${n++}`,
    workoutId: 'w',
    exerciseId,
    order: 0,
    weightKg: 0,
    addedWeightKg: 0,
    reps: 0,
    durationSec: 0,
    distanceMeters: null,
    bodyweightKg: null,
    rpe: null,
    completed: true,
    completedAt: at,
    ...values,
  };
}

const HISTORY: WorkoutSet[] = [
  // Cette semaine : 6 séries.
  ...[0, 1, 2].map(() => set('bench', day(24), { weightKg: 80, reps: 8 })),
  ...[0, 1].map(() => set('pull', day(26), { bodyweightKg: 80, addedWeightKg: 10, reps: 6 })),
  set('plank', day(26), { durationSec: 60 }),
  // Semaine passée : 2 séries.
  ...[0, 1].map(() => set('bench', day(18), { weightKg: 75, reps: 8 })),
  // Référence des charges (4 semaines avant lundi).
  set('pull', day(10), { bodyweightKg: 80, addedWeightKg: 5, reps: 6 }),
  set('squat', day(1), { weightKg: 100, reps: 5 }), // dans la référence (26 oct. → 22 nov.), pas refait cette semaine
  // Ignorées : non validée, future.
  set('bench', day(25), { weightKg: 200, reps: 8, completed: false, completedAt: null }),
  set('bench', day(29), { weightKg: 200, reps: 8 }),
];

describe('bilan de la semaine (v8.3)', () => {
  it('compte les séries et les compare à la semaine passée', () => {
    const w = weeklyTraining(HISTORY, EXERCISES, 80, NOW);
    expect(w.sets).toBe(6);
    expect(w.previousSets).toBe(2);
    expect(w.setsChangePct).toBe(200);
  });

  it('mesure la progression des charges sur le 1RM estimé (médiane)', () => {
    const w = weeklyTraining(HISTORY, EXERCISES, 80, NOW);
    // Développé : 80×8 vs 75×8 → +6,7 % ; tractions : (80+10)×6 vs (80+5)×6 → +5,9 %.
    expect(w.loadExercises).toBe(2);
    expect(w.loadChangePct).toBe(6);
  });

  it('répartit les séries par muscle (principal 1, secondaire 0,5)', () => {
    const w = weeklyTraining(HISTORY, EXERCISES, 80, NOW);
    expect(w.setsByMuscle).toMatchObject({ chest_mid: 3, triceps_lateral: 1.5, deltoid_anterior: 1.5, lats: 2, biceps: 1, abs_rectus: 1, quads: 0 });
  });

  it('désigne le muscle à travailler : le moins de séries, puis le plus ancien', () => {
    const w = weeklyTraining(HISTORY, EXERCISES, 80, NOW);
    // Plusieurs muscles à 0 : on prend un muscle jamais travaillé avant les quadriceps (travaillés le 1er nov.).
    expect(w.lagging).toEqual({ muscle: 'deltoid_lateral', sets: 0 });

    // Tous les muscles couverts sauf un : c'est lui.
    const all = new Map(EXERCISES);
    // V12 : « full » couvre tous les faisceaux restants (21 faisceaux), trapèzes moyens en principal.
    const rest = MUSCLE_GROUPS.filter((m) => !['chest_mid', 'triceps_lateral', 'deltoid_anterior', 'lats', 'biceps', 'abs_rectus', 'traps_mid_rhomboids'].includes(m));
    all.set('full', { muscles: ['traps_mid_rhomboids', ...rest], trackingMode: 'weighted' });
    const covered = weeklyTraining([...HISTORY, set('full', day(25), { weightKg: 50, reps: 10 }), set('full', day(25), { weightKg: 50, reps: 10 })], all, 80, NOW);
    // Les faisceaux secondaires de « full », biceps et abdos sont à 1 série ;
    // biceps et abdos ont été travaillés plus récemment (26) : le premier des plus anciens (25) l'emporte.
    expect(covered.lagging).toEqual({ muscle: 'deltoid_lateral', sets: 1 });
  });

  it('reste neutre sans séance cette semaine', () => {
    const w = weeklyTraining(HISTORY.filter((s) => (s.completedAt ?? 0) < day(23, 0)), EXERCISES, 80, NOW);
    expect(w.sets).toBe(0);
    expect(w.setsChangePct).toBe(-100);
    expect(w.loadChangePct).toBeNull();
    expect(w.lagging).toBeNull();
    expect(weeklyTraining([], EXERCISES, 80, NOW).setsChangePct).toBeNull();
  });

  it('formate les écarts', () => {
    expect(formatChange(12)).toBe('+12 %');
    expect(formatChange(-4)).toBe('−4 %');
    expect(formatChange(0)).toBe('0 %');
    expect(formatChange(null)).toBe('—');
  });
});
