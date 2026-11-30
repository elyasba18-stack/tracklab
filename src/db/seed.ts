import { orderedMuscles, type MuscleRoles } from '../utils/muscleRoles';
import type {
  Exercise,
  ExerciseCategory,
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

/** Rôles (V9.1) : principal (100 %), secondaire (50 %), stabilisateur / préhension (22 %). */
const P = 'primary' as const;
const S = 'secondary' as const;
const T = 'tertiary' as const;

/**
 * Exercice aux rôles explicites, par faisceau musculaire (V12) : principal, secondaires,
 * stabilisateurs / préhension. La liste `muscles` en découle (principaux d'abord).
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
 * Bibliothèque par faisceaux (V12) : chaque exercice cible ses faisceaux exacts
 * (développé incliné → pectoraux claviculaires, élévations latérales → deltoïde latéral…).
 * Identifiants `seed-…` stables, jamais modifiés ni supprimés.
 */
export const SEED_EXERCISES: readonly Exercise[] = [
  // Machines
  exr('leg-press', 'Presse à cuisses', 'machine', { quads: P, glutes: S, hamstrings: S }),
  exr('leg-extension', 'Leg extension', 'machine', { quads: P }),
  exr('seated-leg-curl', 'Leg curl assis', 'machine', { hamstrings: P, calves: S }),
  exr('lying-leg-curl', 'Leg curl allongé', 'machine', { hamstrings: P, calves: S }),
  exr('hip-abduction', 'Abducteurs (machine)', 'machine', { glutes: P }),
  exr('hip-adduction', 'Adducteurs (machine)', 'machine', { adductors: P }),
  exr('calf-raise-machine', 'Mollets debout (machine)', 'machine', { calves: P }),
  exr('hip-thrust-machine', 'Hip thrust (machine)', 'machine', { glutes: P, hamstrings: S }),
  exr('smith-squat', 'Squat à la Smith machine', 'machine', { quads: P, glutes: S, hamstrings: S }),
  exr('chest-press', 'Développé couché (machine)', 'machine', { chest_mid: P, triceps_lateral: S, deltoid_anterior: S, chest_upper: S, chest_lower: S }),
  exr('pec-deck', 'Pec deck / butterfly', 'machine', { chest_mid: P, deltoid_anterior: S, chest_upper: S, chest_lower: S }),
  exr('cable-crossover', 'Vis-à-vis à la poulie', 'machine', { chest_mid: P, deltoid_anterior: S, chest_upper: S, chest_lower: S }),
  exr('lat-pulldown', 'Tirage vertical', 'machine', { lats: P, traps_mid_rhomboids: S, biceps: S, forearms: T }),
  exr('seated-row', 'Rowing assis (machine)', 'machine', { traps_mid_rhomboids: P, lats: S, biceps: S, deltoid_posterior: S, forearms: T }),
  exr('cable-row', 'Tirage horizontal à la poulie', 'machine', { traps_mid_rhomboids: P, lats: S, biceps: S, deltoid_posterior: S, forearms: T }),
  exr('shoulder-press-machine', 'Développé épaules (machine)', 'machine', { deltoid_anterior: P, deltoid_lateral: S, triceps_lateral: S }),
  exr('lateral-raise-machine', 'Élévations latérales (machine)', 'machine', { deltoid_lateral: P }),
  exr('reverse-fly-machine', 'Oiseau (machine)', 'machine', { deltoid_posterior: P, traps_mid_rhomboids: S }),
  exr('triceps-pushdown', 'Extension triceps à la poulie haute', 'machine', { triceps_lateral: P }),
  exr('cable-curl', 'Curl biceps à la poulie', 'machine', { biceps: P, forearms: T }),
  exr('ab-crunch-machine', 'Crunch (machine)', 'machine', { abs_rectus: P }),

  // Poids libres
  exr('bench-press', 'Développé couché (barre)', 'free-weight', { chest_mid: P, triceps_lateral: S, deltoid_anterior: S, chest_upper: S, chest_lower: S }),
  exr('incline-db-press', 'Développé incliné (haltères)', 'free-weight', { chest_upper: P, deltoid_anterior: S, triceps_lateral: S }),
  exr('back-squat', 'Squat (barre)', 'free-weight', { quads: P, glutes: S, hamstrings: S }),
  exr('deadlift', 'Soulevé de terre', 'free-weight', { hamstrings: P, glutes: P, lower_back: S, quads: S, forearms: T }),
  exr('romanian-deadlift', 'Soulevé de terre roumain', 'free-weight', { hamstrings: P, glutes: S, lower_back: S, forearms: T }),
  exr('overhead-press', 'Développé militaire', 'free-weight', { deltoid_anterior: P, deltoid_lateral: S, triceps_lateral: S, traps_upper: S }),
  exr('barbell-row', 'Rowing barre', 'free-weight', { lats: P, traps_mid_rhomboids: S, biceps: S, deltoid_posterior: S, forearms: T }),
  exr('db-curl', 'Curl haltères', 'free-weight', { biceps: P, forearms: T }),
  exr('barbell-curl', 'Curl barre', 'free-weight', { biceps: P, forearms: T }),
  exr('hammer-curl', 'Curl marteau', 'free-weight', { biceps: P, forearms: S }),
  exr('wrist-curl', 'Curl poignets (haltères)', 'free-weight', { forearms: P }),
  exr('db-triceps-extension', 'Extension triceps (haltère)', 'free-weight', { triceps_long: P, triceps_lateral: S }),
  exr('db-lateral-raise', 'Élévations latérales (haltères)', 'free-weight', { deltoid_lateral: P }),
  exr('db-lunge', 'Fentes (haltères)', 'free-weight', { quads: P, glutes: S, hamstrings: S }),
  exr('barbell-hip-thrust', 'Hip thrust (barre)', 'free-weight', { glutes: P, hamstrings: S }),
  exr('shrug', 'Shrugs (haltères)', 'free-weight', { traps_upper: P, forearms: T, traps_mid_rhomboids: T }),

  // Poids du corps
  exr('pull-up', 'Tractions', 'bodyweight', { lats: P, traps_mid_rhomboids: S, biceps: S, forearms: T }),
  exr('dip', 'Dips', 'bodyweight', { chest_lower: P, triceps_lateral: S, deltoid_anterior: S }),
  exr('push-up', 'Pompes', 'bodyweight', { chest_mid: P, triceps_lateral: S, deltoid_anterior: S, abs_rectus: S, chest_upper: S, chest_lower: S }),
  exr('diamond-push-up', 'Pompes diamant', 'bodyweight', { triceps_lateral: P, chest_mid: S, triceps_long: S }),
  exr('air-squat', 'Squat au poids du corps', 'bodyweight', { quads: P, glutes: S }),
  exr('back-extension', 'Extensions lombaires', 'bodyweight', { lower_back: P, glutes: S, hamstrings: S }),
  exr('hanging-leg-raise', 'Relevés de jambes suspendu', 'bodyweight', { abs_rectus: P, forearms: T }),
  exr('crunch', 'Crunchs', 'bodyweight', { abs_rectus: P }),
  exr('burpee', 'Burpees', 'bodyweight', { quads: P, chest_mid: S, deltoid_anterior: S, triceps_lateral: S, abs_rectus: S }),
  exr('plank', 'Gainage', 'bodyweight', { abs_rectus: P, deltoid_anterior: S, abs_obliques: S }, 'timed'),
  exr('side-plank', 'Gainage latéral', 'bodyweight', { abs_obliques: P, glutes: S }, 'timed'),
  exr('mountain-climber', 'Mountain climbers', 'bodyweight', { abs_rectus: P, deltoid_anterior: S }, 'timed'),

  // Cardio
  exr('jump-rope', 'Corde à sauter', 'cardio', { calves: P }),
  exr('sprint', 'Sprint', 'cardio', { quads: P, hamstrings: S, glutes: S, calves: S }, 'timed', true),
  exr('run', 'Course à pied', 'cardio', { quads: P, hamstrings: S, calves: S, glutes: S }, 'timed', true),
  exr('treadmill', 'Tapis de course', 'cardio', { quads: P, calves: S, hamstrings: S }, 'timed', true),
  exr('bike', 'Vélo', 'cardio', { quads: P, glutes: S, calves: S }, 'timed', true),
  exr('rower', 'Rameur', 'cardio', { traps_mid_rhomboids: P, lats: S, quads: S, hamstrings: S, biceps: T, forearms: T }, 'timed', true),
  exr('elliptical', 'Vélo elliptique', 'cardio', { quads: P, glutes: S }),
  exr('stair-climber', 'Escalier (stepper)', 'cardio', { glutes: P, quads: S, calves: S }),

  // ───── V11.1 : bibliothèque enrichie (rôles explicites ; avant-bras en stabilisateur sur les tirages et curls) ─────

  // Pectoraux / poussée
  exr('incline-bench-press', 'Développé incliné (barre)', 'free-weight', { chest_upper: P, deltoid_anterior: S, triceps_lateral: S }),
  exr('decline-bench-press', 'Développé décliné (barre)', 'free-weight', { chest_lower: P, triceps_lateral: S, deltoid_anterior: S }),
  exr('decline-db-press', 'Développé décliné (haltères)', 'free-weight', { chest_lower: P, triceps_lateral: S, deltoid_anterior: S }),
  exr('db-fly', 'Écartés couchés (haltères)', 'free-weight', { chest_mid: P, deltoid_anterior: S, chest_upper: S, chest_lower: S }),
  exr('incline-db-fly', 'Écartés inclinés (haltères)', 'free-weight', { chest_upper: P, deltoid_anterior: S }),
  exr('db-pullover', 'Pull-over (haltère)', 'free-weight', { chest_mid: P, lats: S, triceps_long: T }),
  exr('converging-chest-press', 'Développé convergent (machine)', 'machine', { chest_mid: P, triceps_lateral: S, deltoid_anterior: S, chest_upper: S, chest_lower: S }),
  exr('decline-push-up', 'Pompes déclinées (pieds surélevés)', 'bodyweight', { chest_upper: P, deltoid_anterior: S, triceps_lateral: S, abs_rectus: T }),
  exr('incline-push-up', 'Pompes inclinées (mains surélevées)', 'bodyweight', { chest_lower: P, triceps_lateral: S, deltoid_anterior: S }),

  // Dos / tirage
  exr('close-grip-pulldown', 'Tirage vertical prise serrée neutre', 'machine', { lats: P, traps_mid_rhomboids: S, biceps: S, forearms: T }),
  exr('underhand-pulldown', 'Tirage vertical prise supination', 'machine', { lats: P, biceps: S, traps_mid_rhomboids: S, forearms: T }),
  exr('wide-cable-row', 'Tirage horizontal prise large', 'machine', { traps_mid_rhomboids: P, lats: S, deltoid_posterior: S, biceps: S, forearms: T }),
  exr('t-bar-row', 'Rowing T-bar', 'free-weight', { traps_mid_rhomboids: P, lats: S, biceps: S, deltoid_posterior: S, forearms: T }),
  exr('one-arm-db-row', 'Rowing haltère unilatéral', 'free-weight', { lats: P, traps_mid_rhomboids: S, biceps: S, forearms: T }),
  exr('straight-arm-pulldown', 'Pull-over à la poulie haute', 'machine', { lats: P, triceps_long: T, abs_rectus: T, forearms: T }),
  exr('neutral-pull-up', 'Tractions prise neutre', 'bodyweight', { lats: P, biceps: S, traps_mid_rhomboids: S, forearms: T }),
  exr('chin-up', 'Tractions supination', 'bodyweight', { lats: P, biceps: S, traps_mid_rhomboids: S, forearms: T }),
  exr('face-pull', 'Face pull à la poulie', 'machine', { deltoid_posterior: P, traps_mid_rhomboids: S, forearms: T }),
  exr('db-reverse-fly', 'Oiseau penché (haltères)', 'free-weight', { deltoid_posterior: P, traps_mid_rhomboids: S }),

  // Épaules
  exr('seated-db-press', 'Développé militaire assis (haltères)', 'free-weight', { deltoid_anterior: P, deltoid_lateral: S, triceps_lateral: S }),
  exr('cable-lateral-raise', 'Élévations latérales à la poulie', 'machine', { deltoid_lateral: P }),
  exr('db-front-raise', 'Élévations frontales (haltères)', 'free-weight', { deltoid_anterior: P, chest_upper: T }),
  exr('cable-front-raise', 'Élévations frontales à la poulie', 'machine', { deltoid_anterior: P, chest_upper: T }),
  exr('barbell-upright-row', 'Rowing menton (barre)', 'free-weight', { deltoid_lateral: P, traps_upper: S, biceps: T, forearms: T }),
  exr('cable-upright-row', 'Rowing menton à la poulie', 'machine', { deltoid_lateral: P, traps_upper: S, biceps: T, forearms: T }),
  exr('arnold-press', 'Arnold press (haltères)', 'free-weight', { deltoid_anterior: P, deltoid_lateral: S, triceps_lateral: S }),

  // Bras
  exr('incline-db-curl', 'Curl incliné (haltères)', 'free-weight', { biceps: P, forearms: T }),
  exr('preacher-curl', 'Curl pupitre (Larry Scott)', 'free-weight', { biceps: P, forearms: T }),
  exr('concentration-curl', 'Curl concentré (haltère)', 'free-weight', { biceps: P, forearms: T }),
  exr('reverse-curl', 'Curl inversé (barre)', 'free-weight', { forearms: P, biceps: S }),
  exr('skullcrusher', 'Barre au front (skullcrusher)', 'free-weight', { triceps_long: P, triceps_lateral: S }),
  exr('overhead-cable-extension', 'Extension triceps derrière la tête (poulie)', 'machine', { triceps_long: P, triceps_lateral: S }),
  exr('triceps-kickback', 'Kickback triceps (haltère)', 'free-weight', { triceps_lateral: P }),
  exr('bench-dip', 'Dips entre deux bancs', 'bodyweight', { triceps_lateral: P, chest_lower: S, deltoid_anterior: S }),
  exr('dead-hang', 'Dead hang (suspension barre fixe)', 'bodyweight', { forearms: P, lats: T, traps_mid_rhomboids: T }, 'timed'),

  // Jambes & fessiers
  exr('front-squat', 'Front squat (barre)', 'free-weight', { quads: P, glutes: S, abs_rectus: T }),
  exr('bulgarian-split-squat', 'Squat bulgare (haltères)', 'free-weight', { quads: P, glutes: S, hamstrings: T }),
  exr('hack-squat', 'Hack squat (machine)', 'machine', { quads: P, glutes: S }),
  exr('walking-lunge', 'Fentes marchées (haltères)', 'free-weight', { quads: P, glutes: S, hamstrings: S }),
  exr('sumo-deadlift', 'Soulevé de terre sumo', 'free-weight', { glutes: P, quads: S, hamstrings: S, lower_back: S, adductors: S, forearms: T }),
  exr('good-morning', 'Good morning (barre)', 'free-weight', { hamstrings: P, glutes: S, lower_back: S }),
  exr('seated-calf-raise', 'Mollets assis (machine)', 'machine', { calves: P }),
  exr('leg-press-calf-raise', 'Mollets à la presse', 'machine', { calves: P }),

  // Street workout & poids du corps
  exr('muscle-up', 'Muscle-up (barre)', 'bodyweight', { lats: P, triceps_lateral: S, chest_mid: S, biceps: S, forearms: T }),
  exr('australian-pull-up', 'Tractions australiennes', 'bodyweight', { traps_mid_rhomboids: P, lats: S, biceps: S, forearms: T }),
  exr('l-sit', 'L-sit (équerre)', 'bodyweight', { abs_rectus: P, triceps_lateral: S, quads: T }, 'timed'),
  exr('tuck-planche', 'Planche tuck', 'bodyweight', { deltoid_anterior: P, chest_mid: S, abs_rectus: S, triceps_lateral: T }, 'timed'),
  exr('straddle-planche', 'Planche straddle', 'bodyweight', { deltoid_anterior: P, chest_mid: S, abs_rectus: S, triceps_lateral: T }, 'timed'),
  exr('handstand-push-up', 'Pompes en poirier (handstand push-up)', 'bodyweight', { deltoid_anterior: P, deltoid_lateral: S, triceps_lateral: S, traps_upper: T }),
  exr('dragon-flag', 'Dragon flag', 'bodyweight', { abs_rectus: P, lower_back: T, glutes: T }),
  exr('ab-wheel', 'Roue abdominale (ab wheel)', 'bodyweight', { abs_rectus: P, lats: T, deltoid_anterior: T }),
  exr('cable-crunch', 'Crunch à la poulie haute', 'machine', { abs_rectus: P }),
  exr('dynamic-plank', 'Gainage dynamique', 'bodyweight', { abs_rectus: P, deltoid_anterior: S, abs_obliques: S }, 'timed'),

  // Cardio, explosivité & boxe
  exr('box-jump', 'Sauts sur boîte (box jumps)', 'plyometrics', { quads: P, glutes: S, calves: S }),
  exr('shadow-boxing', 'Shadow boxing (rounds)', 'cardio', { deltoid_anterior: P, abs_obliques: S, calves: T }, 'timed', false, 'home'),
  exr('heavy-bag', 'Sac de frappe (rounds)', 'cardio', { deltoid_anterior: P, abs_obliques: S, traps_mid_rhomboids: T, triceps_lateral: T }),
  exr('interval-30-30', 'Fractionné 30/30', 'cardio', { quads: P, hamstrings: S, calves: S, glutes: S }, 'timed', true),
  exr('recumbent-bike', 'Vélo assis (semi-allongé)', 'cardio', { quads: P, glutes: S }, 'timed', true),
  exr('skierg', 'SkiErg', 'cardio', { lats: P, triceps_long: S, abs_rectus: S, traps_mid_rhomboids: S }, 'timed', true),

  // ───── V11.4 : parc complet d'un club (Hammer Strength, Technogym, Matrix, poulies, street workout, cardio) ─────

  // Pectoraux
  exr('incline-converging-press', 'Développé incliné convergent (machine)', 'machine', { chest_upper: P, deltoid_anterior: S, triceps_lateral: S }),
  exr('decline-machine-press', 'Développé décliné (machine)', 'machine', { chest_lower: P, triceps_lateral: S, deltoid_anterior: S }),
  exr('smith-bench-press', 'Développé couché à la Smith machine', 'machine', { chest_mid: P, triceps_lateral: S, deltoid_anterior: S, chest_upper: S, chest_lower: S }),
  exr('smith-incline-press', 'Développé incliné à la Smith machine', 'machine', { chest_upper: P, deltoid_anterior: S, triceps_lateral: S }),
  exr('high-cable-fly', 'Écartés à la poulie haute (bas des pectoraux)', 'machine', { chest_lower: P, deltoid_anterior: T }),
  exr('low-cable-fly', 'Écartés à la poulie basse (haut des pectoraux)', 'machine', { chest_upper: P, deltoid_anterior: S }),
  exr('cable-chest-press', 'Développé assis à la poulie', 'machine', { chest_mid: P, triceps_lateral: S, deltoid_anterior: S, chest_upper: S, chest_lower: S }),
  exr('seated-dip-machine', 'Dips assis (machine)', 'machine', { triceps_lateral: P, chest_lower: S, deltoid_anterior: S }),

  // Dos & trapèzes
  exr('single-arm-pulldown', 'Tirage vertical unilatéral (poulie)', 'machine', { lats: P, biceps: S, traps_mid_rhomboids: S, forearms: T }),
  exr('high-row-machine', 'Tirage dorsal convergent (machine)', 'machine', { lats: P, traps_mid_rhomboids: S, biceps: S, forearms: T }),
  exr('iso-lat-pulldown', 'Tirage vertical iso-latéral (machine)', 'machine', { lats: P, traps_mid_rhomboids: S, biceps: S, forearms: T }),
  exr('single-arm-cable-row', 'Tirage horizontal unilatéral (poulie basse)', 'machine', { lats: P, traps_mid_rhomboids: S, biceps: S, forearms: T }),
  exr('low-row-machine', 'Rowing assis convergent (machine)', 'machine', { traps_mid_rhomboids: P, lats: S, biceps: S, deltoid_posterior: S, forearms: T }),
  exr('chest-supported-row', 'Rowing buste appuyé (machine)', 'machine', { traps_mid_rhomboids: P, lats: S, deltoid_posterior: S, biceps: S, forearms: T }),
  exr('pendlay-row', 'Rowing Pendlay (barre)', 'free-weight', { traps_mid_rhomboids: P, lats: S, biceps: S, deltoid_posterior: S, hamstrings: T, forearms: T, lower_back: T }),
  exr('assisted-pull-up', 'Tractions assistées (machine)', 'machine', { lats: P, biceps: S, traps_mid_rhomboids: S, forearms: T }),
  exr('barbell-shrug', 'Shrugs (barre)', 'free-weight', { traps_upper: P, forearms: T, traps_mid_rhomboids: T }),
  exr('machine-shrug', 'Shrugs (machine)', 'machine', { traps_upper: P, forearms: T, traps_mid_rhomboids: T }),
  exr('back-extension-machine', 'Extensions lombaires (machine)', 'machine', { lower_back: P, glutes: S, hamstrings: S }),

  // Épaules
  exr('smith-shoulder-press', 'Développé épaules à la Smith machine', 'machine', { deltoid_anterior: P, deltoid_lateral: S, triceps_lateral: S }),
  exr('converging-shoulder-press', 'Développé épaules convergent (machine)', 'machine', { deltoid_anterior: P, deltoid_lateral: S, triceps_lateral: S }),
  exr('viking-press', 'Viking press (landmine)', 'free-weight', { deltoid_anterior: P, deltoid_lateral: S, triceps_lateral: S, chest_mid: T }),
  exr('seated-lateral-raise', 'Élévations latérales assis (haltères)', 'free-weight', { deltoid_lateral: P }),
  exr('plate-front-raise', 'Élévations frontales (disque)', 'free-weight', { deltoid_anterior: P, chest_upper: T, forearms: T }),
  exr('cable-reverse-fly', 'Oiseau à la poulie vis-à-vis', 'machine', { deltoid_posterior: P, traps_mid_rhomboids: S }),
  exr('cable-external-rotation', 'Rotation externe à la poulie (coiffe des rotateurs)', 'machine', { deltoid_posterior: P, traps_mid_rhomboids: T }),

  // Bras
  exr('ez-curl', 'Curl barre EZ', 'free-weight', { biceps: P, forearms: T }),
  exr('machine-preacher-curl', 'Curl pupitre (machine)', 'machine', { biceps: P, forearms: T }),
  exr('spider-curl', 'Curl araignée (spider curl)', 'free-weight', { biceps: P, forearms: T }),
  exr('cable-hammer-curl', 'Curl marteau à la poulie (corde)', 'machine', { biceps: P, forearms: S }),
  exr('single-arm-pushdown', 'Extension triceps unilatérale à la poulie haute', 'machine', { triceps_lateral: P }),
  exr('triceps-extension-machine', 'Extension triceps (machine)', 'machine', { triceps_lateral: P }),
  exr('triceps-press-machine', 'Triceps press assis (machine)', 'machine', { triceps_lateral: P, chest_mid: S, deltoid_anterior: T }),
  exr('cable-kickback', 'Kickback triceps à la poulie', 'machine', { triceps_lateral: P }),
  exr('close-grip-bench', 'Développé couché prise serrée (barre)', 'free-weight', { triceps_lateral: P, chest_mid: S, deltoid_anterior: S, triceps_long: S }),
  exr('reverse-wrist-curl', 'Extension des poignets (haltères)', 'free-weight', { forearms: P }),
  exr('wrist-roller', "Bobine d'Andrieu (wrist roller)", 'free-weight', { forearms: P, deltoid_anterior: T }),

  // Jambes & fessiers
  exr('goblet-squat', 'Goblet squat (haltère / kettlebell)', 'free-weight', { quads: P, glutes: S, abs_rectus: T }),
  exr('pendulum-squat', 'Pendulum squat (machine)', 'machine', { quads: P, glutes: S }),
  exr('v-squat', 'V-squat (machine)', 'machine', { quads: P, glutes: S, hamstrings: T }),
  exr('belt-squat', 'Belt squat (squat ceinture)', 'machine', { quads: P, glutes: S }),
  exr('horizontal-leg-press', 'Presse à cuisses horizontale', 'machine', { quads: P, glutes: S, hamstrings: S }),
  exr('single-leg-press', 'Presse à cuisses unilatérale', 'machine', { quads: P, glutes: S }),
  exr('sissy-squat', 'Sissy squat', 'bodyweight', { quads: P, abs_rectus: T }),
  exr('reverse-lunge', 'Fentes arrière (haltères)', 'free-weight', { quads: P, glutes: S, hamstrings: S }),
  exr('step-up', 'Montées sur banc (step-ups)', 'free-weight', { quads: P, glutes: S }),
  exr('stiff-leg-deadlift', 'Soulevé de terre jambes tendues', 'free-weight', { hamstrings: P, glutes: S, lower_back: S, forearms: T }),
  exr('standing-leg-curl', 'Leg curl debout unilatéral (machine)', 'machine', { hamstrings: P, calves: S }),
  exr('glute-ham-raise', 'Glute ham raise (GHR)', 'bodyweight', { hamstrings: P, glutes: S, calves: T }),
  exr('reverse-hyper', 'Reverse hyperextension', 'machine', { glutes: P, hamstrings: S, lower_back: S }),
  exr('glute-press', 'Presse à fessiers (machine)', 'machine', { glutes: P, hamstrings: S }),
  exr('standing-abduction', 'Abduction de hanche debout (poulie)', 'machine', { glutes: P }),
  exr('cable-glute-kickback', 'Kickback fessier à la poulie basse', 'machine', { glutes: P, hamstrings: S }),
  exr('db-calf-raise', 'Mollets debout (haltères)', 'free-weight', { calves: P }),

  // Abdominaux, gainage & street workout
  exr('ring-muscle-up', 'Muscle-up (anneaux)', 'bodyweight', { lats: P, triceps_lateral: S, chest_mid: S, biceps: S, forearms: T }),
  exr('ring-dip', 'Dips aux anneaux', 'bodyweight', { chest_lower: P, triceps_lateral: S, deltoid_anterior: S }),
  exr('archer-push-up', 'Pompes archer', 'bodyweight', { chest_mid: P, triceps_lateral: S, deltoid_anterior: S, abs_rectus: T }),
  exr('clap-push-up', 'Pompes claquées (explosives)', 'bodyweight', { chest_mid: P, triceps_lateral: S, deltoid_anterior: S }),
  exr('front-lever', 'Front lever (maintien)', 'bodyweight', { lats: P, abs_rectus: S, traps_mid_rhomboids: S, forearms: T }, 'timed'),
  exr('hanging-knee-raise', 'Relevés de genoux suspendu', 'bodyweight', { abs_rectus: P, forearms: T }),
  exr('lying-leg-raise', 'Relevés de jambes allongé', 'bodyweight', { abs_rectus: P }),
  exr('reverse-crunch', 'Crunch inversé', 'bodyweight', { abs_rectus: P }),
  exr('russian-twist', 'Rotations russes (russian twists)', 'bodyweight', { abs_obliques: P }),
  exr('pallof-press', 'Pallof press (anti-rotation à la poulie)', 'machine', { abs_obliques: P, deltoid_anterior: T }),
  exr('side-bend', 'Flexions latérales du buste (haltère)', 'free-weight', { abs_obliques: P, forearms: T }),
  exr('hollow-hold', 'Gainage cuillère (hollow body hold)', 'bodyweight', { abs_rectus: P }, 'timed'),

  // Cardio, explosivité & sports de combat
  exr('incline-walk', 'Marche inclinée sur tapis', 'cardio', { glutes: P, calves: S, hamstrings: S }, 'timed', true),
  exr('curved-treadmill', 'Tapis de course incurvé', 'cardio', { quads: P, hamstrings: S, calves: S, glutes: S }, 'timed', true),
  exr('arm-bike', 'Vélo à bras (arm bike)', 'cardio', { deltoid_anterior: P, triceps_lateral: S, biceps: S }),
  exr('assault-bike', 'Assault Bike (vélo à air)', 'cardio', { quads: P, deltoid_anterior: S, glutes: S }, 'timed', true),
  exr('double-unders', 'Sauts à la corde (double-unders)', 'cardio', { calves: P, deltoid_anterior: T }, 'bodyweight', false, 'home'),
  exr('sled-push', 'Traîneau (sled push / pull)', 'cardio', { quads: P, glutes: S, calves: S }, 'timed', true),
  exr('wall-ball', 'Wall balls (médecine-ball)', 'cardio', { quads: P, deltoid_anterior: S, glutes: S }, 'weighted'),
  exr('battle-ropes', 'Battle ropes (cordes ondulatoires)', 'cardio', { deltoid_anterior: P, abs_rectus: S, forearms: T }),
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
