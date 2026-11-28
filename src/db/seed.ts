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
  plyometrics: 'bodyweight',
};

/** Lieu par défaut d'une catégorie (V8). */
export const DEFAULT_ENVIRONMENT_BY_CATEGORY: Readonly<Record<ExerciseCategory, TemplateEnvironment>> = {
  machine: 'gym',
  'free-weight': 'gym',
  bodyweight: 'home',
  cardio: 'gym',
  plyometrics: 'home',
};

/** Exercices de la bibliothèque pratiqués dehors. */
const OUTDOOR = new Set(['sprint', 'jump-rope', 'run', 'interval-30-30']);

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
 * Exercice aux rôles explicites (V11.1) : principal, secondaires, stabilisateurs / préhension.
 * La liste `muscles` en découle (principaux d'abord).
 */
function exr(
  slug: string,
  name: string,
  category: ExerciseCategory,
  muscleRoles: MuscleRoles,
  trackingMode: TrackingMode = DEFAULT_MODE_BY_CATEGORY[category],
  tracksDistance = false,
  environment?: TemplateEnvironment,
): Exercise {
  return {
    id: `seed-${slug}`,
    name,
    category,
    muscles: orderedMuscles(muscleRoles),
    muscleRoles,
    trackingMode,
    tracksDistance,
    environment: environment ?? (OUTDOOR.has(slug) ? 'outdoor' : DEFAULT_ENVIRONMENT_BY_CATEGORY[category]),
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

  // ───── V11.1 : bibliothèque enrichie (rôles explicites ; avant-bras en stabilisateur sur les tirages et curls) ─────

  // Pectoraux / poussée
  exr('incline-bench-press', 'Développé incliné (barre)', 'free-weight', { chest: P, shoulders: S, triceps: S }),
  exr('decline-bench-press', 'Développé décliné (barre)', 'free-weight', { chest: P, triceps: S, shoulders: S }),
  exr('decline-db-press', 'Développé décliné (haltères)', 'free-weight', { chest: P, triceps: S, shoulders: S }),
  exr('db-fly', 'Écartés couchés (haltères)', 'free-weight', { chest: P, shoulders: S }),
  exr('incline-db-fly', 'Écartés inclinés (haltères)', 'free-weight', { chest: P, shoulders: S }),
  exr('db-pullover', 'Pull-over (haltère)', 'free-weight', { chest: P, lats: S, triceps: T }),
  exr('converging-chest-press', 'Développé convergent (machine)', 'machine', { chest: P, triceps: S, shoulders: S }),
  exr('decline-push-up', 'Pompes déclinées (pieds surélevés)', 'bodyweight', { chest: P, shoulders: S, triceps: S, abs: T }),
  exr('incline-push-up', 'Pompes inclinées (mains surélevées)', 'bodyweight', { chest: P, triceps: S, shoulders: S }),

  // Dos / tirage
  exr('close-grip-pulldown', 'Tirage vertical prise serrée neutre', 'machine', { lats: P, back_upper: S, biceps: S, forearms: T }),
  exr('underhand-pulldown', 'Tirage vertical prise supination', 'machine', { lats: P, biceps: S, back_upper: S, forearms: T }),
  exr('wide-cable-row', 'Tirage horizontal prise large', 'machine', { back_upper: P, lats: S, shoulders: S, biceps: S, forearms: T }),
  exr('t-bar-row', 'Rowing T-bar', 'free-weight', { back_upper: P, lats: S, biceps: S, shoulders: S, forearms: T }),
  exr('one-arm-db-row', 'Rowing haltère unilatéral', 'free-weight', { lats: P, back_upper: S, biceps: S, forearms: T }),
  exr('straight-arm-pulldown', 'Pull-over à la poulie haute', 'machine', { lats: P, triceps: T, abs: T, forearms: T }),
  exr('neutral-pull-up', 'Tractions prise neutre', 'bodyweight', { lats: P, biceps: S, back_upper: S, forearms: T }),
  exr('chin-up', 'Tractions supination', 'bodyweight', { lats: P, biceps: S, back_upper: S, forearms: T }),
  exr('face-pull', 'Face pull à la poulie', 'machine', { shoulders: P, back_upper: S, forearms: T }),
  exr('db-reverse-fly', 'Oiseau penché (haltères)', 'free-weight', { shoulders: P, back_upper: S }),

  // Épaules
  exr('seated-db-press', 'Développé militaire assis (haltères)', 'free-weight', { shoulders: P, triceps: S }),
  exr('cable-lateral-raise', 'Élévations latérales à la poulie', 'machine', { shoulders: P }),
  exr('db-front-raise', 'Élévations frontales (haltères)', 'free-weight', { shoulders: P, chest: T }),
  exr('cable-front-raise', 'Élévations frontales à la poulie', 'machine', { shoulders: P, chest: T }),
  exr('barbell-upright-row', 'Rowing menton (barre)', 'free-weight', { shoulders: P, back_upper: S, biceps: T, forearms: T }),
  exr('cable-upright-row', 'Rowing menton à la poulie', 'machine', { shoulders: P, back_upper: S, biceps: T, forearms: T }),
  exr('arnold-press', 'Arnold press (haltères)', 'free-weight', { shoulders: P, triceps: S }),

  // Bras
  exr('incline-db-curl', 'Curl incliné (haltères)', 'free-weight', { biceps: P, forearms: T }),
  exr('preacher-curl', 'Curl pupitre (Larry Scott)', 'free-weight', { biceps: P, forearms: T }),
  exr('concentration-curl', 'Curl concentré (haltère)', 'free-weight', { biceps: P, forearms: T }),
  exr('reverse-curl', 'Curl inversé (barre)', 'free-weight', { forearms: P, biceps: S }),
  exr('skullcrusher', 'Barre au front (skullcrusher)', 'free-weight', { triceps: P }),
  exr('overhead-cable-extension', 'Extension triceps derrière la tête (poulie)', 'machine', { triceps: P }),
  exr('triceps-kickback', 'Kickback triceps (haltère)', 'free-weight', { triceps: P }),
  exr('bench-dip', 'Dips entre deux bancs', 'bodyweight', { triceps: P, chest: S, shoulders: S }),
  exr('dead-hang', 'Dead hang (suspension barre fixe)', 'bodyweight', { forearms: P, lats: T, back_upper: T }, 'timed'),

  // Jambes & fessiers
  exr('front-squat', 'Front squat (barre)', 'free-weight', { quads: P, glutes: S, abs: T }),
  exr('bulgarian-split-squat', 'Squat bulgare (haltères)', 'free-weight', { quads: P, glutes: S, hamstrings: T }),
  exr('hack-squat', 'Hack squat (machine)', 'machine', { quads: P, glutes: S }),
  exr('walking-lunge', 'Fentes marchées (haltères)', 'free-weight', { quads: P, glutes: S, hamstrings: S }),
  exr('sumo-deadlift', 'Soulevé de terre sumo', 'free-weight', { glutes: P, quads: S, hamstrings: S, back_upper: S, forearms: T }),
  exr('good-morning', 'Good morning (barre)', 'free-weight', { hamstrings: P, glutes: S, back_upper: S }),
  exr('seated-calf-raise', 'Mollets assis (machine)', 'machine', { calves: P }),
  exr('leg-press-calf-raise', 'Mollets à la presse', 'machine', { calves: P }),

  // Street workout & poids du corps
  exr('muscle-up', 'Muscle-up (barre)', 'bodyweight', { lats: P, triceps: S, chest: S, biceps: S, forearms: T }),
  exr('australian-pull-up', 'Tractions australiennes', 'bodyweight', { back_upper: P, lats: S, biceps: S, forearms: T }),
  exr('l-sit', 'L-sit (équerre)', 'bodyweight', { abs: P, triceps: S, quads: T }, 'timed'),
  exr('tuck-planche', 'Planche tuck', 'bodyweight', { shoulders: P, chest: S, abs: S, triceps: T }, 'timed'),
  exr('straddle-planche', 'Planche straddle', 'bodyweight', { shoulders: P, chest: S, abs: S, triceps: T }, 'timed'),
  exr('handstand-push-up', 'Pompes en poirier (handstand push-up)', 'bodyweight', { shoulders: P, triceps: S, back_upper: T }),
  exr('dragon-flag', 'Dragon flag', 'bodyweight', { abs: P, back_upper: T, glutes: T }),
  exr('ab-wheel', 'Roue abdominale (ab wheel)', 'bodyweight', { abs: P, lats: T, shoulders: T }),
  exr('cable-crunch', 'Crunch à la poulie haute', 'machine', { abs: P }),
  exr('dynamic-plank', 'Gainage dynamique', 'bodyweight', { abs: P, shoulders: S }, 'timed'),

  // Cardio, explosivité & boxe
  exr('box-jump', 'Sauts sur boîte (box jumps)', 'plyometrics', { quads: P, glutes: S, calves: S }),
  exr('shadow-boxing', 'Shadow boxing (rounds)', 'cardio', { shoulders: P, abs: S, calves: T }, 'timed', false, 'home'),
  exr('heavy-bag', 'Sac de frappe (rounds)', 'cardio', { shoulders: P, abs: S, back_upper: T, triceps: T }, 'timed'),
  exr('interval-30-30', 'Fractionné 30/30', 'cardio', { quads: P, hamstrings: S, calves: S, glutes: S }, 'timed', true),
  exr('recumbent-bike', 'Vélo assis (semi-allongé)', 'cardio', { quads: P, glutes: S }, 'timed', true),
  exr('skierg', 'SkiErg', 'cardio', { lats: P, triceps: S, abs: S, back_upper: S }, 'timed', true),

  // ───── V11.4 : parc complet d'un club (Hammer Strength, Technogym, Matrix, poulies, street workout, cardio) ─────

  // Pectoraux
  exr('incline-converging-press', 'Développé incliné convergent (machine)', 'machine', { chest: P, shoulders: S, triceps: S }),
  exr('decline-machine-press', 'Développé décliné (machine)', 'machine', { chest: P, triceps: S, shoulders: S }),
  exr('smith-bench-press', 'Développé couché à la Smith machine', 'machine', { chest: P, triceps: S, shoulders: S }),
  exr('smith-incline-press', 'Développé incliné à la Smith machine', 'machine', { chest: P, shoulders: S, triceps: S }),
  exr('high-cable-fly', 'Écartés à la poulie haute (bas des pectoraux)', 'machine', { chest: P, shoulders: T }),
  exr('low-cable-fly', 'Écartés à la poulie basse (haut des pectoraux)', 'machine', { chest: P, shoulders: S }),
  exr('cable-chest-press', 'Développé assis à la poulie', 'machine', { chest: P, triceps: S, shoulders: S }),
  exr('seated-dip-machine', 'Dips assis (machine)', 'machine', { triceps: P, chest: S, shoulders: S }),

  // Dos & trapèzes
  exr('single-arm-pulldown', 'Tirage vertical unilatéral (poulie)', 'machine', { lats: P, biceps: S, back_upper: S, forearms: T }),
  exr('high-row-machine', 'Tirage dorsal convergent (machine)', 'machine', { lats: P, back_upper: S, biceps: S, forearms: T }),
  exr('iso-lat-pulldown', 'Tirage vertical iso-latéral (machine)', 'machine', { lats: P, back_upper: S, biceps: S, forearms: T }),
  exr('single-arm-cable-row', 'Tirage horizontal unilatéral (poulie basse)', 'machine', { lats: P, back_upper: S, biceps: S, forearms: T }),
  exr('low-row-machine', 'Rowing assis convergent (machine)', 'machine', { back_upper: P, lats: S, biceps: S, shoulders: S, forearms: T }),
  exr('chest-supported-row', 'Rowing buste appuyé (machine)', 'machine', { back_upper: P, lats: S, shoulders: S, biceps: S, forearms: T }),
  exr('pendlay-row', 'Rowing Pendlay (barre)', 'free-weight', { back_upper: P, lats: S, biceps: S, shoulders: S, hamstrings: T, forearms: T }),
  exr('assisted-pull-up', 'Tractions assistées (machine)', 'machine', { lats: P, biceps: S, back_upper: S, forearms: T }),
  exr('barbell-shrug', 'Shrugs (barre)', 'free-weight', { back_upper: P, forearms: T }),
  exr('machine-shrug', 'Shrugs (machine)', 'machine', { back_upper: P, forearms: T }),
  exr('back-extension-machine', 'Extensions lombaires (machine)', 'machine', { glutes: P, hamstrings: S, back_upper: S }),

  // Épaules
  exr('smith-shoulder-press', 'Développé épaules à la Smith machine', 'machine', { shoulders: P, triceps: S }),
  exr('converging-shoulder-press', 'Développé épaules convergent (machine)', 'machine', { shoulders: P, triceps: S }),
  exr('viking-press', 'Viking press (landmine)', 'free-weight', { shoulders: P, triceps: S, chest: T }),
  exr('seated-lateral-raise', 'Élévations latérales assis (haltères)', 'free-weight', { shoulders: P }),
  exr('plate-front-raise', 'Élévations frontales (disque)', 'free-weight', { shoulders: P, chest: T, forearms: T }),
  exr('cable-reverse-fly', 'Oiseau à la poulie vis-à-vis', 'machine', { shoulders: P, back_upper: S }),
  exr('cable-external-rotation', 'Rotation externe à la poulie (coiffe des rotateurs)', 'machine', { shoulders: P, back_upper: T }),

  // Bras
  exr('ez-curl', 'Curl barre EZ', 'free-weight', { biceps: P, forearms: T }),
  exr('machine-preacher-curl', 'Curl pupitre (machine)', 'machine', { biceps: P, forearms: T }),
  exr('spider-curl', 'Curl araignée (spider curl)', 'free-weight', { biceps: P, forearms: T }),
  exr('cable-hammer-curl', 'Curl marteau à la poulie (corde)', 'machine', { biceps: P, forearms: S }),
  exr('single-arm-pushdown', 'Extension triceps unilatérale à la poulie haute', 'machine', { triceps: P }),
  exr('triceps-extension-machine', 'Extension triceps (machine)', 'machine', { triceps: P }),
  exr('triceps-press-machine', 'Triceps press assis (machine)', 'machine', { triceps: P, chest: S, shoulders: T }),
  exr('cable-kickback', 'Kickback triceps à la poulie', 'machine', { triceps: P }),
  exr('close-grip-bench', 'Développé couché prise serrée (barre)', 'free-weight', { triceps: P, chest: S, shoulders: S }),
  exr('reverse-wrist-curl', 'Extension des poignets (haltères)', 'free-weight', { forearms: P }),
  exr('wrist-roller', "Bobine d'Andrieu (wrist roller)", 'free-weight', { forearms: P, shoulders: T }),

  // Jambes & fessiers
  exr('goblet-squat', 'Goblet squat (haltère / kettlebell)', 'free-weight', { quads: P, glutes: S, abs: T }),
  exr('pendulum-squat', 'Pendulum squat (machine)', 'machine', { quads: P, glutes: S }),
  exr('v-squat', 'V-squat (machine)', 'machine', { quads: P, glutes: S, hamstrings: T }),
  exr('belt-squat', 'Belt squat (squat ceinture)', 'machine', { quads: P, glutes: S }),
  exr('horizontal-leg-press', 'Presse à cuisses horizontale', 'machine', { quads: P, glutes: S, hamstrings: S }),
  exr('single-leg-press', 'Presse à cuisses unilatérale', 'machine', { quads: P, glutes: S }),
  exr('sissy-squat', 'Sissy squat', 'bodyweight', { quads: P, abs: T }),
  exr('reverse-lunge', 'Fentes arrière (haltères)', 'free-weight', { quads: P, glutes: S, hamstrings: S }),
  exr('step-up', 'Montées sur banc (step-ups)', 'free-weight', { quads: P, glutes: S }),
  exr('stiff-leg-deadlift', 'Soulevé de terre jambes tendues', 'free-weight', { hamstrings: P, glutes: S, back_upper: S, forearms: T }),
  exr('standing-leg-curl', 'Leg curl debout unilatéral (machine)', 'machine', { hamstrings: P, calves: S }),
  exr('glute-ham-raise', 'Glute ham raise (GHR)', 'bodyweight', { hamstrings: P, glutes: S, calves: T }),
  exr('reverse-hyper', 'Reverse hyperextension', 'machine', { glutes: P, hamstrings: S, back_upper: T }),
  exr('glute-press', 'Presse à fessiers (machine)', 'machine', { glutes: P, hamstrings: S }),
  exr('standing-abduction', 'Abduction de hanche debout (poulie)', 'machine', { glutes: P }),
  exr('cable-glute-kickback', 'Kickback fessier à la poulie basse', 'machine', { glutes: P, hamstrings: S }),
  exr('db-calf-raise', 'Mollets debout (haltères)', 'free-weight', { calves: P }),

  // Abdominaux, gainage & street workout
  exr('ring-muscle-up', 'Muscle-up (anneaux)', 'bodyweight', { lats: P, triceps: S, chest: S, biceps: S, forearms: T }),
  exr('ring-dip', 'Dips aux anneaux', 'bodyweight', { chest: P, triceps: S, shoulders: S }),
  exr('archer-push-up', 'Pompes archer', 'bodyweight', { chest: P, triceps: S, shoulders: S, abs: T }),
  exr('clap-push-up', 'Pompes claquées (explosives)', 'bodyweight', { chest: P, triceps: S, shoulders: S }),
  exr('front-lever', 'Front lever (maintien)', 'bodyweight', { lats: P, abs: S, back_upper: S, forearms: T }, 'timed'),
  exr('hanging-knee-raise', 'Relevés de genoux suspendu', 'bodyweight', { abs: P, forearms: T }),
  exr('lying-leg-raise', 'Relevés de jambes allongé', 'bodyweight', { abs: P }),
  exr('reverse-crunch', 'Crunch inversé', 'bodyweight', { abs: P }),
  exr('russian-twist', 'Rotations russes (russian twists)', 'bodyweight', { abs: P }),
  exr('pallof-press', 'Pallof press (anti-rotation à la poulie)', 'machine', { abs: P, shoulders: T }),
  exr('side-bend', 'Flexions latérales du buste (haltère)', 'free-weight', { abs: P, forearms: T }),
  exr('hollow-hold', 'Gainage cuillère (hollow body hold)', 'bodyweight', { abs: P }, 'timed'),

  // Cardio, explosivité & sports de combat
  exr('incline-walk', 'Marche inclinée sur tapis', 'cardio', { glutes: P, calves: S, hamstrings: S }, 'timed', true),
  exr('curved-treadmill', 'Tapis de course incurvé', 'cardio', { quads: P, hamstrings: S, calves: S, glutes: S }, 'timed', true),
  exr('arm-bike', 'Vélo à bras (arm bike)', 'cardio', { shoulders: P, triceps: S, biceps: S }, 'timed'),
  exr('assault-bike', 'Assault Bike (vélo à air)', 'cardio', { quads: P, shoulders: S, glutes: S }, 'timed', true),
  exr('double-unders', 'Sauts à la corde (double-unders)', 'cardio', { calves: P, shoulders: T }, 'bodyweight', false, 'home'),
  exr('sled-push', 'Traîneau (sled push / pull)', 'cardio', { quads: P, glutes: S, calves: S }, 'timed', true),
  exr('wall-ball', 'Wall balls (médecine-ball)', 'cardio', { quads: P, shoulders: S, glutes: S }, 'weighted'),
  exr('battle-ropes', 'Battle ropes (cordes ondulatoires)', 'cardio', { shoulders: P, abs: S, forearms: T }, 'timed'),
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
