import { legacyRoles, orderedMuscles, type MuscleRoles } from '../utils/muscleRoles';
import type {
  Exercise,
  ExerciseCategory,
  MuscleGroup,
  TemplateEnvironment,
  TemplateItem,
  TrackingMode,
  WorkoutTemplate,
} from '../types/workout';

/**
 * Bibliothèque initiale : machines courantes des salles grand public (type Basic-Fit),
 * poids libres, poids du corps et cardio. Identifiants stables (`seed-…`, `tpl-…`) pour
 * que les exports / imports restent cohérents d'un appareil à l'autre.
 */

/** Modalité par défaut d'une catégorie (utilisée aussi pour les exercices créés). */
export const DEFAULT_MODE_BY_CATEGORY: Readonly<Record<ExerciseCategory, TrackingMode>> = {
  machine: 'weighted',
  'free-weight': 'weighted',
  bodyweight: 'bodyweight',
  cardio: 'timed',
};

/** Lieu par défaut d'une catégorie (V8). */
export const DEFAULT_ENVIRONMENT_BY_CATEGORY: Readonly<Record<ExerciseCategory, TemplateEnvironment>> = {
  machine: 'gym',
  'free-weight': 'gym',
  bodyweight: 'home',
  cardio: 'gym',
};

/** Exercices de la bibliothèque pratiqués dehors. */
const OUTDOOR = new Set(['sprint', 'jump-rope', 'run']);

/**
 * Rôles explicites (V9.1) : principaux, secondaires, stabilisateurs / préhension (22 %).
 * Les autres exercices : 1er muscle principal, suivants secondaires.
 */
const P = 'primary' as const;
const S = 'secondary' as const;
const T = 'tertiary' as const;
const SEED_ROLES: Readonly<Record<string, MuscleRoles>> = {
  'barbell-row': { lats: P, back_upper: S, biceps: S, shoulders: S, forearms: T },
  'lat-pulldown': { lats: P, back_upper: S, biceps: S, forearms: T },
  'seated-row': { back_upper: P, lats: S, biceps: S, shoulders: S, forearms: T },
  'cable-row': { back_upper: P, lats: S, biceps: S, shoulders: S, forearms: T },
  'pull-up': { lats: P, back_upper: S, biceps: S, forearms: T },
  deadlift: { hamstrings: P, glutes: P, back_upper: S, quads: S, forearms: T },
  'romanian-deadlift': { hamstrings: P, glutes: S, back_upper: S, forearms: T },
  shrug: { back_upper: P, forearms: T },
  'db-curl': { biceps: P, forearms: T },
  'barbell-curl': { biceps: P, forearms: T },
  'cable-curl': { biceps: P, forearms: T },
  // Curl marteau : le long supinateur (avant-bras) travaille fortement, il reste secondaire.
  'hammer-curl': { biceps: P, forearms: S },
  'hanging-leg-raise': { abs: P, forearms: T },
  rower: { back_upper: P, lats: S, quads: S, hamstrings: S, biceps: T, forearms: T },
  'wrist-curl': { forearms: P },
};

function ex(
  slug: string,
  name: string,
  category: ExerciseCategory,
  muscles: MuscleGroup[],
  trackingMode: TrackingMode = DEFAULT_MODE_BY_CATEGORY[category],
  tracksDistance = false,
): Exercise {
  const muscleRoles = SEED_ROLES[slug] ?? legacyRoles(muscles);
  return {
    id: `seed-${slug}`,
    name,
    category,
    muscles: orderedMuscles(muscleRoles),
    muscleRoles,
    trackingMode,
    tracksDistance,
    environment: OUTDOOR.has(slug) ? 'outdoor' : DEFAULT_ENVIRONMENT_BY_CATEGORY[category],
    isCustom: false,
    createdAt: 0,
  };
}

/**
 * Muscles : le PREMIER est le muscle principal (poids 1), les suivants sont
 * secondaires (poids 0,5) dans le calcul de fatigue (src/utils/muscleFatigue.ts).
 */
