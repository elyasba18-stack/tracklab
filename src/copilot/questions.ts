/**
 * Mode Question (V9) — reconnaissance locale d'une question posée au copilote
 * (« Quels muscles sont encore fatigués ? », « Combien de séances cette semaine ? »,
 * « Quel était mon dernier poids au rowing barre ? »). Fonction pure, hors ligne.
 * La réponse est calculée par answers.ts, en lecture seule.
 */
import type { Exercise, MuscleGroup } from '../types/workout';
import type { CopilotQuestion, QuestionIntent } from './actions';
import { matchExercise } from './nlParser';
import { MUSCLE_WORDS, words } from './sensations';

type ExerciseInfo = Pick<Exercise, 'id' | 'name' | 'trackingMode' | 'tracksDistance'>;

const INTERROGATIVE = /^(?:quel|quels|quelle|quelles|combien|est ce|qu est ce|quand|ou en|comment|c est quoi|dis moi|donne moi|montre moi|rappelle moi|j en suis|ai je|suis je)\b/;

/** Mots retirés avant de chercher l'exercice visé par la question. */
const QUESTION_NOISE =
  /\b(?:quel|quels|quelle|quelles|etait|est|sont|mon|ma|mes|dernier|derniere|derniers|poids|charge|charges|record|records|pr|meilleur|meilleure|max|perf|performance|fois|sur|au|a|la|le|les|de|du|des|en|combien|j|ai|fait|faite|souleve|pousse|tire|qu|est ce|dis|moi|donne|rappelle)\b/g;

function muscleOf(n: string): MuscleGroup | null {
  // V12 : le premier faisceau désigné ; la réponse détaille tout son groupe.
  for (const [muscles, list] of MUSCLE_WORDS) if (list.some((w) => new RegExp(`(?:^| )${w}(?: |$)`).test(n))) return muscles[0] ?? null;
  return null;
}

/** La phrase est-elle une question ? Si oui, laquelle (intention + exercice / muscle visés). */
export function detectQuestion(text: string, exercises: readonly ExerciseInfo[]): CopilotQuestion | null {
  const n = words(text);
  if (!n) return null;
  const isQuestion = text.trim().endsWith('?') || INTERROGATIVE.test(n);
  if (!isQuestion) return null;

  const exerciseText = n.replace(QUESTION_NOISE, ' ').replace(/\s+/g, ' ').trim();
  const exercise = exerciseText ? matchExercise(exerciseText, exercises) : null;
  const muscle = muscleOf(n);

  let intent: QuestionIntent = 'unknown';
  if (/\b(?:fatigue|fatigues|fatiguee|fatiguees|recupere|recuperes|recuperation|courbature|repos|reposer|frais)\b/.test(n)) intent = 'fatigue';
  else if (/\bcombien\b.*\bseances?\b|\bseances?\b.*\bcette semaine\b|\bnombre de seances?\b/.test(n)) intent = 'sessions-week';
  else if (/\b(?:record|records|pr|meilleur|meilleure|max|maximum)\b/.test(n)) intent = exercise ? 'personal-record' : 'unknown';
  else if (/\b(?:poids de corps|je pese|mon poids|pesee)\b/.test(n) && !exercise) intent = 'bodyweight';
  else if (/\b(?:dernier|derniere|derniers|la derniere fois|combien)\b/.test(n) && exercise) intent = 'last-performance';
  else if (/\b(?:derniere seance|dernier entrainement|quand)\b/.test(n)) intent = 'last-session';
  else if (/\b(?:series|bilan|semaine|travailler|volume|progression|programme)\b/.test(n)) intent = 'weekly-summary';
  else if (exercise) intent = 'last-performance';

  return {
    intent,
    exerciseId: intent === 'last-performance' || intent === 'personal-record' ? (exercise?.id ?? null) : null,
    muscle: intent === 'fatigue' ? muscle : null,
  };
}
