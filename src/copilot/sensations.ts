/**
 * Sensations de séance (V9) — analyse 100 % locale et hors ligne, repli de Gemini.
 *
 * Reconnaît dans une phrase libre : une note de bilan, une difficulté ressentie (RPE
 * estimé), les muscles douloureux / en crampe, et une note technique quand la sensation
 * vise un exercice précis. Fonctions pures : aucune lecture de la base, aucune écriture,
 * aucun réseau. Ce ne sont que des PROPOSITIONS, validées dans l'UI.
 */
import type { Exercise, MuscleGroup } from '../types/workout';
import type { SessionReview } from './actions';
import { matchExercise, normalize } from './nlParser';

type ExerciseInfo = Pick<Exercise, 'id' | 'name' | 'trackingMode' | 'tracksDistance'>;

export const MAX_NOTE_LENGTH = 280;
export const MAX_EXERCISE_NOTE_LENGTH = 80;

/** Mots (normalisés, sans accents) désignant chaque groupe musculaire. */
export const MUSCLE_WORDS: ReadonlyArray<readonly [MuscleGroup, readonly string[]]> = [
  ['forearms', ['avant bras', 'avantbras', 'poignet', 'poignets', 'poigne', 'grip', 'prehension']],
  ['biceps', ['biceps', 'bicep']],
  ['triceps', ['triceps', 'tricep']],
  ['chest', ['pecs', 'pectoraux', 'pectoral', 'poitrine']],
  ['shoulders', ['epaule', 'epaules', 'deltoide', 'deltoides', 'delto', 'deltos']],
  ['lats', ['dorsaux', 'dorsal', 'grand dorsal']],
  ['back_upper', ['haut du dos', 'trapeze', 'trapezes', 'dos', 'lombaires', 'lombaire']],
  ['abs', ['abdos', 'abdominaux', 'ventre', 'sangle']],
  ['quads', ['quadriceps', 'quadri', 'quadris', 'cuisse', 'cuisses']],
  ['hamstrings', ['ischio', 'ischios', 'ischio jambiers', 'ischiojambiers']],
  ['glutes', ['fessiers', 'fessier', 'fesses', 'fesse']],
  ['calves', ['mollet', 'mollets']],
];

/** Douleur, crampe, brûlure… : le muscle cité est ajouté à la fatigue 72 h. */
const PAIN_WORDS = [
  'crampe', 'crampes', 'douleur', 'douleurs', 'douloureux', 'douloureuse', 'douloureuses', 'mal', 'brule', 'brulent',
  'brulait', 'brulaient', 'brulant', 'brulante', 'brulure', 'brulures', 'tirent', 'tiraient', 'lachent', 'courbature',
  'courbatures', 'tetanise', 'tetanises', 'congestion', 'congestionne', 'congestionnes', 'tire', 'tiraille',
  'lache', 'lachait', 'sensible', 'sensibles', 'raide', 'raides', 'contracture', 'contractures',
];

/** Difficulté → RPE estimé (la plus forte gagne). Expressions normalisées. */
const EFFORT_LEVELS: ReadonlyArray<readonly [number, readonly string[]]> = [
  [10, ['echec total', 'je suis mort', 'completement mort', 'au bout du rouleau', 'a l agonie']],
  [9, ['mort', 'morte', 'cuit', 'cuite', 'epuise', 'epuisee', 'explose', 'exploser', 'rince', 'detruit', 'a bout', 'vide', 'ko', 'impossible', 'plus de jus', 'a fond', 'tres dur', 'tres difficile', 'enorme']],
  [8, ['dur', 'difficile', 'galere', 'galerer', 'lourd', 'lourde', 'intense', 'costaud', 'pique']],
  [7, ['fatigue', 'fatiguee', 'fatigues', 'crevé', 'creve', 'crevee', 'moyen', 'moyenne', 'un peu dur']],
  [6, ['correct', 'normal', 'normale', 'ca va', 'bien passe', 'pas mal']],
  [5, ['facile', 'en forme', 'bonne energie', 'pleine forme', 'super forme', 'leger', 'legere', 'tranquille', 'fluide', 'frais', 'fraiche']],
  [4, ['tres facile', 'trop facile', 'balade', 'promenade']],
];

/** Une clause contenant ceci est une description de séries, pas une sensation. */
const SET_PATTERN = /\d\s*[x×*]\s*\d|\d+\s*s[ée]ries?|\d+(?:[.,]\d+)?\s*(?:kg|km|m|s|sec|min)\b/i;

/** Texte réduit à des mots (sans accents ni ponctuation), pour la recherche d'expressions. */
export const words = (text: string): string => normalize(text).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const hasPhrase = (normalized: string, phrase: string): boolean => new RegExp(`(?:^| )${phrase.replace(/ /g, ' +')}(?: |$)`).test(normalized);