export const SEED_EXERCISES: readonly Exercise[] = [
  // Machines
  ex('leg-press', 'Presse à cuisses', 'machine', ['quads', 'glutes', 'hamstrings']),
  ex('leg-extension', 'Leg extension', 'machine', ['quads']),
  ex('seated-leg-curl', 'Leg curl assis', 'machine', ['hamstrings', 'calves']),
  ex('lying-leg-curl', 'Leg curl allongé', 'machine', ['hamstrings', 'calves']),
  ex('hip-abduction', 'Abducteurs (machine)', 'machine', ['glutes']),
  ex('hip-adduction', 'Adducteurs (machine)', 'machine', ['quads']),
  ex('calf-raise-machine', 'Mollets debout (machine)', 'machine', ['calves']),
  ex('hip-thrust-machine', 'Hip thrust (machine)', 'machine', ['glutes', 'hamstrings']),
  ex('smith-squat', 'Squat à la Smith machine', 'machine', ['quads', 'glutes', 'hamstrings']),
  ex('chest-press', 'Développé couché (machine)', 'machine', ['chest', 'triceps', 'shoulders']),
  ex('pec-deck', 'Pec deck / butterfly', 'machine', ['chest', 'shoulders']),
  ex('cable-crossover', 'Vis-à-vis à la poulie', 'machine', ['chest', 'shoulders']),
  ex('lat-pulldown', 'Tirage vertical', 'machine', ['lats', 'biceps', 'back_upper', 'forearms']),
  ex('seated-row', 'Rowing assis (machine)', 'machine', ['back_upper', 'lats', 'biceps', 'shoulders', 'forearms']),
  ex('cable-row', 'Tirage horizontal à la poulie', 'machine', ['back_upper', 'lats', 'biceps', 'shoulders', 'forearms']),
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
  ex('deadlift', 'Soulevé de terre', 'free-weight', ['hamstrings', 'glutes', 'back_upper', 'quads', 'forearms']),
  ex('romanian-deadlift', 'Soulevé de terre roumain', 'free-weight', ['hamstrings', 'glutes', 'back_upper', 'forearms']),
  ex('overhead-press', 'Développé militaire', 'free-weight', ['shoulders', 'triceps', 'back_upper']),
  ex('barbell-row', 'Rowing barre', 'free-weight', ['back_upper', 'lats', 'biceps', 'shoulders', 'forearms']),
  ex('db-curl', 'Curl haltères', 'free-weight', ['biceps', 'forearms']),
  ex('barbell-curl', 'Curl barre', 'free-weight', ['biceps', 'forearms']),
  ex('hammer-curl', 'Curl marteau', 'free-weight', ['biceps', 'forearms']),
  ex('wrist-curl', 'Curl poignets (haltères)', 'free-weight', ['forearms']),
  ex('db-triceps-extension', 'Extension triceps (haltère)', 'free-weight', ['triceps']),
  ex('db-lateral-raise', 'Élévations latérales (haltères)', 'free-weight', ['shoulders']),
  ex('db-lunge', 'Fentes (haltères)', 'free-weight', ['quads', 'glutes', 'hamstrings']),
  ex('barbell-hip-thrust', 'Hip thrust (barre)', 'free-weight', ['glutes', 'hamstrings']),
  ex('shrug', 'Shrugs (haltères)', 'free-weight', ['back_upper', 'forearms']),

  // Poids du corps
  ex('pull-up', 'Tractions', 'bodyweight', ['lats', 'biceps', 'back_upper', 'forearms']),
  ex('dip', 'Dips', 'bodyweight', ['chest', 'triceps', 'shoulders']),
  ex('push-up', 'Pompes', 'bodyweight', ['chest', 'triceps', 'shoulders', 'abs']),
  ex('diamond-push-up', 'Pompes diamant', 'bodyweight', ['triceps', 'chest']),
  ex('air-squat', 'Squat au poids du corps', 'bodyweight', ['quads', 'glutes']),
  ex('back-extension', 'Extensions lombaires', 'bodyweight', ['glutes', 'hamstrings']),
  ex('hanging-leg-raise', 'Relevés de jambes suspendu', 'bodyweight', ['abs', 'forearms']),
  ex('crunch', 'Crunchs', 'bodyweight', ['abs']),
  ex('burpee', 'Burpees', 'bodyweight', ['quads', 'chest', 'shoulders', 'triceps', 'abs']),
  ex('plank', 'Gainage', 'bodyweight', ['abs', 'shoulders'], 'timed'),
  ex('side-plank', 'Gainage latéral', 'bodyweight', ['abs', 'glutes'], 'timed'),
  ex('mountain-climber', 'Mountain climbers', 'bodyweight', ['abs', 'shoulders'], 'timed'),

  // Cardio
  ex('jump-rope', 'Corde à sauter', 'cardio', ['calves']),
  ex('sprint', 'Sprint', 'cardio', ['quads', 'hamstrings', 'glutes', 'calves'], 'timed', true),
  ex('run', 'Course à pied', 'cardio', ['quads', 'hamstrings', 'calves', 'glutes'], 'timed', true),
  ex('treadmill', 'Tapis de course', 'cardio', ['quads', 'calves', 'hamstrings'], 'timed', true),
  ex('bike', 'Vélo', 'cardio', ['quads', 'glutes', 'calves'], 'timed', true),
  ex('rower', 'Rameur', 'cardio', ['back_upper', 'lats', 'quads', 'hamstrings', 'biceps', 'forearms'], 'timed', true),
  ex('elliptical', 'Vélo elliptique', 'cardio', ['quads', 'glutes']),
  ex('stair-climber', 'Escalier (stepper)', 'cardio', ['glutes', 'quads', 'calves']),
];

