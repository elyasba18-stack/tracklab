/**
 * Saisie en langage naturel du copilote (V6.1) — parseur 100 % local et hors ligne.
 *
 * Comprend des commandes courtes comme :
 *   « 3x10 développé couché 75kg », « squat 5×5 @100 », « tractions 4x8 +10kg »,
 *   « gainage 3x45s », « sprint 6x100m », « 3*12 curl 12,5 kg rpe 8 ».
 *
 * Fonctions pures : aucune lecture de la base (la liste d'exercices est fournie par
 * l'appelant via l'adaptateur en lecture seule), aucune écriture, aucun réseau.
 * Le résultat est une PROPOSITION : l'UI n'ajoute les séries qu'après validation.
 */
import type { Exercise, SetValues } from '../types/workout';
import { formatDistance, formatDuration, formatKg } from '../utils/metrics';

type ExerciseInfo = Pick<Exercise, 'id' | 'name' | 'trackingMode' | 'tracksDistance'>;

export interface ParsedCommand {
  exercise: ExerciseInfo;
  sets: number;
  values: SetValues;
  rpe: number | null;
  /** Résumé lisible de ce qui sera ajouté. */
  summary: string;
}

export type ParseResult = { ok: true; command: ParsedCommand } | { ok: false; error: string };

export const NL_EXAMPLE = '3x10 développé couché 75kg';
const MAX_SETS = 20;

const normalize = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[()·,;:/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const toNumber = (raw: string): number => Number.parseFloat(raw.replace(',', '.'));

/** Mots sans valeur pour reconnaître un exercice. */
const STOP_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'a', 'au', 'aux', 'en', 'avec', 'et', 'series', 'serie', 'reps', 'rep']);

/** Exercice le plus proche du texte libre (mots communs, préfixes tolérés), ou `null`. */
export function matchExercise<T extends ExerciseInfo>(query: string, exercises: readonly T[]): T | null {
  const words = normalize(query)
    .split(' ')
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
  if (words.length === 0) return null;

  let best: T | null = null;
  let bestScore = 0;
  for (const exercise of exercises) {
    const name = normalize(exercise.name);
    const nameWords = name.split(' ');
    let score = 0;
    for (const w of words) {
      if (nameWords.includes(w)) score += 2;
      else if (nameWords.some((n) => n.startsWith(w) || (w.length >= 4 && w.startsWith(n) && n.length >= 4))) score += 1;
    }
    if (score === 0) continue;
    // À score égal : le nom le plus court (le plus spécifique) et la correspondance exacte d'abord.
    const normalizedScore = score / Math.max(words.length, 1) + (name === words.join(' ') ? 1 : 0) - nameWords.length * 0.01;
    // Égalité parfaite : ordre alphabétique, pour un résultat indépendant de l'ordre de la liste.
    if (normalizedScore > bestScore || (normalizedScore === bestScore && best && exercise.name.localeCompare(best.name, 'fr') < 0)) {
      bestScore = normalizedScore;
      best = exercise;
    }
  }
  // Au moins la moitié des mots saisis doivent correspondre.
  return bestScore >= 0.5 ? best : null;
}

/**
 * Analyse une commande. Exige un motif « séries × répétitions » (ou × durée / distance)
 * et un exercice reconnu. Charge facultative : « 75kg », « @75 », « +10kg » (lest).
 */
export function parseWorkoutCommand(input: string, exercises: readonly ExerciseInfo[]): ParseResult {
  let text = ` ${input.replace(/[×*]/g, 'x')} `;

  const scheme = /(\d{1,2})\s*x\s*(\d+(?:[.,]\d+)?)\s*(min|sec|s|m)?(?=[\s@+]|$)/i.exec(text);
  if (!scheme) return { ok: false, error: `Indiquez séries × répétitions, par exemple « ${NL_EXAMPLE} ».` };
  const sets = Number.parseInt(scheme[1]!, 10);
  const amount = toNumber(scheme[2]!);
  const unit = scheme[3]?.toLowerCase() ?? null;
  if (sets < 1 || sets > MAX_SETS) return { ok: false, error: `Entre 1 et ${MAX_SETS} séries.` };
  if (!(amount > 0)) return { ok: false, error: 'Le nombre de répétitions doit être positif.' };
  text = text.replace(scheme[0], ' ');

  let rpe: number | null = null;
  const rpeMatch = /\brpe\s*(\d{1,2}(?:[.,]5)?)\b/i.exec(text);
  if (rpeMatch) {
    const value = toNumber(rpeMatch[1]!);
    if (value >= 1 && value <= 10) rpe = value;
    text = text.replace(rpeMatch[0], ' ');
  }

  // « 75kg », « +10kg » ou « @75 » ; au poids du corps, la charge saisie est toujours du lest.
  let weight: number | null = null;
  const weightMatch = /\+?\s*(\d+(?:[.,]\d+)?)\s*kg\b/i.exec(text) ?? /@\s*\+?\s*(\d+(?:[.,]\d+)?)/.exec(text);
  if (weightMatch) {
    weight = toNumber(weightMatch[1]!);
    text = text.replace(weightMatch[0], ' ');
  }

  const exercise = matchExercise(text, exercises);
  if (!exercise) {
    const rest = text.trim();
    return { ok: false, error: rest ? `Exercice non reconnu : « ${rest} ».` : 'Précisez l’exercice.' };
  }

  const values: SetValues = { weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null };
  let detail: string;
  switch (exercise.trackingMode) {
    case 'weighted':
      if (unit) return { ok: false, error: `${exercise.name} se saisit en répétitions et en kg.` };
      values.reps = Math.round(amount);
      values.weightKg = weight ?? 0;
      detail = `${values.reps} reps${weight !== null ? ` · ${formatKg(values.weightKg)} kg` : ' · charge à préciser'}`;
      break;
    case 'bodyweight':
      if (unit) return { ok: false, error: `${exercise.name} se saisit en répétitions.` };
      values.reps = Math.round(amount);
      values.addedWeightKg = weight ?? 0;
      detail = `${values.reps} reps · PDC${values.addedWeightKg > 0 ? ` +${formatKg(values.addedWeightKg)} kg` : ''}`;
      break;
    case 'timed':
      if (unit === 'm') {
        values.distanceMeters = Math.round(amount);
        detail = formatDistance(values.distanceMeters);
      } else {
        values.durationSec = unit === 'min' ? amount * 60 : amount;
        detail = formatDuration(values.durationSec);
      }
      break;
  }

  return {
    ok: true,
    command: { exercise, sets, values, rpe, summary: `${sets} × ${detail} · ${exercise.name}` },
  };
}
