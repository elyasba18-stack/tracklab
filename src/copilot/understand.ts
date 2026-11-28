/**
 * Interprétation locale complète (V9), repli de Gemini, 100 % hors ligne :
 *   1. question posée au copilote → mode Question (réponse locale en lecture seule) ;
 *   2. sinon, sensations (bilan, RPE, muscles douloureux, notes techniques)
 *      + séries décrites dans la même phrase.
 * Fonctions pures : aucune lecture de la base, aucune écriture, aucun réseau.
 */
import type { Exercise } from '../types/workout';
import { hasReview, type InterpretResult, type WorkoutRequest } from './actions';
import { interpretLocally } from './nlParser';
import { detectQuestion } from './questions';
import { detectWorkoutRequest, refineWorkoutRequest } from './workoutRequest';
import { parseSensations, stripSensationClauses } from './sensations';

type ExerciseInfo = Pick<Exercise, 'id' | 'name' | 'trackingMode' | 'tracksDistance'>;

export interface LocalContext {
  /** Demande de séance du tour précédent (mémoire de discussion V10), pour l'affiner. */
  previousRequest?: WorkoutRequest | null;
}

export function interpretLocalFull(text: string, exercises: readonly ExerciseInfo[], now: number = Date.now(), context: LocalContext = {}): InterpretResult {
  const question = detectQuestion(text, exercises);
  if (question) return { source: 'local', model: null, actions: [], notice: null, error: null, review: null, question, workoutRequest: null };

  // Demande de séance sur mesure (V9.1) : préparée ensuite sur l'appareil (planner.ts).
  const workoutRequest = detectWorkoutRequest(text);
  if (workoutRequest) return { source: 'local', model: null, actions: [], notice: null, error: null, review: null, question: null, workoutRequest };
  // 2e tour : la phrase affine la séance proposée juste avant (V10).
  const refined = context.previousRequest ? refineWorkoutRequest(context.previousRequest, text) : null;
  if (refined) return { source: 'local', model: null, actions: [], notice: 'Séance précédente ajustée.', error: null, review: null, question: null, workoutRequest: refined };

  const review = parseSensations(text, exercises);
  const rest = hasReview(review) ? stripSensationClauses(text) : text;
  const parsed = rest.trim()
    ? interpretLocally(rest, exercises, now)
    : { source: 'local' as const, model: null, actions: [], notice: null, error: null };

  if (hasReview(review)) {
    // Un bilan seul est une réponse valide : pas d'erreur « séries manquantes ».
    return { ...parsed, error: null, notice: parsed.actions.length > 0 ? parsed.notice : null, review, question: null, workoutRequest: null };
  }
  return { ...parsed, review: null, question: null, workoutRequest: null };
}
