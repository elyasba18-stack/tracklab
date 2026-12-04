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
const BASE_EXERCISES: readonly Exercise[] = [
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
  exr('elliptical', 'Vélo elliptique', 'cardio', { quads: P, glutes: S }, 'timed', true),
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
  // ───── V12.2 : manques signalés (écartés machine, haltères à plat…) et cardio en salle ─────
  exr('machine-fly', 'Écartés à la machine (pec fly)', 'machine', { chest_mid: P, chest_upper: S, deltoid_anterior: S }),
  exr('incline-machine-fly', 'Écartés inclinés à la machine', 'machine', { chest_upper: P, deltoid_anterior: S }),
  exr('cable-fly-mid', 'Écartés à la poulie mi-hauteur', 'machine', { chest_mid: P, deltoid_anterior: S, chest_lower: S }),
  exr('reverse-pec-deck', 'Oiseau au pec deck inversé', 'machine', { deltoid_posterior: P, traps_mid_rhomboids: S }),
  exr('db-bench-press', 'Développé couché (haltères)', 'free-weight', { chest_mid: P, deltoid_anterior: S, triceps_lateral: S }),
  exr('landmine-press', 'Développé landmine (unilatéral)', 'free-weight', { chest_upper: P, deltoid_anterior: S, triceps_lateral: T }),
  exr('kettlebell-swing', 'Kettlebell swing', 'free-weight', { glutes: P, hamstrings: S, lower_back: S, forearms: T }),
  exr('trap-bar-deadlift', 'Soulevé de terre à la trap bar', 'free-weight', { quads: P, glutes: S, hamstrings: S, lower_back: S, traps_upper: T, forearms: T }),
  exr('rack-pull', 'Rack pull (soulevé partiel)', 'free-weight', { lower_back: P, glutes: S, traps_upper: S, hamstrings: S, forearms: T }),
  exr('cable-pull-through', 'Pull-through à la poulie basse', 'machine', { glutes: P, hamstrings: S }),
  exr('glute-bridge', 'Pont fessier (glute bridge)', 'bodyweight', { glutes: P, hamstrings: S }),
  exr('smith-hip-thrust', 'Hip thrust à la Smith machine', 'machine', { glutes: P, hamstrings: S, quads: T }),
  exr('nordic-curl', 'Nordic curl (ischios)', 'bodyweight', { hamstrings: P, calves: T }),
  exr('farmer-walk', 'Marche du fermier (farmer walk)', 'free-weight', { forearms: P, traps_upper: S, abs_rectus: S }, 'timed', true),
  exr('bayesian-curl', 'Curl à la poulie dos à la poulie (bayésien)', 'machine', { biceps: P, forearms: T }),
  exr('cable-woodchop', 'Woodchop à la poulie (bûcheron)', 'machine', { abs_obliques: P, abs_rectus: S }),
  exr('decline-crunch', 'Crunch sur banc décliné', 'bodyweight', { abs_rectus: P, abs_obliques: S }),
  exr('captains-chair', 'Relevés de jambes à la chaise romaine', 'bodyweight', { abs_rectus: P, abs_obliques: S, forearms: T }),
  exr('spin-bike', 'Vélo de biking (spinning)', 'cardio', { quads: P, glutes: S, calves: S }, 'timed', true),
  exr('climber', 'Climber (VersaClimber)', 'cardio', { quads: P, glutes: S, deltoid_anterior: S, lats: T }),
  exr('stair-mill', 'StairMaster (escalier roulant)', 'cardio', { glutes: P, quads: S, calves: S }),
];

/**
 * Noms anglais et synonymes de salle (V12.2), cherchés comme le nom et affichés en sous-titre
 * discret dans le sélecteur (le premier). Clé : identifiant sans `seed-`.
 */
