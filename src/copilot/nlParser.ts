/**
 * Saisie en langage naturel du copilote — parseur 100 % local et hors ligne
 * (V6.1, étendu en V7 ; repli automatique de Gemini).
 *
 * Comprend des commandes courtes comme :
 *   « 3x10 développé couché 75kg », « 4 séries de 10 au développé couché à 75 kg, RPE 8 »,
 *   « squat 5×5 @100 », « tractions 4x8 +10kg », « gainage 3x45s », « sprint 6x100m »,
 *   « sprint 100m 13.4s », et plusieurs exercices : « 4x12 tractions 10 kg et 3x45s gainage ».
 * « hier » / « avant-hier » produisent une séance passée à consigner dans le Carnet.
 *
 * Fonctions pures : aucune lecture de la base (la liste d'exercices est fournie par
 * l'appelant via l'adaptateur en lecture seule), aucune écriture, aucun réseau.
 */
import type { Exercise, SetDraft, SetValues } from '../types/workout';
import { formatChrono, formatDistance, formatDuration, formatKg } from '../utils/metrics';
import { synonymsOf } from './synonyms';
import { MAX_SETS_PER_ACTION, type InterpretResult, type ParsedWorkoutAction } from './actions';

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

/** Format attendu, formulé de façon neutre (V9.1). */
export const NL_EXAMPLE = 'séries × répétitions, exercice, charge';

export const normalize = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[()·;:/'’-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const toNumber = (raw: string): number => Number.parseFloat(raw.replace(',', '.'));

/** Mots sans valeur pour reconnaître un exercice. */
const STOP_WORDS = new Set([
  'de', 'du', 'des', 'la', 'le', 'les', 'a', 'au', 'aux', 'en', 'avec', 'et', 'series', 'serie', 'reps', 'rep',
  'repetitions', 'fois', 'j', 'ai', 'fait', 'faits', 'puis', 'sur', 'pour',
]);

const wordsOf = (text: string): string[] =>
  normalize(text)
    .split(' ')
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));

/** Exercice le plus proche du texte libre (nom et synonymes, préfixes tolérés), ou `null`. */
export function matchExercise<T extends ExerciseInfo>(query: string, exercises: readonly T[]): T | null {
  const words = wordsOf(query);
  if (words.length === 0) return null;
  const joined = words.join(' ');

  let best: T | null = null;
  let bestScore = 0;
  for (const exercise of exercises) {
    for (const candidate of [exercise.name, ...synonymsOf(exercise.id)]) {
      const name = normalize(candidate);
      const nameWords = name.split(' ').filter((w) => !STOP_WORDS.has(w));
      let score = 0;
      for (const w of words) {
        if (nameWords.includes(w)) score += 2;
        else if (nameWords.some((n) => n.startsWith(w) || (w.length >= 4 && n.length >= 4 && w.startsWith(n)))) score += 1;
      }
      if (score === 0) continue;
      // Correspondance exacte favorisée ; à égalité, le nom le plus court puis l'ordre alphabétique.
      const value = score / words.length + (nameWords.join(' ') === joined ? 1 : 0) - nameWords.length * 0.01;
      if (value > bestScore || (value === bestScore && best && exercise.name.localeCompare(best.name, 'fr') < 0)) {
        bestScore = value;
        best = exercise;
      }
    }
  }
  // Au moins la moitié des mots saisis doivent correspondre.
  return bestScore >= 0.5 ? best : null;
}

/**
 * Analyse UNE commande. Motifs acceptés : « 3x10 », « 3 séries de 10 », « 3x45s »,
 * « 6x100m », ou un effort chronométré unique (« sprint 100m 13.4s », « gainage 45s »).
 * Charge facultative : « 75kg », « à 75 kg », « @75 », « +10kg » (lest au poids du corps).
 */
