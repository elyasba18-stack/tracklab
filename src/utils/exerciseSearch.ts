/**
 * Recherche et filtres du sélecteur d'exercices (V11.5) — fonctions pures, testées.
 *
 * - Insensible aux accents, à la casse et à l'ordre des mots : chaque mot saisi doit être le
 *   début d'un mot connu de l'exercice (« elevation » trouve « Élévations latérales »,
 *   « developpe poulie » trouve « Développé assis à la poulie »).
 * - Un exercice est connu par son nom, ses muscles principaux et secondaires (noms et
 *   synonymes : pecs, dos, abdos…), sa catégorie et son matériel (poulie, haltères, barre,
 *   machine, poids du corps…).
 * - Filtres rapides par groupe musculaire (muscle principal), combinables avec la recherche.
 */
import { CATEGORY_LABELS, MUSCLE_LABELS, musclesOfParent, type Exercise, type MuscleGroup, type MuscleParent } from '../types/workout';
import { rolesOf } from './muscleRoles';

/** Minuscules, sans accents ni ponctuation : « Élévations (poulie) » → « elevations poulie ». */
export const normalizeSearch = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Mots vides ignorés dans la saisie (« développé à la poulie » = « développé poulie »). */
const STOP_WORDS = new Set(['a', 'au', 'aux', 'de', 'des', 'du', 'd', 'en', 'et', 'la', 'le', 'les', 'l', 'sur', 'avec']);

/** Synonymes courants de chaque faisceau (V12) : mots du groupe, puis termes précis. */
export const MUSCLE_SYNONYMS: Readonly<Record<MuscleGroup, readonly string[]>> = {
  deltoid_anterior: ['epaules', 'deltoides', 'delts', 'avant d epaule', 'deltoide anterieur'],
  deltoid_lateral: ['epaules', 'deltoides', 'delts', 'deltoide lateral'],
  deltoid_posterior: ['epaules', 'deltoides', 'delts', 'arriere d epaule', 'deltoide posterieur'],
  chest_upper: ['pecs', 'pectoraux', 'pec', 'poitrine', 'torse', 'haut des pecs', 'claviculaire'],
  chest_mid: ['pecs', 'pectoraux', 'pec', 'poitrine', 'torse', 'sternal'],
  chest_lower: ['pecs', 'pectoraux', 'pec', 'poitrine', 'torse', 'bas des pecs'],
  traps_upper: ['dos', 'trapezes', 'traps', 'haut du dos'],
  traps_mid_rhomboids: ['dos', 'haut du dos', 'milieu du dos', 'trapezes moyens', 'rhomboides'],
  lats: ['dos', 'dorsaux', 'grand dorsal', 'lats'],
  lower_back: ['dos', 'lombaires', 'bas du dos'],
  biceps: ['biceps', 'bras', 'brachial'],
  triceps_lateral: ['triceps', 'bras'],
  triceps_long: ['triceps', 'bras', 'chef long'],
  forearms: ['avant bras', 'avantbras', 'poignets', 'grip', 'prehension', 'bras'],
  quads: ['quadriceps', 'quadris', 'quads', 'cuisses', 'jambes'],
  hamstrings: ['ischios', 'ischio jambiers', 'ischiojambiers', 'jambes'],
  glutes: ['fessiers', 'fesses', 'glutes', 'jambes'],
  adductors: ['adducteurs', 'interieur cuisse', 'jambes'],
  calves: ['mollets', 'jambes'],
  abs_rectus: ['abdos', 'abdominaux', 'abdo', 'gainage', 'sangle', 'core', 'grand droit'],
  abs_obliques: ['abdos', 'abdominaux', 'abdo', 'gainage', 'sangle', 'core', 'obliques', 'transverse'],
};

/** Matériel déduit du nom et de la catégorie. */
function equipmentTerms(e: Pick<Exercise, 'name' | 'category'>): string[] {
  const n = normalizeSearch(e.name);
  const terms: string[] = [CATEGORY_LABELS[e.category]];
  if (e.category === 'machine') terms.push('machine', 'appareil');
  if (e.category === 'bodyweight') terms.push('poids du corps', 'pdc', 'sans materiel', 'street workout', 'calisthenics');
  if (e.category === 'cardio') terms.push('cardio', 'endurance');
  if (e.category === 'plyometrics') terms.push('pliometrie', 'explosivite', 'sauts');
  if (/poulie|cable/.test(n)) terms.push('poulie', 'cable', 'cables', 'vis a vis');
  if (/haltere/.test(n)) terms.push('halteres', 'haltere', 'dumbbell');
  if (/\bbarre\b|barre ez|\bez\b/.test(n)) terms.push('barre');
  if (/smith/.test(n)) terms.push('smith', 'machine guidee', 'barre guidee');
  if (/kettlebell/.test(n)) terms.push('kettlebell');
  if (/anneaux/.test(n)) terms.push('anneaux', 'rings');
  if (/disque/.test(n)) terms.push('disque');
  if (/landmine/.test(n)) terms.push('landmine', 'barre');
  return terms;
}

