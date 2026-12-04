/**
 * Copilote d'analyse « Jarvis bridé » (V5) — moteur de recommandations 100 % local.
 *
 * Garde-fous (vérifiés par src/__tests__/workout.test.ts) :
 *  - aucune lecture directe de la base : toutes les données viennent de
 *    `readonly-adapter.ts` (instantanés gelés, `Readonly<...>`) ;
 *  - aucune écriture : ce module renvoie des suggestions et des plans de
 *    modification ; seule l'UI les applique, après un clic explicite ;
 *  - aucun appel réseau, aucun SDK externe : moteur déterministe à base de règles
 *    d'entraînement. Un endpoint externe est prévu mais désactivé (`COPILOT_ENGINE`).
 */
import type { CopilotReadonlyAdapter, FrozenList, ReadonlyExerciseSession } from './readonly-adapter';
import {
  muscleDisplayLabel,
  type Exercise,
  type MuscleGroup,
  type SetPatch,
  type TemplateItem,
  type WorkoutSet,
  type WorkoutTemplate,
} from '../types/workout';
import type { MuscleFatigue } from '../utils/muscleFatigue';
import { formatKg, setVolume } from '../utils/metrics';
import { recordValue } from '../utils/progression';

/** Configuration du moteur : local et hors ligne. L'endpoint externe reste désactivé par défaut. */
export const COPILOT_ENGINE = Object.freeze({
  mode: 'local' as const,
  remoteEnabled: false as const,
  remoteEndpoint: null as string | null,
  /**
   * Saisie en langage naturel (V7) : Gemini (gemini-parser.ts) seulement si l'utilisateur
   * a enregistré sa propre clé ; sinon, ou hors ligne, parseur local. Les recommandations
   * de ce module restent 100 % locales (`remoteEnabled: false`).
   */
  languageProvider: 'gemini' as const,
});

// ───────────────────────────── Règles d'entraînement ─────────────────────────────

/** RPE maximal pour considérer une séance « maîtrisée ». */
export const RPE_CEILING = 8;
/** Séances analysées pour la surcharge progressive. */
export const OVERLOAD_SESSIONS = 3;
/** Séances consécutives sans progrès avant de signaler une stagnation. */
export const STAGNATION_SESSIONS = 3;
/** Fatigue au-delà de laquelle un muscle est considéré surchargé (%). */
export const FATIGUE_ALERT_PERCENT = 80;
/** Fourchette de répétitions par défaut quand aucun modèle ne la fixe. */
export const DEFAULT_REP_RANGE: Readonly<RepRange> = Object.freeze({ min: 8, max: 12 });
/** Au-delà de ce nombre de répétitions au poids du corps, on ajoute du lest plutôt que des reps. */
export const BODYWEIGHT_REPS_FOR_LOAD = 15;

export const INCREMENTS = Object.freeze({
  /** Polyarticulaire (développé, squat, tirage…). */
  compound: 2.5,
  /** Isolation (curl, élévations, extensions…). */
  isolation: 1.25,
  /** Lest ajouté au poids du corps. */
  addedWeight: 2.5,
});

/** Exercices de la bibliothèque à classer en isolation malgré plusieurs muscles listés. */
const ISOLATION_IDS: ReadonlySet<string> = new Set(
  [
    'leg-extension', 'seated-leg-curl', 'lying-leg-curl', 'hip-abduction', 'hip-adduction', 'calf-raise-machine',
    'pec-deck', 'cable-crossover', 'lateral-raise-machine', 'reverse-fly-machine', 'triceps-pushdown', 'cable-curl',
    'ab-crunch-machine', 'db-curl', 'hammer-curl', 'wrist-curl', 'db-triceps-extension', 'db-lateral-raise', 'shrug',
  ].map((slug) => `seed-${slug}`),
);
/** Muscles principaux typiques des exercices d'isolation (exercices personnels). */
const ISOLATION_PRIMARY: ReadonlySet<MuscleGroup> = new Set<MuscleGroup>([
  'biceps', 'triceps_lateral', 'triceps_long', 'forearms', 'calves', 'abs_rectus', 'abs_obliques',
  'deltoid_lateral', 'deltoid_posterior', 'adductors',
]);

export interface RepRange {
  min: number;
  max: number;
}

type ExerciseInfo = Pick<Exercise, 'id' | 'name' | 'muscles' | 'trackingMode'>;
type SessionInput = Pick<ReadonlyExerciseSession, 'sets'> & {
  readonly workout: Readonly<{ id: string; startedAt: number; templateId: string | null }>;
};

