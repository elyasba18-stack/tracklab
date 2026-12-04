import type { TrackSample } from '../utils/telemetry';
import type { MuscleRoles } from '../utils/muscleRoles';
import type { TrainingCycle } from '../utils/cycle';
import type { MuscleGroup } from '../data/muscles';

/** Référentiel musculaire (V12.2.1) : source unique dans `src/data/muscles.ts`. */
export * from '../data/muscles';

/**
 * Types stricts du domaine TrackLab.
 * Les listes `as const` servent à la fois de types et de référentiel de validation (import JSON).
 */

export const EXERCISE_CATEGORIES = ['machine', 'free-weight', 'bodyweight', 'cardio', 'plyometrics'] as const;
export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];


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
  /**
   * Supersets de la séance (V13) : exercices liés au suivant (ordre de la séance). Repos
   * seulement en fin de tour. Absent : liens du modèle d'origine (`TemplateItem.circuit`).
   */
  supersets?: string[];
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
  /** Vitesse affichée par le tapis (km/h, V13.0.1) : sans distance saisie, distance estimée. */
  speedKmh?: number;
  /** Inclinaison du tapis (%). */
  inclinePct?: number;
  /** Niveau de résistance (vélo, elliptique, stepper, rameur…). */
  level?: number;
  /** Étages ou marches montés (escalier, V13.0.1). */
  floors?: number;
  /** Tours ou répétitions (corde à sauter, rounds, cardio libre, V13.0.1). */
  rounds?: number;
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
  /** Repos par défaut (isolation, V13 : exercices sur un ou deux muscles). */
  restSeconds: number;
  /** Repos par défaut des polyarticulaires (V13 : squat, développé, tirages…). */
  restCompoundSec: number;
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

export const EXPORT_SCHEMA_VERSION = 19 as const;
/** Versions de format d'export encore acceptées à l'import. */
export const SUPPORTED_EXPORT_VERSIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];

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

