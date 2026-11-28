/**
 * Demande de séance sur mesure (V9.1, `create_workout`) — reconnaissance locale et hors
 * ligne, repli de Gemini (« crée-moi une séance … en ménageant … »). Fonction pure.
 */
import type { MuscleGroup, TemplateEnvironment } from '../types/workout';
import type { WorkoutRequest } from './actions';
import { MUSCLE_WORDS, musclesIn, words } from './sensations';

const CREATE =
  /\b(?:cree|creer|crees|creez|propose|proposer|proposes|genere|generer|prepare|preparer|prepares|fais moi|fait moi|fais nous|programme moi|construis|compose|donne moi|organise|planifie)\b/;
const SESSION = /\b(?:seance|seances|entrainement|workout|programme|circuit|routine)\b/;
const AVOID =
  /\b(?:en menageant|menageant|menager|en epargnant|epargnant|epargner|sans|en evitant|evitant|eviter|pas de|pas les|en soulageant|soulager|soulageant|repos pour|en preservant|preserver|preservant)\b/;

const GROUP_WORDS: ReadonlyArray<readonly [RegExp, readonly MuscleGroup[]]> = [
  [/\b(?:full body|corps entier|tout le corps|corps complet)\b/, ['chest', 'lats', 'back_upper', 'quads', 'hamstrings', 'shoulders', 'abs']],
  [/\bhaut du corps\b/, ['chest', 'lats', 'back_upper', 'shoulders', 'biceps', 'triceps']],
  [/\bbas du corps\b/, ['quads', 'hamstrings', 'glutes', 'calves']],
  [/\bjambes?\b/, ['quads', 'hamstrings', 'glutes']],
  [/\bbras\b/, ['biceps', 'triceps']],
  [/\b(?:core|gainage|tronc)\b/, ['abs']],
];

function musclesOfPart(part: string): MuscleGroup[] {
  const found = musclesIn(part);
  // « dos » seul = haut du dos + dorsaux.
  if (/(?:^| )dos(?: |$)/.test(part) && !/haut du dos/.test(part) && !found.includes('lats')) found.push('lats');
  const withoutForearms = part.replace(/avant bras/g, 'avantbras');
  for (const [pattern, muscles] of GROUP_WORDS) {
    if (pattern.test(withoutForearms)) for (const m of muscles) if (!found.includes(m)) found.push(m);
  }
  // Ordre de la demande (« dos, épaules et biceps » → Dos, Épaules, Biceps).
  const position = (m: MuscleGroup) => {
    const words = MUSCLE_WORDS.find(([muscle]) => muscle === m)?.[1] ?? [];
    const hits = [...words, ...(m === 'lats' || m === 'back_upper' ? ['dos'] : [])].map((w) => part.search(new RegExp(`(?:^| )${w}(?: |$)`))).filter((i) => i >= 0);
    return hits.length ? Math.min(...hits) : Number.MAX_SAFE_INTEGER;
  };
  return found.sort((a, b) => position(a) - position(b));
}

/** Exercices à privilégier pour une précision anatomique (arrière d'épaule → oiseau, tirages). */
const HINTS: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
  [/(?:arriere d epaule|arriere des epaules|arriere d epaules|deltoides? posterieurs?|delto arriere)/, ['seed-reverse-fly-machine', 'seed-cable-row', 'seed-barbell-row']],
];

export function detectWorkoutRequest(text: string): WorkoutRequest | null {
  const n = words(text);
  if (!CREATE.test(n) || !SESSION.test(n)) return null;
  const avoidAt = AVOID.exec(n);
  const targetPart = avoidAt ? n.slice(0, avoidAt.index) : n;
  const avoidPart = avoidAt ? n.slice(avoidAt.index) : '';
  const avoidMuscles = musclesOfPart(avoidPart);
  const targetMuscles = musclesOfPart(targetPart).filter((m) => !avoidMuscles.includes(m));
  let environment: TemplateEnvironment | null = null;
  if (/\b(?:maison|domicile|chez moi|sans materiel)\b/.test(n)) environment = 'home';
  else if (/\b(?:salle|machines?|gym)\b/.test(n)) environment = 'gym';
  else if (/\b(?:dehors|exterieur|parc|plein air)\b/.test(n)) environment = 'outdoor';
  const count = /\b(\d{1,2}) exercices?\b/.exec(n);
  return {
    targetMuscles,
    avoidMuscles,
    exerciseIds: HINTS.filter(([pattern]) => pattern.test(targetPart)).flatMap(([, ids]) => ids),
    environment,
    exerciseCount: count ? Math.min(8, Math.max(2, Number(count[1]))) : null,
  };
}

