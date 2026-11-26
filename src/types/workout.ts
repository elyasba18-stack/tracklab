/**
 * Types stricts du domaine TrackLab.
 * Les listes `as const` servent à la fois de types et de référentiel de validation (import JSON).
 */

export const EXERCISE_CATEGORIES = ['machine', 'free-weight', 'bodyweight', 'cardio'] as const;
export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];

export const MUSCLE_GROUPS = [
  'chest',
  'back',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'adductors',
  'abductors',
  'core',
  'full-body',
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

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

export interface AppSettings {
  restSeconds: number;
  vibration: boolean;
  sound: boolean;
}

export interface SettingsEntry {
  key: 'app';
  value: AppSettings;
}

export const EXPORT_SCHEMA_VERSION = 1 as const;

export interface ExportPayload {
  app: 'TrackLab';
  schemaVersion: typeof EXPORT_SCHEMA_VERSION;
  exportedAt: string;
  exercises: Exercise[];
  workouts: Workout[];
  sets: WorkoutSet[];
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
  back: 'Dos',
  shoulders: 'Épaules',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Avant-bras',
  quads: 'Quadriceps',
  hamstrings: 'Ischios',
  glutes: 'Fessiers',
  calves: 'Mollets',
  adductors: 'Adducteurs',
  abductors: 'Abducteurs',
  core: 'Abdos / gainage',
  'full-body': 'Corps entier',
};
