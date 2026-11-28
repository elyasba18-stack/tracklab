/**
 * Actions proposées par le copilote (V7) — format commun au parseur local et à Gemini.
 * Ce ne sont que des PROPOSITIONS : rien n'est écrit en base avant « Valider et enregistrer ».
 */
import type { MuscleGroup, SetDraft, TemplateEnvironment, TrackingMode } from '../types/workout';

export type ParsedWorkoutAction =
  /** Séries à ajouter à la séance en cours (ou à une nouvelle séance libre). */
  | { kind: 'add-sets'; exerciseId: string; sets: SetDraft[] }
  /** Séance déjà effectuée, à consigner dans le Carnet. */
  | {
      kind: 'log-past-session';
      startedAt: number;
      title: string | null;
      entries: Array<{ exerciseId: string; sets: SetDraft[] }>;
    }
  /** Ajustement des séries restantes d'un exercice de la séance en cours. */
  | { kind: 'adjust-load'; exerciseId: string; weightKg: number | null; addedWeightKg: number | null; reps: number | null };

/**
 * Bilan de sensations (V9) : note, difficulté estimée, muscles douloureux, notes techniques.
 * Simple PROPOSITION, éditable dans l'aperçu, écrite seulement après « Valider et enregistrer ».
 */
export interface SessionReview {
  /** Note de bilan synthétique, visible dans le Carnet. */
  note: string | null;
  /** Difficulté ressentie estimée (RPE 1 à 10). */
  suggestedRpe: number | null;
  /** Muscles en douleur / crampe à ajouter aux muscles sollicités de la séance (fatigue 72 h). */
  extraMuscles: MuscleGroup[];
  /** Sensations visant un exercice précis, proposées en note technique persistante. */
  exerciseNotes: Array<{ exerciseId: string; note: string }>;
}

/** Questions comprises par le mode Question (V9), répondues localement en lecture seule. */
export const QUESTION_INTENTS = [
  'fatigue',
  'sessions-week',
  'last-performance',
  'personal-record',
  'last-session',
  'weekly-summary',
  'bodyweight',
  'unknown',
] as const;
export type QuestionIntent = (typeof QUESTION_INTENTS)[number];

export interface CopilotQuestion {
  intent: QuestionIntent;
  exerciseId: string | null;
  muscle: MuscleGroup | null;
}

/**
 * Demande de séance sur mesure (V9.1, `create_workout`) : muscles visés, muscles à ménager,
 * exercices proposés. La séance est finalisée SUR L'APPAREIL (copilot/planner.ts) avec la
 * fatigue 72 h et les charges du Carnet, qui ne quittent jamais l'appareil.
 */
export interface WorkoutRequest {
  targetMuscles: MuscleGroup[];
  avoidMuscles: MuscleGroup[];
  /** Exercices proposés par Gemini (catalogue), dans l'ordre ; vide : choix local. */
  exerciseIds: string[];
  environment: TemplateEnvironment | null;
  exerciseCount: number | null;
}

/** Un bilan contient-il au moins une information ? */
export const hasReview = (review: SessionReview | null | undefined): review is SessionReview =>
  Boolean(review && (review.note || review.suggestedRpe !== null || review.extraMuscles.length > 0 || review.exerciseNotes.length > 0));

export interface InterpretResult {
  source: 'gemini' | 'local';
  /** Modèle Gemini utilisé, `null` pour l'analyse locale. */
  model: string | null;
  actions: ParsedWorkoutAction[];
  /** Information non bloquante (bascule hors ligne, clé absente…). */
  notice: string | null;
  /** Rien de compris : message à afficher. */
  error: string | null;
  /** Bilan de sensations (V9), `null` s'il n'y en a pas. */
  review?: SessionReview | null;
  /** Question posée au copilote (V9) : réponse locale, aucune écriture. */
  question?: CopilotQuestion | null;
  /** Demande de séance sur mesure (V9.1) : séance préparée localement, à valider. */
  workoutRequest?: WorkoutRequest | null;
}

export const MAX_SETS_PER_ACTION = 20;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Série cohérente avec la modalité (champs hors sujet remis à zéro, bornes de sécurité). */
export function sanitizeDraft(raw: Partial<Record<keyof SetDraft, unknown>>, mode: TrackingMode): SetDraft {
  const rpe = typeof raw.rpe === 'number' && raw.rpe >= 1 && raw.rpe <= 10 ? Math.round(raw.rpe * 2) / 2 : null;
  const distance = typeof raw.distanceMeters === 'number' && raw.distanceMeters > 0 ? Math.round(clamp(raw.distanceMeters, 1, 100_000)) : null;
  return {
    weightKg: mode === 'weighted' ? Math.round(clamp(num(raw.weightKg), 0, 1000) * 100) / 100 : 0,
    addedWeightKg: mode === 'bodyweight' ? Math.round(clamp(num(raw.addedWeightKg), 0, 300) * 100) / 100 : 0,
    reps: mode === 'timed' ? 0 : Math.round(clamp(num(raw.reps), 0, 999)),
    durationSec: mode === 'timed' ? Math.round(clamp(num(raw.durationSec), 0, 36_000) * 10) / 10 : 0,
    distanceMeters: mode === 'timed' ? distance : null,
    rpe,
  };
}

/** Nombre total de séries d'une liste d'actions. */
export const countSets = (actions: readonly ParsedWorkoutAction[]): number =>
  actions.reduce(
    (n, a) => n + (a.kind === 'add-sets' ? a.sets.length : a.kind === 'log-past-session' ? a.entries.reduce((m, e) => m + e.sets.length, 0) : 0),
    0,
  );