export type SuggestionKind = 'progressive-overload' | 'stagnation' | 'fatigue-warning';

/** Valeurs cibles qu'une suggestion propose de pré-remplir (jamais appliquées sans clic). */
export interface SuggestionTarget {
  weightKg?: number;
  addedWeightKg?: number;
  reps?: number;
}

/** Une suggestion n'est jamais appliquée automatiquement. */
export interface CopilotSuggestion {
  readonly id: string;
  readonly kind: SuggestionKind;
  readonly exerciseId: string | null;
  readonly title: string;
  readonly message: string;
  readonly target: Readonly<SuggestionTarget> | null;
  /** Fatigue : muscles au-dessus du seuil, avec leur %. */
  readonly muscles: ReadonlyArray<Readonly<{ muscle: MuscleGroup; percent: number }>>;
  /** Fatigue : modèle moins sollicitant proposé à la place. */
  readonly alternativeTemplateId: string | null;
  readonly requiresHumanApproval: true;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const roundTo = (n: number, step: number): number => Math.round(n / step) * step;

function suggestion(fields: Omit<CopilotSuggestion, 'requiresHumanApproval' | 'muscles' | 'alternativeTemplateId'> &
  Partial<Pick<CopilotSuggestion, 'muscles' | 'alternativeTemplateId'>>): CopilotSuggestion {
  return Object.freeze({
    muscles: Object.freeze([]),
    alternativeTemplateId: null,
    ...fields,
    target: fields.target ? Object.freeze({ ...fields.target }) : null,
    requiresHumanApproval: true as const,
  });
}

/** Polyarticulaire ou isolation (détermine l'incrément de charge). */
export function isCompound(exercise: Pick<Exercise, 'id' | 'muscles'>): boolean {
  if (ISOLATION_IDS.has(exercise.id)) return false;
  const primary = exercise.muscles[0];
  return exercise.muscles.length >= 2 && primary !== undefined && !ISOLATION_PRIMARY.has(primary);
}

/** Séries de travail validées (l'échauffement n'entre dans aucune analyse, V11.5.1). */
const completedSets = (session: SessionInput): ReadonlyArray<Readonly<WorkoutSet>> =>
  session.sets.filter((s) => s.completed && !s.isWarmup);

/**
 * Fourchette de répétitions cible : celle du modèle de la séance la plus récente,
 * sinon celle d'un modèle qui contient l'exercice, sinon 8–12.
 */
export function targetRepRange(
  exerciseId: string,
  sessions: readonly SessionInput[],
  templates: ReadonlyArray<Pick<WorkoutTemplate, 'id'> & { readonly items: ReadonlyArray<Readonly<TemplateItem>> }>,
): RepRange {
  const rangeOf = (item: Readonly<TemplateItem> | undefined): RepRange | null =>
    item && item.repsMin !== null && item.repsMax !== null ? { min: item.repsMin, max: item.repsMax } : null;
  for (const session of sessions) {
    if (!session.workout.templateId) continue;
    const template = templates.find((t) => t.id === session.workout.templateId);
    const range = rangeOf(template?.items.find((i) => i.exerciseId === exerciseId));
    if (range) return range;
  }
  for (const template of templates) {
    const range = rangeOf(template.items.find((i) => i.exerciseId === exerciseId));
    if (range) return range;
  }
  return { ...DEFAULT_REP_RANGE };
}

// ───────────────────────────── Surcharge progressive ─────────────────────────────

/**
 * Si, sur les 3 dernières séances, toutes les séries ont atteint le haut de la
 * fourchette avec un RPE ≤ 8 (un RPE non renseigné ne bloque pas), propose :
 *  - charge : +2,5 kg (polyarticulaire) ou +1,25 kg (isolation), reps au bas de la fourchette ;
 *  - poids du corps : +1 rep, ou +2,5 kg de lest dès 15 reps ou si un lest est déjà utilisé.
 * `sessions` : séances terminées, de la plus récente à la plus ancienne.
 */
export function analyzeProgressiveOverload(
  exercise: ExerciseInfo,
  sessions: readonly SessionInput[],
  range: RepRange,
): CopilotSuggestion | null {
  if (exercise.trackingMode === 'timed') return null;
  const recent = sessions.slice(0, OVERLOAD_SESSIONS);
  if (recent.length < OVERLOAD_SESSIONS) return null;

  for (const session of recent) {
    const sets = completedSets(session);
    if (sets.length === 0) return null;
    if (!sets.every((s) => s.reps >= range.max && (s.rpe === null || s.rpe <= RPE_CEILING))) return null;
  }

  const rpeKnown = recent.some((session) => completedSets(session).some((s) => s.rpe !== null));
  const evidence = `${OVERLOAD_SESSIONS} dernières séances au haut de la fourchette (${range.min}–${range.max} réps)${
    rpeKnown ? ` avec un effort ≤ ${RPE_CEILING}/10` : ', effort non renseigné'
  }.`;
  const last = completedSets(recent[0]!);
  const id = `overload:${exercise.id}:${recent[0]!.workout.id}`;

  if (exercise.trackingMode === 'weighted') {
    const top = Math.max(...last.map((s) => s.weightKg));
    const compound = isCompound(exercise);
    const increment = compound ? INCREMENTS.compound : INCREMENTS.isolation;
    const weightKg = round2(top + increment);
    return suggestion({
      id,
      kind: 'progressive-overload',
      exerciseId: exercise.id,
      title: `Surcharge progressive · ${exercise.name}`,
      message: `${evidence} Proposé : ${formatKg(weightKg)} kg × ${range.min} (+${formatKg(increment)} kg, ${
        compound ? 'polyarticulaire' : 'isolation'
      }).`,
      target: { weightKg, reps: range.min },
    });
  }

  const lest = Math.max(0, ...last.map((s) => s.addedWeightKg));
  const topReps = Math.max(...last.map((s) => s.reps));
  if (lest > 0 || topReps >= BODYWEIGHT_REPS_FOR_LOAD) {
    const addedWeightKg = round2(lest + INCREMENTS.addedWeight);
    return suggestion({
      id,
      kind: 'progressive-overload',
      exerciseId: exercise.id,
      title: `Surcharge progressive · ${exercise.name}`,
      message: `${evidence} Proposé : poids du corps +${formatKg(addedWeightKg)} kg × ${range.min} (+${formatKg(INCREMENTS.addedWeight)} kg de lest).`,
      target: { addedWeightKg, reps: range.min },
    });
  }
  return suggestion({
    id,
    kind: 'progressive-overload',
    exerciseId: exercise.id,
    title: `Surcharge progressive · ${exercise.name}`,
    message: `${evidence} Proposé : ${topReps + 1} réps par série (+1 rép).`,
    target: { addedWeightKg: lest, reps: topReps + 1 },
  });
}

// ───────────────────────────── Stagnation ─────────────────────────────

/**
 * Signale un plateau : sur les 3 dernières séances, ni le 1RM estimé ni le volume
 * (au choix : l'un OU l'autre) n'ont dépassé le meilleur niveau des séances
 * précédentes. Propose un déload ciblé (-10 % de charge, ou lest réduit de moitié)
 * et des variantes travaillant le même muscle principal.
 */
export function analyzeStagnation(
  exercise: ExerciseInfo,
  sessions: readonly SessionInput[],
  bodyweightKg: number,
  library: readonly ExerciseInfo[] = [],
): CopilotSuggestion | null {
  if (exercise.trackingMode === 'timed') return null;
  if (sessions.length < STAGNATION_SESSIONS + 1) return null;

  const mode = exercise.trackingMode;
  const metricsOf = (session: SessionInput) => {
    const sets = completedSets(session);
    return {
      oneRepMax: Math.max(0, ...sets.map((s) => recordValue(s, 'oneRepMax', mode, bodyweightKg) ?? 0)),
      volume: round2(sets.reduce((sum, s) => sum + setVolume(s, mode, bodyweightKg), 0)),
    };
  };
  const recent = sessions.slice(0, STAGNATION_SESSIONS).map(metricsOf);
  const before = sessions.slice(STAGNATION_SESSIONS, STAGNATION_SESSIONS * 2).map(metricsOf);
  const refOneRepMax = Math.max(0, ...before.map((m) => m.oneRepMax));
  const refVolume = Math.max(0, ...before.map((m) => m.volume));
  const oneRepMaxStalled = refOneRepMax > 0 && Math.max(...recent.map((m) => m.oneRepMax)) <= refOneRepMax;
  const volumeStalled = refVolume > 0 && Math.max(...recent.map((m) => m.volume)) <= refVolume;
  if (!oneRepMaxStalled && !volumeStalled) return null;

  const what = oneRepMaxStalled && volumeStalled ? 'Max estimé et volume' : oneRepMaxStalled ? 'Max estimé' : 'Volume';
  const last = completedSets(sessions[0]!);
  const topReps = Math.max(0, ...last.map((s) => s.reps));
  let target: SuggestionTarget;
  let deload: string;
  if (mode === 'weighted') {
    const weightKg = Math.max(0, roundTo(Math.max(...last.map((s) => s.weightKg)) * 0.9, 2.5));
    target = { weightKg, reps: topReps };
    deload = `${formatKg(weightKg)} kg × ${topReps} (-10 %)`;
  } else {
    const addedWeightKg = Math.max(0, roundTo(Math.max(0, ...last.map((s) => s.addedWeightKg)) * 0.5, 2.5));
    const reps = Math.max(1, topReps - 2);
    target = { addedWeightKg, reps };
    deload = addedWeightKg > 0 ? `poids du corps +${formatKg(addedWeightKg)} kg × ${reps}` : `poids du corps × ${reps}`;
  }

  const primary = exercise.muscles[0];
  const variants = library
    .filter((e) => e.id !== exercise.id && primary !== undefined && e.muscles[0] === primary && e.trackingMode !== 'timed')
    .slice(0, 2)
    .map((e) => e.name);

  return suggestion({
    id: `stagnation:${exercise.id}:${sessions[0]!.workout.id}`,
    kind: 'stagnation',
    exerciseId: exercise.id,
    title: `Stagnation · ${exercise.name}`,
    message: `${what} sans progrès depuis ${STAGNATION_SESSIONS} séances. Déload ciblé : ${deload} cette séance${
      variants.length > 0 ? `, ou variante : ${variants.join(' / ')}` : ''
    }.`,
    target,
  });
}

// ───────────────────────────── Surcharge musculaire ─────────────────────────────

const primaryMuscles = (
  template: { readonly items: ReadonlyArray<Readonly<TemplateItem>> },
  exercisesById: ReadonlyMap<string, ExerciseInfo>,
): MuscleGroup[] => [
  ...new Set(
    template.items
      .map((item) => exercisesById.get(item.exerciseId)?.muscles[0])
      .filter((m): m is MuscleGroup => m !== undefined),
  ),
];

type TemplateInfo = Pick<WorkoutTemplate, 'id' | 'name'> & { readonly items: ReadonlyArray<Readonly<TemplateItem>> };

/**
 * Avant de démarrer un modèle : alerte si l'un de ses muscles principaux dépasse
 * 80 % de fatigue (72 h, V2), et propose le modèle le moins sollicitant pour ces muscles.
 */
export function analyzeTemplateFatigue(
  template: TemplateInfo,
  exercisesById: ReadonlyMap<string, ExerciseInfo>,
  fatigue: Readonly<Record<MuscleGroup, Readonly<Pick<MuscleFatigue, 'percent'>>>>,
  templates: readonly TemplateInfo[] = [],
): CopilotSuggestion | null {
  const overloaded = primaryMuscles(template, exercisesById)
    .map((muscle) => ({ muscle, percent: fatigue[muscle]?.percent ?? 0 }))
    .filter((m) => m.percent > FATIGUE_ALERT_PERCENT)
    .sort((a, b) => b.percent - a.percent);
  if (overloaded.length === 0) return null;

  const worstOf = (t: TemplateInfo) => Math.max(0, ...primaryMuscles(t, exercisesById).map((m) => fatigue[m]?.percent ?? 0));
  const alternative = templates
    .filter((t) => t.id !== template.id && t.items.length > 0 && worstOf(t) <= FATIGUE_ALERT_PERCENT)
    .sort((a, b) => worstOf(a) - worstOf(b))[0];

  const list = overloaded.map((m) => `${muscleDisplayLabel(m.muscle)} ${m.percent} %`).join(', ');
  return suggestion({
    id: `fatigue:${template.id}:${overloaded.map((m) => m.muscle).join('-')}`,
    kind: 'fatigue-warning',
    exerciseId: null,
    title: `Fatigue élevée · ${template.name}`,
    message: `${list} au-dessus de ${FATIGUE_ALERT_PERCENT} % de fatigue sur 72 h.${
      alternative ? ` Plus adapté aujourd'hui : « ${alternative.name} ».` : ' Envisagez une séance de récupération.'
    }`,
    target: null,
    muscles: Object.freeze(overloaded.map((m) => Object.freeze(m))),
    alternativeTemplateId: alternative?.id ?? null,
  });
}

/**
 * Une seule carte pour toutes les alertes de fatigue (au lieu d'une par modèle) :
 * muscles concernés (pire %), modèles à éviter et modèle conseillé.
 */
export function summarizeFatigueWarnings(
  warnings: ReadonlyMap<string, CopilotSuggestion>,
  templates: readonly Pick<WorkoutTemplate, 'id' | 'name'>[],
): CopilotSuggestion | null {
  if (warnings.size === 0) return null;
  const worst = new Map<MuscleGroup, number>();
  for (const warning of warnings.values()) {
    for (const m of warning.muscles) worst.set(m.muscle, Math.max(worst.get(m.muscle) ?? 0, m.percent));
  }
  const muscles = [...worst].map(([muscle, percent]) => ({ muscle, percent })).sort((a, b) => b.percent - a.percent);
  const nameOf = (id: string) => templates.find((t) => t.id === id)?.name ?? id;
  const avoid = [...warnings.keys()].map((id) => `« ${nameOf(id)} »`);
  const alternativeId = [...warnings.values()].find((w) => w.alternativeTemplateId)?.alternativeTemplateId ?? null;
  return suggestion({
    id: `fatigue:${muscles.map((m) => m.muscle).join('-')}`,
    kind: 'fatigue-warning',
    exerciseId: null,
    title: 'Fatigue élevée',
    message: `${muscles.map((m) => `${muscleDisplayLabel(m.muscle)} ${m.percent} %`).join(', ')} au-dessus de ${FATIGUE_ALERT_PERCENT} % sur 72 h. À éviter aujourd'hui : ${avoid.join(', ')}.${
      alternativeId ? ` Plus adapté : « ${nameOf(alternativeId)} ».` : ''
    }`,
    target: null,
    muscles: Object.freeze(muscles.map((m) => Object.freeze(m))),
    alternativeTemplateId: alternativeId,
  });
}

// ───────────────────────────── Application (plan seulement) ─────────────────────────────

/**
 * Plan de pré-remplissage d'une suggestion : séries NON validées de l'exercice
 * dans la séance en cours, avec les valeurs cibles. Fonction pure : c'est l'UI qui
 * l'exécute, uniquement après un clic sur « Appliquer cette séance ».
 */
export function planSuggestion(
  item: Pick<CopilotSuggestion, 'exerciseId' | 'target'>,
  sets: ReadonlyArray<Readonly<WorkoutSet>>,
): ReadonlyArray<Readonly<{ setId: string; patch: SetPatch }>> {
  if (!item.exerciseId || !item.target) return [];
  const { weightKg, addedWeightKg, reps } = item.target;
  const patch: SetPatch = {
    ...(weightKg !== undefined ? { weightKg } : {}),
    ...(addedWeightKg !== undefined ? { addedWeightKg } : {}),
    ...(reps !== undefined ? { reps } : {}),
  };
  return sets
    .filter((s) => s.exerciseId === item.exerciseId && !s.completed)
    .map((s) => Object.freeze({ setId: s.id, patch: Object.freeze({ ...patch }) }));
}

// ───────────────────────────── Lecture via l'adaptateur ─────────────────────────────

/** Suggestions pour les exercices d'une séance (surcharge progressive prioritaire sur la stagnation). */
export async function buildSessionSuggestions(
  adapter: CopilotReadonlyAdapter,
  exerciseIds: readonly string[],
): Promise<FrozenList<CopilotSuggestion>> {
  const [exercises, templates, bodyweightKg] = await Promise.all([
    adapter.listExercises(),
    adapter.listTemplates(),
    adapter.getEffectiveBodyweight(),
  ]);
  const result: CopilotSuggestion[] = [];
  for (const exerciseId of exerciseIds) {
    const exercise = exercises.find((e) => e.id === exerciseId);
    if (!exercise) continue;
    const sessions = await adapter.getExerciseHistory(exerciseId);
    const range = targetRepRange(exerciseId, sessions, templates);
    const found =
      analyzeProgressiveOverload(exercise, sessions, range) ?? analyzeStagnation(exercise, sessions, bodyweightKg, exercises);
    if (found) result.push(found);
  }
  return Object.freeze(result);
}

/** Alertes de fatigue par modèle (`templateId → alerte`), avant le démarrage d'une séance. */
export async function buildTemplateWarnings(
  adapter: CopilotReadonlyAdapter,
): Promise<ReadonlyMap<string, CopilotSuggestion>> {
  const [exercises, templates, fatigue] = await Promise.all([
    adapter.listExercises(),
    adapter.listTemplates(),
    adapter.getMuscleFatigue(),
  ]);
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const warnings = new Map<string, CopilotSuggestion>();
  for (const template of templates) {
    const warning = analyzeTemplateFatigue(template, byId, fatigue, templates);
    if (warning) warnings.set(template.id, warning);
  }
  return warnings;
}
