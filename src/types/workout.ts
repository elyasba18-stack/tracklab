import type { TrackSample } from '../utils/telemetry';
import type { MuscleRoles } from '../utils/muscleRoles';
import type { TrainingCycle } from '../utils/cycle';

/**
 * Types stricts du domaine TrackLab.
 * Les listes `as const` servent à la fois de types et de référentiel de validation (import JSON).
 */

export const EXERCISE_CATEGORIES = ['machine', 'free-weight', 'bodyweight', 'cardio', 'plyometrics'] as const;
export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];

/** Identifiants standardisés des groupes musculaires (V2). */
/**
 * Faisceaux musculaires (V12) : 23 sous-zones regroupées sous 6 groupes parents
 * (`MUSCLE_PARENTS`). Remplacent les 12 groupes génériques des V2 à V11, convertis par
 * `LEGACY_MUSCLE_MAP` (migration Dexie v9 et import des anciennes sauvegardes).
 */
export const MUSCLE_GROUPS = [
  'deltoid_anterior',
  'deltoid_lateral',
  'deltoid_posterior',
  'chest_upper',
  'chest_mid',
  'chest_lower',
  'traps_upper',
  'traps_mid_rhomboids',
  'lats',
  'lower_back',
  'biceps',
  'triceps_lateral',
  'triceps_long',
  'forearms',
  'quads',
  'hamstrings',
  'glutes',
  'adductors',
  'calves',
  'abs_rectus',
  'abs_obliques',
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/** Groupes parents (schéma corporel, filtres, créateur d'exercice). */
export const MUSCLE_PARENTS = [
  { id: 'shoulders', label: 'Épaules', muscles: ['deltoid_anterior', 'deltoid_lateral', 'deltoid_posterior'] },
  { id: 'chest', label: 'Pectoraux', muscles: ['chest_upper', 'chest_mid', 'chest_lower'] },
  { id: 'back', label: 'Dos', muscles: ['traps_upper', 'traps_mid_rhomboids', 'lats', 'lower_back'] },
  { id: 'arms', label: 'Bras', muscles: ['biceps', 'triceps_lateral', 'triceps_long', 'forearms'] },
  { id: 'legs', label: 'Jambes & fessiers', muscles: ['quads', 'hamstrings', 'glutes', 'adductors', 'calves'] },
  { id: 'abs', label: 'Abdominaux', muscles: ['abs_rectus', 'abs_obliques'] },
] as const satisfies readonly { id: string; label: string; muscles: readonly MuscleGroup[] }[];
export type MuscleParent = (typeof MUSCLE_PARENTS)[number]['id'];

/** Groupe parent d'un faisceau. */
export function parentOf(muscle: MuscleGroup): MuscleParent {
  return MUSCLE_PARENTS.find((p) => (p.muscles as readonly MuscleGroup[]).includes(muscle))!.id;
}

export function musclesOfParent(parent: MuscleParent): readonly MuscleGroup[] {
  return MUSCLE_PARENTS.find((p) => p.id === parent)!.muscles;
}

/**
 * Muscles touchables sur la silhouette (V12.0.1) : chaque muscle dessiné est cliquable seul.
 * Un muscle à plusieurs faisceaux (Épaules, Pectoraux, Trapèzes, Triceps, Abdominaux) affiche
 * ses faisceaux détaillés ; un muscle simple, directement sa fiche.
 */
export const MAP_MUSCLES = [
  { id: 'shoulders', label: 'Épaules', muscles: ['deltoid_anterior', 'deltoid_lateral', 'deltoid_posterior'] },
  { id: 'chest', label: 'Pectoraux', muscles: ['chest_upper', 'chest_mid', 'chest_lower'] },
  { id: 'traps', label: 'Trapèzes', muscles: ['traps_upper', 'traps_mid_rhomboids'] },
  { id: 'lats', label: 'Grand dorsal', muscles: ['lats'] },
  { id: 'lower_back', label: 'Lombaires', muscles: ['lower_back'] },
  { id: 'biceps', label: 'Biceps', muscles: ['biceps'] },
  { id: 'triceps', label: 'Triceps', muscles: ['triceps_lateral', 'triceps_long'] },
  { id: 'forearms', label: 'Avant-bras', muscles: ['forearms'] },
  { id: 'abs', label: 'Abdominaux', muscles: ['abs_rectus', 'abs_obliques'] },
  { id: 'quads', label: 'Quadriceps', muscles: ['quads'] },
  { id: 'adductors', label: 'Adducteurs', muscles: ['adductors'] },
  { id: 'hamstrings', label: 'Ischio-jambiers', muscles: ['hamstrings'] },
  { id: 'glutes', label: 'Fessiers', muscles: ['glutes'] },
  { id: 'calves', label: 'Mollets', muscles: ['calves'] },
] as const satisfies readonly { id: string; label: string; muscles: readonly MuscleGroup[] }[];
export type MapMuscle = (typeof MAP_MUSCLES)[number]['id'];

/** Muscle de la silhouette auquel appartient un faisceau. */
export function mapMuscleOf(muscle: MuscleGroup): MapMuscle {
  return MAP_MUSCLES.find((p) => (p.muscles as readonly MuscleGroup[]).includes(muscle))!.id;
}

export function mapMuscleInfo(id: MapMuscle): { id: MapMuscle; label: string; muscles: readonly MuscleGroup[] } {
  return MAP_MUSCLES.find((p) => p.id === id)!;
}

/**
 * Anciens identifiants, convertis vers les faisceaux (migration Dexie et import d'anciennes
 * sauvegardes ou de CSV) : V1 (`back`, `core`…) et V2 à V11 (`chest`, `shoulders`…).
 * Un identifiant sans équivalent est simplement retiré.
 */
export const LEGACY_MUSCLE_MAP: Readonly<Record<string, readonly MuscleGroup[]>> = {
  // V2 à V11 (12 groupes)
  chest: ['chest_mid'],
  shoulders: ['deltoid_lateral'],
  back_upper: ['traps_mid_rhomboids'],
  abs: ['abs_rectus'],
  triceps: ['triceps_lateral'],
  // V1
  back: ['traps_mid_rhomboids', 'lats'],
  core: ['abs_rectus'],
  abductors: ['glutes'],
  'full-body': [],
};

/**
 * Modalité d'un exercice (V4) :
 *  - `weighted`   : charge externe + répétitions ;
 *  - `bodyweight` : poids du corps + lest optionnel (`addedWeightKg`) + répétitions ;
 *  - `timed`      : durée (`durationSec`) + distance optionnelle (`distanceMeters`).
 */
export const TRACKING_MODES = ['weighted', 'bodyweight', 'timed'] as const;
export type TrackingMode = (typeof TRACKING_MODES)[number];

/** Valeurs V1–V3 du champ `tracking`, converties à la migration et à l'import. */
export const LEGACY_TRACKING_MAP: Readonly<Record<string, TrackingMode>> = {
  'weight-reps': 'weighted',
  reps: 'bodyweight',
  duration: 'timed',
};

export interface Exercise {
  id: string;
  name: string;
  category: ExerciseCategory;
  muscles: MuscleGroup[];
  trackingMode: TrackingMode;
  /** Exercice chronométré sur une distance (sprint, rameur…) : saisie de la distance. */
  tracksDistance: boolean;
  /** Lieu habituel (V8) : Salle, Maison ou Extérieur. */
  environment: TemplateEnvironment;
  /** `true` pour un exercice créé par l'utilisateur. */
  isCustom: boolean;
  /** Muscles par défaut réglés par l'utilisateur (V8.4) : la synchronisation de la bibliothèque ne les écrase plus. */
  musclesCustomized?: boolean;
  /**
   * Rôle de chaque muscle (V9.1) : principal 100 %, secondaire 50 %, stabilisateur 22 %.
   * Absent : déduit de `muscles` (1er principal, suivants secondaires). `muscles` reste la
   * liste ordonnée de tous les muscles sollicités.
   */
  muscleRoles?: MuscleRoles;
  /** Horodatage ms (0 pour la bibliothèque initiale). */
  createdAt: number;
  /**
   * Noms anglais et synonymes de salle (V12.2 : « Pec fly », « Lat pulldown »…), cherchés comme
   * le nom ; le premier s'affiche en sous-titre discret dans le sélecteur.
   */
  aliases?: string[];
}

export interface Workout {
  id: string;
  startedAt: number;
  /** `null` tant que la séance est en cours. */
  endedAt: number | null;
  /** Modèle d'origine (V4), `null` pour une séance libre. */
  templateId: string | null;
  /** Titre libre (V7, séances consignées a posteriori), `null` sinon. */
  title: string | null;
  /** Sensation globale de fin de séance (RPE 1 à 10, V8), `null` si non renseignée. */
  sessionRpe: number | null;
  /**
   * Muscles réellement sollicités, ajustés pour CETTE séance (V8.4, rôles à 3 niveaux en
   * V9.1) : `exerciseId → rôles`. Absent : muscles par défaut de l'exercice.
   */
  muscleOverrides?: Record<string, MuscleRoles>;
  /** Note de bilan (V9) : ressentis synthétisés par le copilote ou écrits à la main, visible dans le Carnet. */
  sessionNote?: string | null;
}

export interface WorkoutSet {
  id: string;
  workoutId: string;
  exerciseId: string;
  /** Ordre de création dans la séance. */
  order: number;
  /** Charge externe (`weighted`). Toujours 0 pour `bodyweight` et `timed`. */
  weightKg: number;
  /** Lest ajouté au poids du corps (`bodyweight`). */
  addedWeightKg: number;
  reps: number;
  /** Durée en secondes, au dixième (`timed`). */
  durationSec: number;
  /** Distance parcourue (`timed` avec distance), sinon `null`. */
  distanceMeters: number | null;
  /** Poids de corps au moment de la validation (`bodyweight`), sinon `null`. */
  bodyweightKg: number | null;
  /** Effort perçu (RPE 6 à 10, V5), `null` si non renseigné. */
  rpe: number | null;
  completed: boolean;
  completedAt: number | null;
  /** Série d'échauffement (V11.3, badge « W ») : lance le repos, mais hors records, fatigue et bilan. */
  isWarmup?: boolean;
  /** Réglages et mesures d'une machine de cardio (V12.2), seulement s'ils sont renseignés. */
  cardio?: CardioMetrics;
}

/**
 * Cardio en salle (V12.2) : réglages de la machine et mesures de l'écran, tous facultatifs.
 * Vitesse et allure se déduisent de la durée et de la distance (jamais stockées).
 */
export interface CardioMetrics {
  /** Inclinaison du tapis (%). */
  inclinePct?: number;
  /** Niveau de résistance (vélo, elliptique, stepper, rameur…). */
  level?: number;
  /** Calories affichées par la machine (kcal). */
  calories?: number;
  /** Fréquence cardiaque moyenne (battements par minute). */
  avgHeartRate?: number;
}

/** Série saisie hors séance en direct (carnet rétroactif, copilote) : valeurs + RPE. */
export interface SetDraft {
  weightKg: number;
  addedWeightKg: number;
  reps: number;
  durationSec: number;
  distanceMeters: number | null;
  rpe: number | null;
  /** Échauffement (V12.2 : conservé quand on modifie une séance du Carnet). */
  isWarmup?: boolean;
  /** Mesures de cardio (V12.2). */
  cardio?: CardioMetrics;
}

/** Séance passée à consigner dans le Carnet (V7). */
export interface PastWorkoutDraft {
  /** Début de la séance (ms). */
  startedAt: number;
  title: string | null;
  templateId: string | null;
  entries: Array<{ exerciseId: string; sets: SetDraft[] }>;
  /** Sensation globale (RPE 1 à 10), facultative. */
  sessionRpe?: number | null;
}

/** Parcours enregistré (V8) : tracé posé à la main ou course suivie au GPS. */
export interface SavedRoute {
  id: string;
  name: string;
  kind: 'drawn' | 'recorded';
  /** Points [latitude, longitude]. */
  points: Array<[number, number]>;
  distanceMeters: number;
  /** Durée de la course (tracé GPS), `null` pour un tracé manuel. */
  durationSec: number | null;
  /** Séance du Carnet créée par la course, `null` sinon. */
  workoutId: string | null;
  createdAt: number;
  /** Télémétrie complète d'une course GPS (V8.1) : vitesse et précision par point. */
  track?: TrackSample[] | null;
}

/** Préférences persistantes d'un exercice (V8) : note technique et repos propre. */
export interface ExercisePref {
  exerciseId: string;
  /** Note technique courte (réglage, prise…), réaffichée à chaque séance. */
  note: string;
  /** Repos propre à l'exercice (s), prioritaire sur le modèle et le réglage global. */
  restSec: number | null;
  updatedAt: number;
}

/** Champs modifiables d'une série depuis l'UI. */
export type SetPatch = Partial<
  Pick<WorkoutSet, 'weightKg' | 'addedWeightKg' | 'reps' | 'durationSec' | 'distanceMeters' | 'rpe' | 'completed' | 'isWarmup' | 'cardio'>
>;
export type SetValues = Pick<WorkoutSet, 'weightKg' | 'addedWeightKg' | 'reps' | 'durationSec' | 'distanceMeters'>;

/** Mesure de poids de corps (V3). Une mesure par jour au plus. */
export interface BodyMetric {
  id: string;
  /** Jour local au format `YYYY-MM-DD`. */
  date: string;
  weightKg: number;
  note: string;
  /** Tour de taille mesuré ce jour-là (V11.1, cm), facultatif. */
  waistCm?: number | null;
}

export const TEMPLATE_ENVIRONMENTS = ['gym', 'home', 'outdoor'] as const;
export type TemplateEnvironment = (typeof TEMPLATE_ENVIRONMENTS)[number];

/** Une ligne de modèle : un exercice et ses cibles. */
export interface TemplateItem {
  exerciseId: string;
  /** Nombre de séries cibles. */
  sets: number;
  /** Fourchette de répétitions (`weighted` / `bodyweight`). */
  repsMin: number | null;
  repsMax: number | null;
  /** Durée cible en secondes (`timed`). */
  durationSec: number | null;
  /** Distance cible en mètres (`timed` avec distance). */
  distanceMeters: number | null;
  /**
   * Circuit (V7.1) : enchaîner avec l'exercice suivant sans repos. Le repos (`restSec`)
   * du dernier exercice du circuit s'applique en fin de tour. Absent = `false`.
   */
  circuit?: boolean;
  /** Repos recommandé entre les séries, en secondes. */
  restSec: number;
}

/** Modèle de séance réutilisable (V4). */
export interface WorkoutTemplate {
  id: string;
  name: string;
  environment: TemplateEnvironment;
  estimatedMinutes: number;
  items: TemplateItem[];
  /** `true` pour un modèle créé par l'utilisateur (seuls ceux-là sont supprimables). */
  isCustom: boolean;
}

export interface AppSettings {
  restSeconds: number;
  vibration: boolean;
  sound: boolean;
  /** Objectif de poids de corps (V3), `null` si non défini. */
  targetWeightKg: number | null;
  /** Poids de corps utilisé tant qu'aucune mesure n'est enregistrée (V4). */
  defaultBodyweightKg: number;
  /** Garder l'écran allumé pendant une séance (Wake Lock, V6). */
  keepScreenOn: boolean;
  /** Dernière sauvegarde JSON exportée (V6), `null` si jamais. */
  lastBackupAt: number | null;
  /** Cycle d'entraînement suivi (V8), `null` si aucun. */
  cycle: TrainingCycle | null;
  /** Lancer le repos dès qu'une série est cochée (V10.1, mode classique). */
  autoRest: boolean;
  /** Taille en centimètres (V11), `null` si non renseignée : sert au calcul de l'IMC. */
  heightCm: number | null;
  /** Sexe (V11.1), pour la composition corporelle ; `null` si non renseigné. */
  sex: BiologicalSex | null;
  /** Âge en années (V11.1), `null` si non renseigné. */
  ageYears: number | null;
  /** Mensurations facultatives (V11.1, cm) : méthode US Navy. Hanches : femmes uniquement. */
  waistCm: number | null;
  neckCm: number | null;
  hipCm: number | null;
}

export type BiologicalSex = 'male' | 'female';

export interface SettingsEntry {
  key: 'app';
  value: AppSettings;
}

export const EXPORT_SCHEMA_VERSION = 17 as const;
/** Versions de format d'export encore acceptées à l'import. */
export const SUPPORTED_EXPORT_VERSIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

export interface ExportPayload {
  app: 'TrackLab';
  schemaVersion: typeof EXPORT_SCHEMA_VERSION;
  exportedAt: string;
  exercises: Exercise[];
  workouts: Workout[];
  sets: WorkoutSet[];
  /** Absent des exports V1 / V2 : restauré comme liste vide. */
  bodyMetrics: BodyMetric[];
  /** Absent des exports V1 – V3 : restauré comme liste vide. */
  templates: WorkoutTemplate[];
  /** Absents des exports V1 – V7 : restaurés comme listes vides. */
  routes: SavedRoute[];
  exercisePrefs: ExercisePref[];
  settings: AppSettings;
  /** Somme de contrôle du contenu (V6, obligatoire à partir du format 6). */
  checksum?: string;
}

export const CATEGORY_LABELS: Record<ExerciseCategory, string> = {
  machine: 'Machines',
  'free-weight': 'Poids libres',
  bodyweight: 'Poids du corps',
  cardio: 'Cardio',
  plyometrics: 'Pliométrie',
};

export const ENVIRONMENT_LABELS: Record<TemplateEnvironment, string> = {
  gym: 'Salle',
  home: 'Maison',
  outdoor: 'Extérieur',
};

export const MUSCLE_LABELS: Record<MuscleGroup, string> = {
  deltoid_anterior: 'Deltoïde antérieur',
  deltoid_lateral: 'Deltoïde latéral',
  deltoid_posterior: 'Deltoïde postérieur',
  chest_upper: 'Pectoraux · faisceau claviculaire',
  chest_mid: 'Pectoraux · faisceau sternal',
  chest_lower: 'Pectoraux · faisceau inférieur',
  traps_upper: 'Trapèzes supérieurs',
  traps_mid_rhomboids: 'Trapèzes moyens & rhomboïdes',
  lats: 'Grand dorsal',
  lower_back: 'Lombaires',
  biceps: 'Biceps & brachial',
  triceps_lateral: 'Triceps · chefs latéral & médial',
  triceps_long: 'Triceps · chef long',
  forearms: 'Avant-bras & poigne',
  quads: 'Quadriceps',
  hamstrings: 'Ischio-jambiers',
  glutes: 'Fessiers',
  adductors: 'Adducteurs',
  calves: 'Mollets',
  abs_rectus: 'Grand droit',
  abs_obliques: 'Obliques & transverse',
};

/**
 * Faisceaux désignés par un texte de muscle (colonne « Muscle principal » d'un CSV, import) :
 * libellé actuel, ancien libellé des V2 à V11 (« Pectoraux », « Épaules »…) ou identifiant.
 * Plusieurs muscles peuvent être séparés par « , ; / + ».
 */
export function musclesFromText(text: string): MuscleGroup[] {
  const key = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const byLabel = new Map<string, MuscleGroup[]>([
    ...MUSCLE_GROUPS.map((m) => [key(MUSCLE_LABELS[m]), [m]] as [string, MuscleGroup[]]),
    ...MUSCLE_GROUPS.map((m) => [key(m), [m]] as [string, MuscleGroup[]]),
    ...Object.entries(LEGACY_MUSCLE_MAP).map(([k, v]) => [key(k), [...v]] as [string, MuscleGroup[]]),
    ...Object.entries(LEGACY_MUSCLE_LABELS).map(([k, v]) => [key(k), [v]] as [string, MuscleGroup[]]),
  ]);
  const found: MuscleGroup[] = [];
  for (const part of text.split(/[,;/+]/)) for (const m of byLabel.get(key(part)) ?? []) if (!found.includes(m)) found.push(m);
  return found;
}

/** Libellés des V2 à V11, relus à l'import des anciens CSV et PDF. */
export const LEGACY_MUSCLE_LABELS: Readonly<Record<string, MuscleGroup>> = {
  Pectoraux: 'chest_mid',
  'Haut du dos': 'traps_mid_rhomboids',
  Dorsaux: 'lats',
  Épaules: 'deltoid_lateral',
  Triceps: 'triceps_lateral',
  'Avant-bras': 'forearms',
  Abdominaux: 'abs_rectus',
  Ischios: 'hamstrings',
  Biceps: 'biceps',
  Trapèzes: 'traps_upper',
};

/** Libellé court d'un faisceau, affiché sous le titre de son groupe (puces du créateur, feuille « = »). */
export const MUSCLE_SHORT_LABELS: Record<MuscleGroup, string> = {
  deltoid_anterior: 'Antérieur (avant)',
  deltoid_lateral: 'Latéral (milieu)',
  deltoid_posterior: 'Postérieur (arrière)',
  chest_upper: 'Haut (claviculaire)',
  chest_mid: 'Milieu (sternal)',
  chest_lower: 'Bas (inférieur)',
  traps_upper: 'Trapèzes supérieurs',
  traps_mid_rhomboids: 'Trapèzes moyens & rhomboïdes',
  lats: 'Grand dorsal',
  lower_back: 'Lombaires',
  biceps: 'Biceps & brachial',
  triceps_lateral: 'Triceps latéral & médial',
  triceps_long: 'Triceps chef long',
  forearms: 'Avant-bras & poigne',
  quads: 'Quadriceps',
  hamstrings: 'Ischio-jambiers',
  glutes: 'Fessiers',
  adductors: 'Adducteurs',
  calves: 'Mollets',
  abs_rectus: 'Grand droit',
  abs_obliques: 'Obliques & transverse',
};

/** Repère de position, affiché sous le nom du faisceau (« avant », « haut »…). */
export const MUSCLE_HINTS: Record<MuscleGroup, string> = {
  deltoid_anterior: 'avant de l’épaule',
  deltoid_lateral: 'milieu de l’épaule',
  deltoid_posterior: 'arrière de l’épaule',
  chest_upper: 'haut des pectoraux',
  chest_mid: 'milieu des pectoraux',
  chest_lower: 'bas des pectoraux',
  traps_upper: 'haut du dos, cou',
  traps_mid_rhomboids: 'milieu du dos, entre les omoplates',
  lats: 'largeur du dos',
  lower_back: 'bas du dos',
  biceps: 'avant du bras',
  triceps_lateral: 'arrière du bras, côté extérieur',
  triceps_long: 'arrière du bras, côté intérieur',
  forearms: 'avant-bras, préhension',
  quads: 'avant de la cuisse',
  hamstrings: 'arrière de la cuisse',
  glutes: 'fessiers',
  adductors: 'intérieur de la cuisse',
  calves: 'mollets',
  abs_rectus: 'abdominaux « tablette »',
  abs_obliques: 'flancs, sangle',
};