/** Clauses d'une phrase (ponctuation, « et », « mais », « puis »). */
export function splitSensationClauses(text: string): string[] {
  return text
    .split(/[.!?;\n,]|\s+(?:et|mais|puis)\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function musclesIn(text: string): MuscleGroup[] {
  const n = words(text);
  const found: MuscleGroup[] = [];
  for (const [muscle, words] of MUSCLE_WORDS) {
    if (words.some((w) => hasPhrase(n, w)) && !found.includes(muscle)) found.push(muscle);
  }
  // « haut du dos » ne doit pas compter aussi « dos » seul : déjà le même groupe.
  return found;
}

const isPain = (n: string) => PAIN_WORDS.some((w) => hasPhrase(n, w));

/** RPE estimé d'un texte (la plus forte difficulté exprimée), `null` sans indice. */
export function estimateRpe(text: string): number | null {
  const n = words(text);
  // « très facile » avant « facile », « un peu dur » avant « dur » : on teste les expressions longues d'abord.
  const matches: number[] = [];
  let rest = n;
  const phrases = EFFORT_LEVELS.flatMap(([level, list]) => list.map((p) => [level, words(p)] as const)).sort((a, b) => b[1].length - a[1].length);
  for (const [level, phrase] of phrases) {
    if (hasPhrase(rest, phrase)) {
      matches.push(level);
      rest = rest.replace(new RegExp(`(?:^| )${phrase.replace(/ /g, ' +')}(?= |$)`, 'g'), ' ');
    }
  }
  if (matches.length === 0) return null;
  // Négation simple : « pas facile » → dur, « pas dur » → correct.
  if (/\bpas (?:si |tres |trop )?facile\b/.test(n)) return 8;
  if (/\bpas (?:si |tres |trop )?(?:dur|difficile)\b/.test(n)) return 6;
  return Math.max(...matches);
}

/** Une clause exprime-t-elle une sensation (effort, douleur, forme) ? */
export function isSensationClause(clause: string): boolean {
  if (SET_PATTERN.test(clause)) return false;
  const n = words(clause);
  return isPain(n) || estimateRpe(clause) !== null || (musclesIn(clause).length > 0 && /\b(?:senti|sens|ressenti|travaille|bosse)\b/.test(n));
}

/**
 * Bilan explicite (V9.1) : une phrase qui commence par « ressenti », « bilan »,
 * « sensations »… est toujours un bilan, même sans mot-clé d'effort, d'exercice ni chiffre.
 * L'étiquette (« Ressenti sur la séance : ») est retirée ; « je me suis senti… » est gardé.
 */
const REVIEW_LABEL =
  /^\s*(?:mon |ma |mes )?(?:ressentis?|bilan|sensations?|feedback|retour)\b(?:\s+(?:sur|de|du|pour|apr[eè]s)\s+(?:la |ma |cette |l['’]\s*)?(?:s[ée]ance|entra[iî]nement|course|journ[ée]e|sortie))?\s*[:,.\-–—]?\s*/i;
const REVIEW_FEELING = /^\s*(?:je me suis (?:senti|sentie|sentis)|je me sens|je me sentais|j['’]ai senti|j['’]ai ressenti)\b/i;

export function isExplicitReview(text: string): boolean {
  return REVIEW_LABEL.test(text) || REVIEW_FEELING.test(text);
}

/** Texte du bilan explicite, sans l'étiquette d'en-tête. */
export function reviewBody(text: string): string {
  return text.replace(REVIEW_LABEL, '').trim();
}

/** Retire d'une phrase les clauses de sensation (pour l'analyse des séries). */
export function stripSensationClauses(text: string): string {
  const clauses = splitSensationClauses(isExplicitReview(text) ? reviewBody(text) : text);
  // Bilan explicite : seules les clauses décrivant des séries restent à analyser.
  return clauses.filter((c) => (isExplicitReview(text) ? SET_PATTERN.test(c) : !isSensationClause(c))).join(', ');
}

const capitalize = (s: string) => (s ? s[0]!.toLocaleUpperCase('fr-FR') + s.slice(1) : s);
const sentence = (s: string) => {
  const t = capitalize(s.trim().replace(/\s+/g, ' '));
  return /[.!?…]$/.test(t) ? t : `${t}.`;
};
const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/**
 * Bilan local d'une phrase : note (clauses de sensation reformulées en phrases), RPE
 * estimé, muscles douloureux, notes techniques par exercice. `null` sans sensation.
 */
export function parseSensations(text: string, exercises: readonly ExerciseInfo[]): SessionReview | null {
  const explicit = isExplicitReview(text);
  const clauses = explicit
    ? splitSensationClauses(reviewBody(text)).filter((c) => !SET_PATTERN.test(c))
    : splitSensationClauses(text).filter(isSensationClause);
  if (clauses.length === 0) return null;

  const extraMuscles: MuscleGroup[] = [];
  const exerciseNotes: SessionReview['exerciseNotes'] = [];
  for (const clause of clauses) {
    const n = words(clause);
    // Muscles : seulement s'ils sont cités avec une douleur / crampe (ou la poigne qui lâche).
    if (isPain(n) || /\bpoigne\b/.test(n)) {
      for (const m of musclesIn(clause)) if (!extraMuscles.includes(m)) extraMuscles.push(m);
    }
    // Note technique : la sensation vise un exercice nommé (« … au curl marteau »).
    // « avant-bras » est un muscle, pas le mot « bras » d'un nom d'exercice (« Vélo à bras »…).
    const exercise = matchExercise(clause.replace(/avant[\s-]?bras/gi, ' '), exercises);
    if (exercise && /\b(?:au|a la|aux|sur|pendant|en)\b/.test(n) && !exerciseNotes.some((e) => e.exerciseId === exercise.id)) {
      exerciseNotes.push({ exerciseId: exercise.id, note: clip(capitalize(clause.trim()), MAX_EXERCISE_NOTE_LENGTH) });
    }
  }
  return {
    note: clip(clauses.map(sentence).join(' '), MAX_NOTE_LENGTH),
    suggestedRpe: estimateRpe(clauses.join(', ')),
    extraMuscles,
    exerciseNotes,
  };
}
