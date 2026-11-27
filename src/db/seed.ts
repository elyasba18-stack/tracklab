import type { Exercise, ExerciseCategory, MuscleGroup, TrackingMode } from '../types/workout';

/**
 * Bibliothèque initiale : machines courantes des salles grand public (type Basic-Fit),
 * poids libres, poids du corps et cardio. Identifiants stables (`seed-…`) pour que
 * les exports / imports restent cohérents d'un appareil à l'autre.
 */

const DEFAULT_TRACKING: Record<ExerciseCategory, TrackingMode> = {
  machine: 'weight-reps',
  'free-weight': 'weight-reps',
  bodyweight: 'reps',
  cardio: 'duration',
};

function ex(
  slug: string,
  name: string,
  category: ExerciseCategory,
  muscles: MuscleGroup[],
  tracking: TrackingMode = DEFAULT_TRACKING[category],
): Exercise {
  return { id: `seed-${slug}`, name, category, muscles, tracking, isCustom: false, createdAt: 0 };
}

/**
 * Muscles : le PREMIER est le muscle principal (poids 1), les suivants sont
 * secondaires (poids 0,5) dans le calcul de fatigue (src/utils/muscleFatigue.ts).
 */
export const SEED_EXERCISES: readonly Exercise[] = [
  // Machines
  ex('leg-press', 'Presse à cuisses', 'machine', ['quads', 'glutes', 'hamstrings']),
  ex('leg-extension', 'Leg extension', 'machine', ['quads']),
  ex('seated-leg-curl', 'Leg curl assis', 'machine', ['hamstrings']),
  ex('lying-leg-curl', 'Leg curl allongé', 'machine', ['hamstrings', 'calves']),
  ex('hip-abduction', 'Abducteurs (machine)', 'machine', ['glutes']),
  ex('hip-adduction', 'Adducteurs (machine)', 'machine', ['quads']),
  ex('calf-raise-machine', 'Mollets debout (machine)', 'machine', ['calves']),
  ex('hip-thrust-machine', 'Hip thrust (machine)', 'machine', ['glutes', 'hamstrings']),
  ex('smith-squat', 'Squat à la Smith machine', 'machine', ['quads', 'glutes', 'hamstrings']),
  ex('chest-press', 'Développé couché (machine)', 'machine', ['chest', 'triceps', 'shoulders']),
  ex('pec-deck', 'Pec deck / butterfly', 'machine', ['chest', 'shoulders']),
  ex('cable-crossover', 'Vis-à-vis à la poulie', 'machine', ['chest', 'shoulders']),
  ex('lat-pulldown', 'Tirage vertical', 'machine', ['lats', 'biceps', 'back_upper']),
  ex('seated-row', 'Rowing assis (machine)', 'machine', ['back_upper', 'lats', 'biceps']),
  ex('cable-row', 'Tirage horizontal à la poulie', 'machine', ['back_upper', 'lats', 'biceps']),
  ex('shoulder-press-machine', 'Développé épaules (machine)', 'machine', ['shoulders', 'triceps']),
  ex('lateral-raise-machine', 'Élévations latérales (machine)', 'machine', ['shoulders']),
  ex('reverse-fly-machine', 'Oiseau (machine)', 'machine', ['shoulders', 'back_upper']),
  ex('triceps-pushdown', 'Extension triceps à la poulie haute', 'machine', ['triceps']),
  ex('cable-curl', 'Curl biceps à la poulie', 'machine', ['biceps', 'forearms']),
  ex('ab-crunch-machine', 'Crunch (machine)', 'machine', ['abs']),

  // Poids libres
  ex('bench-press', 'Développé couché (barre)', 'free-weight', ['chest', 'triceps', 'shoulders']),
  ex('incline-db-press', 'Développé incliné (haltères)', 'free-weight', ['chest', 'shoulders', 'triceps']),
  ex('back-squat', 'Squat (barre)', 'free-weight', ['quads', 'glutes', 'hamstrings']),
  ex('deadlift', 'Soulevé de terre', 'free-weight', ['hamstrings', 'glutes', 'back_upper', 'forearms']),
  ex('romanian-deadlift', 'Soulevé de terre roumain', 'free-weight', ['hamstrings', 'glutes']),
  ex('overhead-press', 'Développé militaire', 'free-weight', ['shoulders', 'triceps']),
  ex('barbell-row', 'Rowing barre', 'free-weight', ['back_upper', 'lats', 'biceps']),
  ex('db-curl', 'Curl haltères', 'free-weight', ['biceps', 'forearms']),
  ex('hammer-curl', 'Curl marteau', 'free-weight', ['biceps', 'forearms']),
  ex('wrist-curl', 'Curl poignets (haltères)', 'free-weight', ['forearms']),
  ex('db-triceps-extension', 'Extension triceps (haltère)', 'free-weight', ['triceps']),
  ex('db-lateral-raise', 'Élévations latérales (haltères)', 'free-weight', ['shoulders']),
  ex('db-lunge', 'Fentes (haltères)', 'free-weight', ['quads', 'glutes', 'hamstrings']),
  ex('barbell-hip-thrust', 'Hip thrust (barre)', 'free-weight', ['glutes', 'hamstrings']),
  ex('shrug', 'Shrugs (haltères)', 'free-weight', ['back_upper', 'forearms']),

  // Poids du corps
  ex('pull-up', 'Tractions', 'bodyweight', ['lats', 'biceps', 'back_upper']),
  ex('dip', 'Dips', 'bodyweight', ['chest', 'triceps', 'shoulders']),
  ex('push-up', 'Pompes', 'bodyweight', ['chest', 'triceps', 'shoulders']),
  ex('diamond-push-up', 'Pompes diamant', 'bodyweight', ['triceps', 'chest']),
  ex('air-squat', 'Squat au poids du corps', 'bodyweight', ['quads', 'glutes']),
  ex('back-extension', 'Extensions lombaires', 'bodyweight', ['glutes', 'hamstrings']),
  ex('hanging-leg-raise', 'Relevés de jambes suspendu', 'bodyweight', ['abs', 'forearms']),
  ex('crunch', 'Crunchs', 'bodyweight', ['abs']),
  ex('burpee', 'Burpees', 'bodyweight', ['quads', 'chest', 'shoulders']),
  ex('plank', 'Gainage', 'bodyweight', ['abs'], 'duration'),
  ex('side-plank', 'Gainage latéral', 'bodyweight', ['abs'], 'duration'),
  ex('mountain-climber', 'Mountain climbers', 'bodyweight', ['abs', 'shoulders'], 'duration'),

  // Cardio
  ex('jump-rope', 'Corde à sauter', 'cardio', ['calves']),
  ex('sprint', 'Sprint', 'cardio', ['quads', 'hamstrings', 'glutes', 'calves']),
  ex('treadmill', 'Tapis de course', 'cardio', ['quads', 'calves', 'hamstrings']),
  ex('bike', 'Vélo', 'cardio', ['quads']),
  ex('rower', 'Rameur', 'cardio', ['back_upper', 'lats', 'quads']),
  ex('elliptical', 'Vélo elliptique', 'cardio', ['quads', 'glutes']),
  ex('stair-climber', 'Escalier (stepper)', 'cardio', ['glutes', 'quads', 'calves']),
];