/** Mots qui décrivent un exercice : nom, muscles (principaux et secondaires), matériel. */
export function searchTokens(e: Pick<Exercise, 'name' | 'category' | 'muscles'> & { muscleRoles?: Exercise['muscleRoles']; aliases?: readonly string[] | undefined }): { name: string[]; ownName: string[]; phrases: string[]; primary: Set<string>; all: Set<string> } {
  const roles = rolesOf(e);
  const muscles = (Object.keys(roles) as MuscleGroup[]).filter((m) => roles[m] === 'primary' || roles[m] === 'secondary');
  const words = (terms: readonly string[]) => terms.flatMap((t) => normalizeSearch(t).split(' ')).filter(Boolean);
  // V12.2 : les noms anglais (« Pec fly », « Lat pulldown ») comptent comme le nom.
  const name = [...normalizeSearch(e.name).split(' '), ...words(e.aliases ?? [])].filter(Boolean);
  const ownName = normalizeSearch(e.name).split(' ').filter(Boolean);
  const primary = new Set(words((Object.keys(roles) as MuscleGroup[]).filter((m) => roles[m] === 'primary').flatMap((m) => [MUSCLE_LABELS[m], ...MUSCLE_SYNONYMS[m]])));
  const extra = [...muscles.flatMap((m) => [MUSCLE_LABELS[m], ...MUSCLE_SYNONYMS[m]]), ...equipmentTerms(e)];
  const phrases = (e.aliases ?? []).map(normalizeSearch);
  return { name, ownName, phrases, primary, all: new Set([...name, ...words(extra)]) };
}

/** Mots utiles de la saisie (accents et mots vides retirés). */
export const queryTokens = (query: string): string[] => normalizeSearch(query).split(' ').filter((w) => w && !STOP_WORDS.has(w));

/** Pertinence d'un exercice pour une saisie : `null` si un mot ne correspond pas ; plus haut = mieux. */
export function matchScore(e: Parameters<typeof searchTokens>[0], tokens: readonly string[]): number | null {
  if (tokens.length === 0) return 0;
  const { name, ownName, phrases, primary, all } = searchTokens(e);
  let score = 0;
  for (const t of tokens) {
    const inName = name.some((w) => w.startsWith(t));
    if (!inName && ![...all].some((w) => w.startsWith(t))) return null;
    // Nom > muscle principal (« pecs » : développé avant burpees) > muscle secondaire ou matériel.
    score += inName ? (name.includes(t) ? 3 : 2) : [...primary].some((w) => w.startsWith(t)) ? 1.5 : 1;
  }
  // Le nom commence par le premier mot saisi : en tête de liste.
  if (ownName[0]?.startsWith(tokens[0]!)) score += 2;
  // V12.2 : la saisie est un nom anglais de l'exercice (« cable row ») : en tête.
  const phrase = tokens.join(' ');
  if (tokens.length > 1 && phrases.some((p) => p === phrase || p.startsWith(`${phrase} `))) score += 3;
  return score;
}

// ───────────────────────────── Groupes musculaires ─────────────────────────────

export type MuscleFilter = 'chest' | 'back' | 'shoulders' | 'arms' | 'legs' | 'abs' | 'cardio';

export const MUSCLE_FILTERS: readonly { id: MuscleFilter; label: string }[] = [
  { id: 'chest', label: 'Pecs' },
  { id: 'back', label: 'Dos' },
  { id: 'shoulders', label: 'Épaules' },
  { id: 'arms', label: 'Bras' },
  { id: 'legs', label: 'Jambes' },
  { id: 'abs', label: 'Abdos' },
  { id: 'cardio', label: 'Cardio' },
];

/** Puce → groupe parent (V12 : tous ses faisceaux). */
const FILTER_PARENT: Readonly<Record<Exclude<MuscleFilter, 'cardio'>, MuscleParent>> = {
  chest: 'chest',
  back: 'back',
  shoulders: 'shoulders',
  arms: 'arms',
  legs: 'legs',
  abs: 'abs',
};

/** L'exercice appartient-il au groupe ? Groupe musculaire : muscle principal ; Cardio : catégorie cardio ou pliométrie. */
export function inMuscleFilter(e: Pick<Exercise, 'category' | 'muscles'> & { muscleRoles?: Exercise['muscleRoles'] }, filter: MuscleFilter | null): boolean {
  if (filter === null) return true;
  const isCardio = e.category === 'cardio' || e.category === 'plyometrics';
  if (filter === 'cardio') return isCardio;
  if (isCardio) return false;
  const roles = rolesOf(e);
  return musclesOfParent(FILTER_PARENT[filter]).some((m) => roles[m] === 'primary');
}

/** Recherche + groupe : exercices retenus, les plus pertinents d'abord (ordre d'origine sans saisie). */
export function searchExercises<T extends Parameters<typeof searchTokens>[0] & { name: string }>(exercises: readonly T[], query: string, filter: MuscleFilter | null = null): T[] {
  const tokens = queryTokens(query);
  const scored: { e: T; score: number; i: number }[] = [];
  exercises.forEach((e, i) => {
    if (!inMuscleFilter(e, filter)) return;
    const score = matchScore(e, tokens);
    if (score !== null) scored.push({ e, score, i });
  });
  if (tokens.length > 0) scored.sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name, 'fr'));
  return scored.map((s) => s.e);
}