export function parseWorkoutCommand(input: string, exercises: readonly ExerciseInfo[]): ParseResult {
  let text = ` ${input.replace(/[×*]/g, 'x')} `;

  let sets: number | null = null;
  let amount: number | null = null;
  let unit: string | null = null;

  const scheme =
    /(\d{1,2})\s*x\s*(\d+(?:[.,]\d+)?)\s*(min|sec|s|m)?(?=[\s@+,]|$)/i.exec(text) ??
    /(\d{1,2})\s*s[ée]ries?\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*(min|sec|s|m)?(?=[\s@+,]|$)/i.exec(text);
  if (scheme) {
    sets = Number.parseInt(scheme[1]!, 10);
    amount = toNumber(scheme[2]!);
    unit = scheme[3]?.toLowerCase() ?? null;
    text = text.replace(scheme[0], ' ');
  }

  let rpe: number | null = null;
  const rpeMatch = /\brpe\s*(\d{1,2}(?:[.,]5)?)\b/i.exec(text);
  if (rpeMatch) {
    const value = toNumber(rpeMatch[1]!);
    if (value >= 1 && value <= 10) rpe = value;
    text = text.replace(rpeMatch[0], ' ');
  }

  // Effort chronométré unique : distance et/ou durée sans « séries × … ».
  let singleDistance: number | null = null;
  let singleDuration: number | null = null;
  if (sets === null) {
    const distance = /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(km|m)\b/i.exec(text);
    if (distance) {
      singleDistance = Math.round(toNumber(distance[1]!) * (distance[2]!.toLowerCase() === 'km' ? 1000 : 1));
      text = text.replace(distance[0], ' ');
    }
    const duration = /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(min|sec|s)\b/i.exec(text);
    if (duration) {
      singleDuration = toNumber(duration[1]!) * (duration[2]!.toLowerCase() === 'min' ? 60 : 1);
      text = text.replace(duration[0], ' ');
    }
  }

  // « 75kg », « +10kg » ou « @75 » ; au poids du corps, la charge saisie est toujours du lest.
  let weight: number | null = null;
  const weightMatch = /\+?\s*(\d+(?:[.,]\d+)?)\s*kg\b/i.exec(text) ?? /@\s*\+?\s*(\d+(?:[.,]\d+)?)/.exec(text);
  if (weightMatch) {
    weight = toNumber(weightMatch[1]!);
    text = text.replace(weightMatch[0], ' ');
  }

  const exercise = matchExercise(text, exercises);
  const singleEffort = singleDistance !== null || singleDuration !== null;
  if (sets === null && (!singleEffort || exercise?.trackingMode !== 'timed')) {
    return { ok: false, error: `Indiquez ${NL_EXAMPLE}.` };
  }
  if (!exercise) {
    const rest = text.replace(/[,]/g, ' ').trim();
    return { ok: false, error: rest ? `Exercice non reconnu : « ${rest} ».` : 'Précisez l’exercice.' };
  }

  if (sets === null) {
    // Effort unique (sprint chronométré, gainage tenu…)
    sets = 1;
    amount = null;
  }
  if (sets < 1 || sets > MAX_SETS_PER_ACTION) return { ok: false, error: `Entre 1 et ${MAX_SETS_PER_ACTION} séries.` };
  if (amount !== null && !(amount > 0)) return { ok: false, error: 'Le nombre de répétitions doit être positif.' };

  const values: SetValues = { weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null };
  let detail: string;
  switch (exercise.trackingMode) {
    case 'weighted':
      if (unit || amount === null) return { ok: false, error: `${exercise.name} se saisit en répétitions et en kg.` };
      values.reps = Math.round(amount);
      values.weightKg = weight ?? 0;
      detail = `${values.reps} réps${weight !== null ? ` · ${formatKg(values.weightKg)} kg` : ' · charge à préciser'}`;
      break;
    case 'bodyweight':
      if (unit || amount === null) return { ok: false, error: `${exercise.name} se saisit en répétitions.` };
      values.reps = Math.round(amount);
      values.addedWeightKg = weight ?? 0;
      detail = `${values.reps} réps · poids du corps${values.addedWeightKg > 0 ? ` +${formatKg(values.addedWeightKg)} kg` : ''}`;
      break;
    case 'timed':
      if (amount === null) {
        values.distanceMeters = singleDistance;
        values.durationSec = singleDuration ?? 0;
      } else if (unit === 'm') {
        values.distanceMeters = Math.round(amount);
      } else {
        values.durationSec = unit === 'min' ? amount * 60 : amount;
      }
      detail = [
        values.distanceMeters ? formatDistance(values.distanceMeters) : null,
        values.durationSec ? (Number.isInteger(values.durationSec) ? formatDuration(values.durationSec) : formatChrono(values.durationSec)) : null,
      ]
        .filter(Boolean)
        .join(' en ');
      break;
  }

  return {
    ok: true,
    command: { exercise, sets, values, rpe, summary: `${sets} × ${detail} · ${exercise.name}` },
  };
}

