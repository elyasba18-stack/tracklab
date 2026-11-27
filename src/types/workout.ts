/**
 * Types stricts du domaine TrackLab.
 * Les listes `as const` servent à la fois de types et de référentiel de validation (import JSON).
 */

export const EXERCISE_CATEGORIES = ['machine', 'free-weight', 'bodyweight', 'cardio'] as const;
export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];

/** Identifiants standardisés des groupes musculaires (V2). */
export const MUSCLE_GROUPS = [
  'chest',
  'back_upper',
  'lats',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'abs',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/**
 * Identifiants de la V1, convertis vers ceux de la V2 (migration Dexie et import
 * d'anciens exports). Un identifiant sans équivalent est simplement retiré.
 */
export const LEGACY_MUSCLE_MAP: Readonly<Record<string, readonly MuscleGroup[]>> = {
  back: ['back_upper', 'lats'],
  core: ['abs'],
  adductors: ['quads'],
  abductors: ['glutes'],
  'full-body': [],
};

/** Ce que l'on saisit pour une série. */
export const TRACKING_MODES = ['weight-reps', 'reps', 'duration'] as const;
export type TrackingMode = (typeof TRACKING_MODES)[number];

export interface Exercise {
  id: string;
  name: string;
  category: ExerciseCategory;
  muscles: MuscleGroup[];
  tracking: TrackingMode;
  /** `true` pour un exercice créé par l'utilisateur. */
  isCustom: boolean;
  /** Horodatage ms (0 pour la bibliothèque initiale). */
  createdAt: number;
}

export interface Workout {
  id: string;
  startedAt: number;
  /** `null` tant que la séance est en cours. */
  endedAt: number | null;
}

export interface WorkoutSet {
  id: string;
  workoutId: string;
  exerciseId: string;
  /** Ordre de création dans la séance. */
  order: number;
  weightKg: number;
  reps: number;
  durationSec: number;
  completed: boolean;
  completedAt: number | null;
}

/** Champs modifiables d'une série depuis l'UI. */
export type SetPatch = Partial<Pick<WorkoutSet, 'weightKg' | 'reps' | 'durationSec' | 'completed'>>;
export type SetValues = Pick<WorkoutSet, 'weightKg' | 'reps' | 'durationSec'>;

/** Mesure de poids de corps (V3). Une mesure par jour au plus. */
export interface BodyMetric {
  id: string;
  /** Jour local au format `YYYY-MM-DD`. */
  date: string;
  weightKg: number;
  note: string;
}

export interface AppSettings {
  restSeconds: number;
  vibration: boolean;
  sound: boolean;
  /** Objectif de poids de corps (V3), `null` si non défini. */
  targetWeightKg: number | null;
}

export interface SettingsEntry {
  key: 'app';
  value: AppSettings;
}

export const EXPORT_SCHEMA_VERSION = 3 as const;
/** Versions de format d'export encore acceptées à l'import. */
export const SUPPORTED_EXPORT_VERSIONS: readonly number[] = [1, 2, 3];

export interface ExportPayload {
  app: 'TrackLab';
  schemaVersion: typeof EXPORT_SCHEMA_VERSION;
  exportedAt: string;
  exercises: Exercise[];
  workouts: Workout[];
  sets: WorkoutSet[];
  /** Absent des exports V1 / V2 : restauré comme liste vide. */
  bodyMetrics: BodyMetric[];
  settings: AppSettings;
}

export const CATEGORY_LABELS: Record<ExerciseCategory, string> = {
  machine: 'Machines',
  'free-weight': 'Poids libres',
  bodyweight: 'Poids du corps',
  cardio: 'Cardio',
};

export const MUSCLE_LABELS: Record<MuscleGroup, string> = {
  chest: 'Pectoraux',
  back_upper: 'Haut du dos',
  lats: 'Dorsaux',
  shoulders: 'Épaules',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Avant-bras',
  abs: 'Abdominaux',
  quads: 'Quadriceps',
  hamstrings: 'Ischios',
  glutes: 'Fessiers',
  calves: 'Mollets',
};