const ADD = /\b(?:ajoute|ajouter|ajoutes|rajoute|rajouter|aussi|en plus|avec du|avec des|avec de la|inclus|inclure)\b/;
const REMOVE = /\b(?:enleve|enlever|retire|retirer|supprime|supprimer|pas de|plus de)\b/;
const TIRED = /\b(?:fatigue|fatigues|fatiguee|fatiguees|douleur|douloureux|mal|courbature|courbatures|bless[eé]s?)\b/;
const REFINE = /\b(?:remplace|remplacer|change|changer|plutot|adapte|adapter|ajuste|ajuster|modifie|refais|sans|avec|ajoute|ajouter|rajoute|enleve|retire|supprime|moins|plus|maison|salle|machines?|halteres|exterieur|dehors|menage|menageant|epargne|evite|exercices?|fatigue|fatigues|mal|douleur)\b/;

/**
 * Affinage d'une séance au tour suivant (V10), sans Gemini : « plutôt à la maison »,
 * « mes biceps sont fatigués », « ajoute les abdos », « 4 exercices »… La demande précédente
 * est complétée ; `null` si la phrase ne la modifie pas.
 */
export function refineWorkoutRequest(previous: WorkoutRequest, text: string): WorkoutRequest | null {
  const n = words(text);
  if (!REFINE.test(n)) return null;
  const avoid = new Set(previous.avoidMuscles);
  const targets = new Set(previous.targetMuscles);

  const avoidAt = AVOID.exec(n);
  if (avoidAt) musclesOfPart(n.slice(avoidAt.index)).forEach((m) => avoid.add(m));
  const removeAt = REMOVE.exec(n);
  if (removeAt) musclesOfPart(n.slice(removeAt.index)).forEach((m) => avoid.add(m));
  if (TIRED.test(n)) musclesOfPart(n).forEach((m) => avoid.add(m));
  const addAt = ADD.exec(n);
  if (addAt) musclesOfPart(n.slice(addAt.index)).forEach((m) => !avoid.has(m) && targets.add(m));
  avoid.forEach((m) => targets.delete(m));

  let environment = previous.environment;
  if (/\b(?:maison|domicile|chez moi|sans materiel|sans machines?|halteres)\b/.test(n)) environment = 'home';
  else if (/\b(?:salle|avec machines?|aux machines|gym)\b/.test(n)) environment = 'gym';
  else if (/\b(?:dehors|exterieur|parc|plein air)\b/.test(n)) environment = 'outdoor';

  let count = previous.exerciseCount;
  const explicit = /\b(\d{1,2}) exercices?\b/.exec(n);
  if (explicit) count = Number(explicit[1]);
  else if (/\bmoins d exercices?\b|\bplus courte?\b/.test(n)) count = Math.max(2, (count ?? 5) - 1);
  else if (/\bplus d exercices?\b|\bplus longue?\b/.test(n)) count = Math.min(8, (count ?? 5) + 1);

  const next: WorkoutRequest = {
    targetMuscles: [...targets],
    avoidMuscles: [...avoid],
    // Contraintes nouvelles : on laisse le planificateur rechoisir les exercices.
    exerciseIds: [],
    environment,
    exerciseCount: count === null ? null : Math.min(8, Math.max(2, count)),
  };
  const unchanged =
    next.environment === previous.environment &&
    next.exerciseCount === previous.exerciseCount &&
    next.targetMuscles.join() === previous.targetMuscles.join() &&
    next.avoidMuscles.join() === previous.avoidMuscles.join();
  return unchanged ? null : next;
}
