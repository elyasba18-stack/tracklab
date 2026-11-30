/**
 * Sensations de séance (V9) — analyse 100 % locale et hors ligne, repli de Gemini.
 *
 * Reconnaît dans une phrase libre : une note de bilan, une difficulté ressentie (RPE
 * estimé), les muscles douloureux / en crampe, et une note technique quand la sensation
 * vise un exercice précis. Fonctions pures : aucune lecture de la base, aucune écriture,
 * aucun réseau. Ce ne sont que des PROPOSITIONS, validées dans l'UI.
 */
import { type Exercise, type MuscleGroup, parentOf } from '../types/workout';
import type { SessionReview } from './actions';
import { matchExercise, normalize } from './nlParser';

type ExerciseInfo = Pick<Exercise, 'id' | 'name' | 'trackingMode' | 'tracksDistance'>;

export const MAX_NOTE_LENGTH = 280;
export const MAX_EXERCISE_NOTE_LENGTH = 80;

/**
 * Mots (normalisés, sans accents) désignant des faisceaux (V12). Une expression précise
 * (« haut des pecs », « arrière d'épaule ») l'emporte sur le mot général de son groupe
 * (« pecs », « épaules »), qui vise tous les faisceaux du groupe.
 */
export const MUSCLE_WORDS: ReadonlyArray<readonly [readonly MuscleGroup[], readonly string[], boolean]> = [
  // Précis (true) : un faisceau.
  [['chest_upper'], ['haut des pecs', 'pecs hauts', 'haut des pectoraux', 'pectoraux hauts', 'claviculaire', 'claviculaires'], true],
  [['chest_lower'], ['bas des pecs', 'pecs bas', 'bas des pectoraux', 'pectoraux bas'], true],
  [['chest_mid'], ['milieu des pecs', 'sternal', 'sternaux'], true],
  [['deltoid_anterior'], ['avant d epaule', 'avant des epaules', 'avant de l epaule', 'deltoide anterieur', 'deltoides anterieurs', 'delto avant', 'deltos avant'], true],
  [['deltoid_lateral'], ['deltoide lateral', 'deltoides lateraux', 'delto lateral', 'deltos lateraux', 'cote de l epaule', 'cotes des epaules'], true],
  [['deltoid_posterior'], ['arriere d epaule', 'arriere des epaules', 'arriere d epaules', 'arriere de l epaule', 'deltoide posterieur', 'deltoides posterieurs', 'delto arriere', 'deltos arriere'], true],
  [['traps_upper'], ['trapeze', 'trapezes', 'trapezes superieurs', 'haut des trapezes'], true],
  [['traps_mid_rhomboids'], ['rhomboide', 'rhomboides', 'milieu du dos', 'entre les omoplates'], true],
  [['lower_back'], ['lombaires', 'lombaire', 'bas du dos'], true],
  [['triceps_long'], ['chef long', 'long chef'], true],
  [['abs_obliques'], ['obliques', 'oblique', 'flancs', 'transverse'], true],
  [['adductors'], ['adducteurs', 'adducteur', 'interieur des cuisses', 'interieur de la cuisse'], true],
  // Généraux (false) : tous les faisceaux du groupe cités.
  [['forearms'], ['avant bras', 'avantbras', 'poignet', 'poignets', 'poigne', 'grip', 'prehension'], false],
  [['biceps'], ['biceps', 'bicep'], false],
  [['triceps_lateral', 'triceps_long'], ['triceps', 'tricep'], false],
  [['chest_upper', 'chest_mid', 'chest_lower'], ['pecs', 'pectoraux', 'pectoral', 'poitrine'], false],
  [['deltoid_anterior', 'deltoid_lateral', 'deltoid_posterior'], ['epaule', 'epaules', 'deltoide', 'deltoides', 'delto', 'deltos'], false],
  [['lats'], ['dorsaux', 'dorsal', 'grand dorsal'], false],
  [['traps_upper', 'traps_mid_rhomboids'], ['haut du dos'], false],
  [['traps_mid_rhomboids', 'lats'], ['dos'], false],
  [['abs_rectus', 'abs_obliques'], ['abdos', 'abdominaux', 'ventre', 'sangle'], false],
  [['quads'], ['quadriceps', 'quadri', 'quadris', 'cuisse', 'cuisses'], false],
  [['hamstrings'], ['ischio', 'ischios', 'ischio jambiers', 'ischiojambiers'], false],
  [['glutes'], ['fessiers', 'fessier', 'fesses', 'fesse'], false],
  [['calves'], ['mollet', 'mollets'], false],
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
  const precise = new Set<string>();
  for (const [muscles, list, isPrecise] of MUSCLE_WORDS) {
    if (!list.some((w) => hasPhrase(n, w))) continue;
    // Le mot général d'un groupe déjà précisé (« pecs » dans « bas des pecs ») n'ajoute rien.
    if (!isPrecise && muscles.some((m) => precise.has(parentOf(m)))) continue;
    // « haut du dos » / « bas du dos » ne comptent pas aussi « dos » seul.
    if (!isPrecise && list.includes('dos') && /(?:haut|bas|milieu) du dos/.test(n)) continue;
    for (const m of muscles) {
      if (isPrecise) precise.add(parentOf(m));
      if (!found.includes(m)) found.push(m);
    }
  }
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