const SEED_ALIASES: Readonly<Record<string, readonly string[]>> = {
  // Pectoraux
  'pec-deck': ['Pec fly', 'Pec deck', 'Chest fly', 'Butterfly'],
  'machine-fly': ['Pec fly', 'Machine fly', 'Chest fly', 'Pec deck'],
  'incline-machine-fly': ['Incline machine fly', 'Incline chest fly'],
  'cable-crossover': ['Cable crossover', 'Cable fly', 'Chest fly'],
  'cable-fly-mid': ['Cable fly', 'Chest fly', 'Cable crossover'],
  'high-cable-fly': ['High to low cable fly', 'Cable fly'],
  'low-cable-fly': ['Low to high cable fly', 'Cable fly'],
  'db-fly': ['Dumbbell fly', 'Chest fly', 'Flyes'],
  'incline-db-fly': ['Incline dumbbell fly', 'Incline fly'],
  'bench-press': ['Bench press', 'Barbell bench press'],
  'db-bench-press': ['Dumbbell bench press', 'DB press', 'Bench press'],
  'chest-press': ['Chest press', 'Machine chest press'],
  'converging-chest-press': ['Converging chest press', 'Chest press'],
  'smith-bench-press': ['Smith machine bench press', 'Bench press'],
  'incline-bench-press': ['Incline bench press'],
  'incline-db-press': ['Incline dumbbell press', 'Incline bench press'],
  'smith-incline-press': ['Smith incline press', 'Incline bench press'],
  'incline-converging-press': ['Incline chest press'],
  'decline-bench-press': ['Decline bench press'],
  'decline-db-press': ['Decline dumbbell press'],
  'decline-machine-press': ['Decline chest press'],
  'close-grip-bench': ['Close grip bench press', 'CGBP'],
  'cable-chest-press': ['Cable chest press'],
  'db-pullover': ['Dumbbell pullover', 'Pullover'],
  'landmine-press': ['Landmine press'],
  'push-up': ['Push-ups', 'Pushups'],
  'diamond-push-up': ['Diamond push-ups'],
  dip: ['Dips', 'Chest dips', 'Tricep dips'],
  // Dos
  'lat-pulldown': ['Lat pulldown', 'Pulldown'],
  'close-grip-pulldown': ['Close grip pulldown', 'Lat pulldown'],
  'underhand-pulldown': ['Reverse grip pulldown', 'Lat pulldown'],
  'single-arm-pulldown': ['Single arm pulldown', 'Lat pulldown'],
  'iso-lat-pulldown': ['Iso-lateral pulldown', 'Lat pulldown'],
  'seated-row': ['Seated row', 'Machine row'],
  'cable-row': ['Seated row', 'Cable row', 'Seated cable row'],
  'wide-cable-row': ['Wide grip cable row', 'Cable row'],
  'single-arm-cable-row': ['Single arm cable row', 'Cable row'],
  'low-row-machine': ['Low row', 'Seated row'],
  'high-row-machine': ['High row'],
  'chest-supported-row': ['Chest supported row'],
  'barbell-row': ['Barbell row', 'Bent over row'],
  'pendlay-row': ['Pendlay row'],
  't-bar-row': ['T-bar row'],
  'one-arm-db-row': ['Dumbbell row', 'One arm row'],
  'straight-arm-pulldown': ['Straight arm pulldown', 'Cable pullover'],
  'pull-up': ['Pull-ups', 'Pullups'],
  'chin-up': ['Chin-ups', 'Chinups'],
  'neutral-pull-up': ['Neutral grip pull-ups'],
  'assisted-pull-up': ['Assisted pull-ups', 'Assisted chin-ups'],
  'australian-pull-up': ['Inverted row', 'Australian pull-ups'],
  'dead-hang': ['Dead hang'],
  shrug: ['Dumbbell shrug', 'Shrugs'],
  'barbell-shrug': ['Barbell shrug', 'Shrugs'],
  'machine-shrug': ['Machine shrug', 'Shrugs'],
  'back-extension': ['Back extension', 'Hyperextension'],
  'back-extension-machine': ['Back extension machine'],
  deadlift: ['Deadlift'],
  'romanian-deadlift': ['RDL', 'Romanian deadlift'],
  'stiff-leg-deadlift': ['Stiff leg deadlift', 'SLDL'],
  'sumo-deadlift': ['Sumo deadlift'],
  'trap-bar-deadlift': ['Trap bar deadlift', 'Hex bar deadlift'],
  'rack-pull': ['Rack pull'],
  'good-morning': ['Good morning'],
  // Épaules
  'reverse-fly-machine': ['Reverse pec deck', 'Rear delt fly', 'Reverse fly'],
  'reverse-pec-deck': ['Reverse pec deck', 'Rear delt fly', 'Reverse fly'],
  'db-reverse-fly': ['Rear delt fly', 'Bent over reverse fly'],
  'cable-reverse-fly': ['Rear delt fly', 'Cable reverse fly'],
  'face-pull': ['Face pull', 'Rear delt'],
  'db-lateral-raise': ['Lateral raise', 'Side raise'],
  'lateral-raise-machine': ['Lateral raise', 'Machine lateral raise'],
  'cable-lateral-raise': ['Cable lateral raise', 'Lateral raise'],
  'seated-lateral-raise': ['Seated lateral raise', 'Lateral raise'],
  'db-front-raise': ['Front raise'],
  'cable-front-raise': ['Cable front raise', 'Front raise'],
  'plate-front-raise': ['Plate front raise', 'Front raise'],
  'overhead-press': ['Overhead press', 'Military press', 'Shoulder press', 'OHP'],
  'seated-db-press': ['Dumbbell shoulder press', 'Shoulder press', 'Overhead press'],
  'shoulder-press-machine': ['Shoulder press', 'Machine shoulder press'],
  'smith-shoulder-press': ['Smith shoulder press', 'Shoulder press'],
  'converging-shoulder-press': ['Converging shoulder press', 'Shoulder press'],
  'arnold-press': ['Arnold press'],
  'barbell-upright-row': ['Upright row'],
  'cable-upright-row': ['Cable upright row', 'Upright row'],
  'cable-external-rotation': ['External rotation', 'Rotator cuff'],
  // Bras
  'triceps-pushdown': ['Tricep pushdown', 'Rope pushdown', 'Cable pushdown'],
  'single-arm-pushdown': ['Single arm pushdown', 'Tricep pushdown'],
  'overhead-cable-extension': ['Overhead tricep extension', 'Cable overhead extension'],
  'db-triceps-extension': ['Overhead tricep extension', 'Dumbbell tricep extension'],
  'triceps-extension-machine': ['Tricep extension machine'],
  'triceps-press-machine': ['Seated dip machine', 'Tricep press'],
  'seated-dip-machine': ['Seated dip machine', 'Dip machine'],
  skullcrusher: ['Skullcrusher', 'Lying tricep extension', 'French press'],
  'triceps-kickback': ['Tricep kickback'],
  'cable-kickback': ['Cable tricep kickback'],
  'bench-dip': ['Bench dips'],
  'db-curl': ['Dumbbell curl', 'Bicep curl'],
  'barbell-curl': ['Barbell curl', 'Bicep curl'],
  'ez-curl': ['EZ bar curl', 'Bicep curl'],
  'cable-curl': ['Cable curl', 'Bicep curl'],
  'hammer-curl': ['Hammer curl'],
  'cable-hammer-curl': ['Rope hammer curl', 'Hammer curl'],
  'preacher-curl': ['Preacher curl', 'Larry Scott curl'],
  'machine-preacher-curl': ['Machine preacher curl', 'Preacher curl'],
  'incline-db-curl': ['Incline dumbbell curl'],
  'concentration-curl': ['Concentration curl'],
  'spider-curl': ['Spider curl'],
  'reverse-curl': ['Reverse curl'],
  'bayesian-curl': ['Bayesian curl', 'Cable curl'],
  'wrist-curl': ['Wrist curl'],
  'reverse-wrist-curl': ['Reverse wrist curl', 'Wrist extension'],
  // Jambes
  'leg-extension': ['Leg extension'],
  'seated-leg-curl': ['Leg curl', 'Seated leg curl'],
  'lying-leg-curl': ['Leg curl', 'Lying leg curl'],
  'standing-leg-curl': ['Leg curl', 'Standing leg curl'],
  'leg-press': ['Leg press'],
  'horizontal-leg-press': ['Seated leg press', 'Leg press'],
  'single-leg-press': ['Single leg press', 'Leg press'],
  'hip-thrust-machine': ['Hip thrust', 'Glute drive'],
  'barbell-hip-thrust': ['Hip thrust', 'Barbell hip thrust'],
  'smith-hip-thrust': ['Hip thrust', 'Smith hip thrust'],
  'glute-bridge': ['Glute bridge', 'Hip thrust'],
  'glute-press': ['Glute press', 'Glute kickback machine'],
  'cable-glute-kickback': ['Cable kickback', 'Glute kickback'],
  'cable-pull-through': ['Cable pull through'],
  'kettlebell-swing': ['Kettlebell swing', 'KB swing'],
  'hip-abduction': ['Hip abduction', 'Abductor machine'],
  'hip-adduction': ['Hip adduction', 'Adductor machine'],
  'standing-abduction': ['Cable hip abduction'],
  'back-squat': ['Back squat', 'Squat'],
  'front-squat': ['Front squat'],
  'smith-squat': ['Smith machine squat', 'Squat'],
  'hack-squat': ['Hack squat'],
  'goblet-squat': ['Goblet squat'],
  'bulgarian-split-squat': ['Bulgarian split squat', 'BSS'],
  'db-lunge': ['Lunges', 'Dumbbell lunge'],
  'walking-lunge': ['Walking lunges'],
  'reverse-lunge': ['Reverse lunges'],
  'step-up': ['Step-ups'],
  'nordic-curl': ['Nordic hamstring curl', 'Nordic curl'],
  'glute-ham-raise': ['Glute ham raise', 'GHR'],
  'calf-raise-machine': ['Standing calf raise', 'Calf raise'],
  'seated-calf-raise': ['Seated calf raise', 'Calf raise'],
  'leg-press-calf-raise': ['Calf press', 'Calf raise'],
  'db-calf-raise': ['Dumbbell calf raise', 'Calf raise'],
  'farmer-walk': ['Farmer walk', 'Farmers carry'],
  // Abdominaux
  crunch: ['Crunch'],
  'ab-crunch-machine': ['Ab crunch machine', 'Crunch'],
  'cable-crunch': ['Cable crunch'],
  'decline-crunch': ['Decline crunch', 'Decline sit-up'],
  'reverse-crunch': ['Reverse crunch'],
  plank: ['Plank'],
  'side-plank': ['Side plank'],
  'hanging-leg-raise': ['Hanging leg raise'],
  'hanging-knee-raise': ['Hanging knee raise'],
  'captains-chair': ["Captain's chair", 'Knee raise', 'Vertical knee raise'],
  'lying-leg-raise': ['Lying leg raise', 'Leg raise'],
  'russian-twist': ['Russian twist'],
  'ab-wheel': ['Ab wheel rollout', 'Ab roller'],
  'cable-woodchop': ['Woodchop', 'Cable woodchopper'],
  'hollow-hold': ['Hollow hold', 'Hollow body'],
  // Cardio
  treadmill: ['Treadmill', 'Running'],
  'incline-walk': ['Marche inclinée (tapis)', 'Incline walk', '12-3-30', 'Treadmill'],
  'curved-treadmill': ['Curved treadmill', 'Air runner', 'Skillmill'],
  bike: ['Vélo droit', 'Upright bike', 'Stationary bike', 'Exercise bike'],
  'recumbent-bike': ['Vélo assis', 'Recumbent bike'],
  'spin-bike': ['Spin bike', 'Spinning', 'RPM', 'Indoor cycling'],
  rower: ['Rowing machine', 'Rower', 'Concept2', 'Erg'],
  skierg: ['SkiErg', 'Ski erg', 'Concept2'],
  elliptical: ['Elliptical', 'Cross trainer', 'Elliptique'],
  'stair-climber': ['Stairmaster', 'StepMill', 'Stepper', 'Stair climber'],
  'stair-mill': ['Stairmaster', 'StepMill', 'Stair climber', 'Escalier'],
  climber: ['VersaClimber', 'Climber'],
  'assault-bike': ['Assault bike', 'AirBike', 'Air bike', 'Echo bike', 'Fan bike'],
  'arm-bike': ['Arm bike', 'Arm ergometer', 'UBE'],
  'jump-rope': ['Jump rope', 'Skipping rope'],
  'double-unders': ['Double unders', 'Jump rope'],
  'sled-push': ['Sled push', 'Prowler'],
  'battle-ropes': ['Battle ropes'],
  'wall-ball': ['Wall ball'],
  'box-jump': ['Box jumps'],
  burpee: ['Burpees'],
  'mountain-climber': ['Mountain climbers'],
};

/**
 * Bibliothèque par faisceaux (V12) avec noms anglais (V12.2). Identifiants `seed-…` stables,
 * jamais modifiés ni supprimés.
 */
export const SEED_EXERCISES: readonly Exercise[] = BASE_EXERCISES.map((e) => {
  const aliases = SEED_ALIASES[e.id.slice(5)];
  return aliases ? { ...e, aliases: [...aliases] } : e;
});

/** Alias de la bibliothèque dont l'exercice n'existe pas (vérifié par les tests). */
export const UNKNOWN_ALIAS_KEYS: readonly string[] = Object.keys(SEED_ALIASES).filter((k) => !BASE_EXERCISES.some((e) => e.id === `seed-${k}`));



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
