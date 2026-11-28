/**
 * Interprétation locale complète (V9), repli de Gemini, 100 % hors ligne :
 *   1. question posée au copilote → mode Question (réponse locale en lecture seule) ;
 *   2. sinon, sensations (bilan, RPE, muscles douloureux, notes techniques)
 *      + séries décrites dans la même phrase.
 * Fonctions pures : aucune lecture de la base, aucune écriture, aucun réseau.
 */
import type { Exercise } from '../types/workout';
import { hasReview, type InterpretResult } from './actions';
import { interpretLocally } from './nlParser';
import { detectQuestion } from './questions';
import { detectWorkoutRequest } from './workoutRequest';
import { parseSensations, stripSensationClauses } from './sensations';

type ExerciseInfo = Pick<Exercise, 'id' | 'name' | 'trackingMode' | 'tracksDistance'>;

export function interpretLocalFull(text: string, exercises: readonly ExerciseInfo[], now: number = Date.now()): InterpretResult {
  const question = detectQuestion(text, exercises);
  if (question) return { source: 'local', model: null, actions: [], notice: null, error: null, review: null, question, workoutRequest: null };

  // Demande de séance sur mesure (V9.1) : préparée ensuite sur l'appareil (planner.ts).
  const workoutRequest = detectWorkoutRequest(text);
  if (workoutRequest) return { source: 'local', model: null, actions: [], notice: null, error: null, review: null, question: null, workoutRequest };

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