// ───────────────────────────── Modèles de séances (V4) ─────────────────────────────

const reps = (exercise: string, sets: number, min: number, max: number, restSec: number): TemplateItem => ({
  exerciseId: `seed-${exercise}`,
  sets,
  repsMin: min,
  repsMax: max,
  durationSec: null,
  distanceMeters: null,
  restSec,
});

const timed = (
  exercise: string,
  sets: number,
  durationSec: number | null,
  restSec: number,
  distanceMeters: number | null = null,
): TemplateItem => ({
  exerciseId: `seed-${exercise}`,
  sets,
  repsMin: null,
  repsMax: null,
  durationSec,
  distanceMeters,
  restSec,
});

const tpl = (
  slug: string,
  name: string,
  environment: TemplateEnvironment,
  estimatedMinutes: number,
  items: TemplateItem[],
): WorkoutTemplate => ({ id: `tpl-${slug}`, name, environment, estimatedMinutes, items, isCustom: false });

export const SEED_TEMPLATES: readonly WorkoutTemplate[] = [
  // Salle
  tpl('gym-push', 'Haut du corps · Poussée', 'gym', 50, [
    reps('bench-press', 4, 6, 10, 150),
    reps('incline-db-press', 3, 8, 12, 120),
    reps('shoulder-press-machine', 3, 8, 12, 90),
    reps('db-lateral-raise', 3, 12, 15, 60),
    reps('triceps-pushdown', 3, 10, 15, 60),
  ]),
  tpl('gym-pull', 'Haut du corps · Tirage', 'gym', 50, [
    reps('lat-pulldown', 4, 8, 12, 120),
    reps('seated-row', 3, 8, 12, 90),
    reps('pull-up', 3, 5, 10, 120),
    reps('reverse-fly-machine', 3, 12, 15, 60),
    reps('db-curl', 3, 10, 12, 60),
  ]),
  tpl('gym-legs', 'Jambes', 'gym', 55, [
    reps('back-squat', 4, 5, 8, 180),
    reps('leg-press', 3, 10, 12, 120),
    reps('romanian-deadlift', 3, 8, 10, 120),
    reps('seated-leg-curl', 3, 10, 15, 60),
    reps('calf-raise-machine', 4, 12, 15, 60),
  ]),

  // Maison
  tpl('home-full-body', 'Poids du corps · Full body', 'home', 30, [
    reps('push-up', 4, 10, 20, 60),
    reps('air-squat', 4, 15, 25, 60),
    reps('dip', 3, 8, 15, 90),
    timed('plank', 3, 45, 45),
    reps('burpee', 3, 10, 15, 60),
  ]),
  tpl('home-core', 'Gainage express', 'home', 15, [
    timed('plank', 3, 60, 30),
    timed('side-plank', 3, 30, 30),
    timed('mountain-climber', 3, 40, 30),
    reps('crunch', 3, 15, 20, 30),
  ]),

  // Extérieur
  tpl('outdoor-sprint-rope', 'Sprint & corde à sauter', 'outdoor', 25, [
    timed('jump-rope', 5, 60, 60),
    timed('sprint', 6, null, 120, 100),
    timed('mountain-climber', 3, 30, 45),
  ]),
  tpl('outdoor-street', 'Street workout', 'outdoor', 35, [
    reps('pull-up', 5, 5, 10, 120),
    reps('dip', 4, 8, 15, 90),
    reps('push-up', 3, 15, 25, 60),
    reps('hanging-leg-raise', 3, 10, 15, 60),
  ]),
];