/** Séries « brouillon » d'une commande analysée. */
export function commandToDrafts(command: ParsedCommand): SetDraft[] {
  return Array.from({ length: command.sets }, () => ({ ...command.values, rpe: command.rpe }));
}

const DAY_MARKERS: ReadonlyArray<readonly [RegExp, number]> = [
  [/\bavant[- ]hier\b/i, 2],
  [/\bhier\b/i, 1],
];

/** Mots de contexte retirés avant l'analyse (lieu, formules). */
const CONTEXT_WORDS = /\b(?:j['’]ai\s+fait|j['’]ai|à\s+la\s+maison|a\s+la\s+maison|à\s+la\s+salle|a\s+la\s+salle|dehors|au\s+parc|ce\s+matin|ce\s+soir)\b/gi;

/** Séparation en clauses : « ; », retours à la ligne, « et », « puis », et virgules entre deux exercices. */
function splitClauses(text: string): string[] {
  const hasSets = (s: string) => /\d\s*[x×*]\s*\d|\d+\s*s[ée]ries?|\d+(?:[.,]\d+)?\s*(?:km|m|s|sec|min)\b/i.test(s);
  const parts = text.split(/;|\n|,|\s+et\s+|\s+puis\s+/i).map((s) => s.trim()).filter(Boolean);
  const clauses: string[] = [];
  for (const part of parts) {
    // Un morceau sans séries (« RPE 8 », « 12,5 kg ») complète la clause précédente.
    if (clauses.length > 0 && !hasSets(part)) clauses[clauses.length - 1] += ` ${part}`;
    else clauses.push(part);
  }
  return clauses;
}

/**
 * Analyse locale complète (repli de Gemini) : une ou plusieurs commandes, et séance
 * passée si la phrase mentionne « hier » ou « avant-hier » (consignée à 18 h ce jour-là).
 */
export function interpretLocally(input: string, exercises: readonly ExerciseInfo[], now: number = Date.now()): InterpretResult {
  let text = input;
  let daysAgo = 0;
  for (const [pattern, days] of DAY_MARKERS) {
    if (pattern.test(text)) {
      daysAgo = days;
      text = text.replace(pattern, ' ');
      break;
    }
  }
  text = text.replace(CONTEXT_WORDS, ' ');

  const commands: ParsedCommand[] = [];
  let firstError: string | null = null;
  for (const clause of splitClauses(text)) {
    const result = parseWorkoutCommand(clause, exercises);
    if (result.ok) commands.push(result.command);
    else firstError ??= result.error;
  }
  if (commands.length === 0) {
    return { source: 'local', model: null, actions: [], notice: null, error: firstError ?? `Format attendu : ${NL_EXAMPLE}.` };
  }

  let actions: ParsedWorkoutAction[];
  if (daysAgo > 0) {
    const day = new Date(now);
    day.setDate(day.getDate() - daysAgo);
    day.setHours(18, 0, 0, 0);
    actions = [
      {
        kind: 'log-past-session',
        startedAt: day.getTime(),
        title: null,
        entries: commands.map((c) => ({ exerciseId: c.exercise.id, sets: commandToDrafts(c) })),
      },
    ];
  } else {
    actions = commands.map((c) => ({ kind: 'add-sets', exerciseId: c.exercise.id, sets: commandToDrafts(c) }));
  }
  return {
    source: 'local',
    model: null,
    actions,
    notice: firstError && commands.length > 0 ? `Partie non comprise : ${firstError}` : null,
    error: null,
  };
}
