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

export const SEED_EXERCISES: readonly Exercise[] = [
  // Machines
  ex('leg-press', 'Presse à cuisses', 'machine', ['quads', 'glutes']),
  ex('leg-extension', 'Leg extension', 'machine', ['quads']),
  ex('seated-leg-curl', 'Leg curl assis', 'machine', ['hamstrings']),
  ex('lying-leg-curl', 'Leg curl allongé', 'machine', ['hamstrings']),
  ex('hip-abduction', 'Abducteurs (machine)', 'machine', ['abductors', 'glutes']),
  ex('hip-adduction', 'Adducteurs (machine)', 'machine', ['adductors']),
  ex('calf-raise-machine', 'Mollets debout (machine)', 'machine', ['calves']),
  ex('hip-thrust-machine', 'Hip thrust (machine)', 'machine', ['glutes', 'hamstrings']),
  ex('smith-squat', 'Squat à la Smith machine', 'machine', ['quads', 'glutes']),
  ex('chest-press', 'Développé couché (machine)', 'machine', ['chest', 'triceps']),
  ex('pec-deck', 'Pec deck / butterfly', 'machine', ['chest']),
  ex('cable-crossover', 'Vis-à-vis à la poulie', 'machine', ['chest']),
  ex('lat-pulldown', 'Tirage vertical', 'machine', ['back', 'biceps']),
  ex('seated-row', 'Rowing assis (machine)', 'machine', ['back', 'biceps']),
  ex('cable-row', 'Tirage horizontal à la poulie', 'machine', ['back', 'biceps']),
  ex('shoulder-press-machine', 'Développé épaules (machine)', 'machine', ['shoulders', 'triceps']),
  ex('lateral-raise-machine', 'Élévations latérales (machine)', 'machine', ['shoulders']),
  ex('reverse-fly-machine', 'Oiseau (machine)', 'machine', ['shoulders', 'back']),
  ex('triceps-pushdown', 'Extension triceps à la poulie haute', 'machine', ['triceps']),
  ex('cable-curl', 'Curl biceps à la poulie', 'machine', ['biceps']),
  ex('ab-crunch-machine', 'Crunch (machine)', 'machine', ['core']),

  // Poids libres
  ex('bench-press', 'Développé couché (barre)', 'free-weight', ['chest', 'triceps', 'shoulders']),
  ex('incline-db-press', 'Développé incliné (haltères)', 'free-weight', ['chest', 'shoulders']),
  ex('back-squat', 'Squat (barre)', 'free-weight', ['quads', 'glutes']),
  ex('deadlift', 'Soulevé de terre', 'free-weight', ['back', 'hamstrings', 'glutes']),
  ex('romanian-deadlift', 'Soulevé de terre roumain', 'free-weight', ['hamstrings', 'glutes']),
  ex('overhead-press', 'Développé militaire', 'free-weight', ['shoulders', 'triceps']),
  ex('barbell-row', 'Rowing barre', 'free-weight', ['back', 'biceps']),
  ex('db-curl', 'Curl haltères', 'free-weight', ['biceps']),
  ex('hammer-curl', 'Curl marteau', 'free-weight', ['biceps', 'forearms']),
  ex('db-triceps-extension', 'Extension triceps (haltère)', 'free-weight', ['triceps']),
  ex('db-lateral-raise', 'Élévations latérales (haltères)', 'free-weight', ['shoulders']),
  ex('db-lunge', 'Fentes (haltères)', 'free-weight', ['quads', 'glutes']),
  ex('barbell-hip-thrust', 'Hip thrust (barre)', 'free-weight', ['glutes']),
  ex('shrug', 'Shrugs (haltères)', 'free-weight', ['back']),

  // Poids du corps
  ex('pull-up', 'Tractions', 'bodyweight', ['back', 'biceps']),
  ex('dip', 'Dips', 'bodyweight', ['chest', 'triceps']),
  ex('push-up', 'Pompes', 'bodyweight', ['chest', 'triceps']),
  ex('diamond-push-up', 'Pompes diamant', 'bodyweight', ['triceps', 'chest']),
  ex('air-squat', 'Squat au poids du corps', 'bodyweight', ['quads', 'glutes']),
  ex('back-extension', 'Extensions lombaires', 'bodyweight', ['back', 'glutes']),
  ex('hanging-leg-raise', 'Relevés de jambes suspendu', 'bodyweight', ['core']),
  ex('crunch', 'Crunchs', 'bodyweight', ['core']),
  ex('burpee', 'Burpees', 'bodyweight', ['full-body']),
  ex('plank', 'Gainage', 'bodyweight', ['core'], 'duration'),
  ex('side-plank', 'Gainage latéral', 'bodyweight', ['core'], 'duration'),
  ex('mountain-climber', 'Mountain climbers', 'bodyweight', ['core', 'full-body'], 'duration'),

  // Cardio
  ex('jump-rope', 'Corde à sauter', 'cardio', ['calves', 'full-body']),
  ex('sprint', 'Sprint', 'cardio', ['quads', 'hamstrings', 'glutes']),
  ex('treadmill', 'Tapis de course', 'cardio', ['full-body']),
  ex('bike', 'Vélo', 'cardio', ['quads']),
  ex('rower', 'Rameur', 'cardio', ['back', 'full-body']),
  ex('elliptical', 'Vélo elliptique', 'cardio', ['full-body']),
  ex('stair-climber', 'Escalier (stepper)', 'cardio', ['glutes', 'quads']),
];
