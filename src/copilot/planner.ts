/**
 * Générateur de séance sur mesure (V9.1) — STRICTEMENT EN LECTURE SEULE, sur l'appareil.
 *
 * Finalise une demande `create_workout` (comprise par Gemini ou localement) à partir de
 * l'adaptateur gelé : choix des exercices de la bibliothèque qui sollicitent les muscles
 * visés, sans charger les muscles à ménager (au plus stabilisateurs), en tenant compte de
 * la fatigue 72 h, et charges pré-remplies depuis les derniers poids du Carnet. Ces données
 * ne quittent jamais l'appareil. Rien n'est écrit : « Démarrer » ou « Enregistrer » se
 * valident dans l'UI.
 */
import { muscleDisplayLabel, type Exercise, type MuscleGroup, type TemplateEnvironment, MUSCLE_PARENTS, parentOf } from '../types/workout';
import { MUSCLE_ROLE_LABELS, MUSCLE_ROLE_WEIGHTS, rolesOf, type MuscleRoles, isCompound } from '../utils/muscleRoles';
import type { WorkoutRequest } from './actions';
import type { CopilotReadonlyAdapter } from './readonly-adapter';

export interface PlannedItem {
  exerciseId: string;
  name: string;
  sets: number;
  repsMin: number;
  repsMax: number;
  restSec: number;
  /** Dernière charge enregistrée (`weighted`), sinon `null` (à définir). */
  weightKg: number | null;
  /** Dernier lest enregistré (`bodyweight`), sinon `null`. */
  addedWeightKg: number | null;
  /** Date de la dernière séance sur cet exercice, `null` s'il n'a jamais été fait. */
  lastDone: number | null;
  /** Muscles visés sollicités et leur rôle. */
  reason: string;
}

export interface WorkoutPlan {
  name: string;
  environment: TemplateEnvironment;
  items: PlannedItem[];
  notes: string[];
}

const ENV_LABELS: Readonly<Record<TemplateEnvironment, string>> = { gym: 'en salle', home: 'à la maison', outdoor: 'en extérieur' };

/** Muscles visés par défaut (« crée-moi une séance » sans précision) : corps entier. */
export const FULL_BODY: readonly MuscleGroup[] = ['chest_mid', 'lats', 'traps_mid_rhomboids', 'quads', 'hamstrings', 'deltoid_anterior', 'abs_rectus'];
/** Fatigue au-delà de laquelle un muscle n'est plus chargé en principal. */
export const FATIGUE_EXCLUDE = 80;
/** Fatigue au-delà de laquelle on retire une série. */
export const FATIGUE_REDUCE = 60;

type ExerciseInfo = Readonly<Exercise>;
const loaded = (roles: MuscleRoles, m: MuscleGroup) => roles[m] === 'primary' || roles[m] === 'secondary';

/** « Séance Dos · Épaules · Biceps & brachial » : un groupe parent couvert par plusieurs faisceaux est nommé une fois. */
function sessionName(targets: readonly MuscleGroup[]): string {
  const labels: string[] = [];
  for (const m of targets) {
    const parent = MUSCLE_PARENTS.find((p) => p.id === parentOf(m))!;
    const siblings = targets.filter((t) => parentOf(t) === parent.id);
    const label = siblings.length > 1 ? parent.label : muscleDisplayLabel(m);
    if (!labels.includes(label)) labels.push(label);
  }
  return `Séance ${labels.slice(0, 4).join(' · ')}`;
}

export async function planWorkout(request: WorkoutRequest, adapter: CopilotReadonlyAdapter, now: number = Date.now()): Promise<WorkoutPlan | null> {
  const [exercises, fatigue] = await Promise.all([adapter.listExercises(), adapter.getMuscleFatigue(now)]);
  const targets = request.targetMuscles.length > 0 ? request.targetMuscles : FULL_BODY.filter((m) => !request.avoidMuscles.includes(m));
  const avoid = request.avoidMuscles;
  const suggested = request.exerciseIds;
  const notes: string[] = [];

  const isEligible = (e: ExerciseInfo) => {
    const roles = rolesOf(e);
    if (!targets.some((t) => loaded(roles, t))) return false;
    if (avoid.some((m) => loaded(roles, m))) return false;
    return !Object.keys(roles).some((m) => roles[m as MuscleGroup] === 'primary' && fatigue[m as MuscleGroup].percent >= FATIGUE_EXCLUDE);
  };
  const usable = exercises.filter((e) => e.trackingMode !== 'timed');
  let eligible = usable.filter((e) => (!request.environment || e.environment === request.environment) && isEligible(e));
  if (eligible.length === 0 && request.environment) {
    // Rien dans ce lieu avec ces contraintes : on élargit plutôt que de ne rien proposer.
    eligible = usable.filter(isEligible);
    if (eligible.length > 0) notes.push(`Aucun exercice ${ENV_LABELS[request.environment]} ne convient avec ces contraintes : exercices d'autres lieux proposés.`);
  }

  // V11.1 : à pertinence égale, les exercices déjà pratiqués passent devant (charges connues du Carnet).
  const practiced = new Set(
    (await Promise.all(eligible.map(async (e) => ((await adapter.getExerciseHistory(e.id)).length > 0 ? e.id : null)))).filter((id): id is string => id !== null),
  );
  const score = (e: ExerciseInfo) => {
    const roles = rolesOf(e);
    let value = targets.reduce((sum, t) => sum + (roles[t] ? MUSCLE_ROLE_WEIGHTS[roles[t]!] : 0), 0);
    if (practiced.has(e.id)) value += 0.4;
    const idx = suggested.indexOf(e.id);
    if (idx >= 0) value += 2 - idx * 0.1; // choix de Gemini, dans son ordre
    value -= avoid.filter((m) => roles[m] === 'tertiary').length * 0.3;
    for (const m of Object.keys(roles) as MuscleGroup[]) if (roles[m] === 'primary') value -= (fatigue[m].percent / 100) * 0.8;
    return value;
  };

  const count = request.exerciseCount ?? Math.min(6, Math.max(4, targets.length + 2));
  const picked: ExerciseInfo[] = [];
  // 1. Couverture : un exercice où chaque muscle visé est principal.
  for (const t of targets) {
    if (picked.length >= count) break;
    const best = eligible
      .filter((e) => !picked.includes(e) && rolesOf(e)[t] === 'primary' && !picked.some((p) => JSON.stringify(Object.entries(rolesOf(p)).sort()) === JSON.stringify(Object.entries(rolesOf(e)).sort())))
      .sort((a, b) => score(b) - score(a))[0];
    if (best) picked.push(best);
    else if (!eligible.some((e) => loaded(rolesOf(e), t))) notes.push(`Aucun exercice disponible pour ${muscleDisplayLabel(t)} avec ces contraintes.`);
  }
  // 2. Complément par pertinence, sans doublon de profil (même répartition des muscles).
  const profile = (e: ExerciseInfo) => JSON.stringify(Object.entries(rolesOf(e)).sort());
  for (const e of [...eligible].sort((a, b) => score(b) - score(a))) {
    if (picked.length >= count) break;
    if (!picked.includes(e) && !picked.some((p) => profile(p) === profile(e))) picked.push(e);
  }
  if (picked.length === 0) return null;

  // Polyarticulaires d'abord.
  const loadCount = (e: ExerciseInfo) => Object.values(rolesOf(e)).filter((r) => r !== 'tertiary').length;
  picked.sort((a, b) => loadCount(b) - loadCount(a) || score(b) - score(a));

  const tired = new Set<MuscleGroup>();
  const items: PlannedItem[] = [];
  for (const e of picked) {
    const roles = rolesOf(e);
    const compound = isCompound(e);
    let sets = compound ? 4 : 3;
    const tiredPrimary = (Object.keys(roles) as MuscleGroup[]).filter((m) => roles[m] === 'primary' && fatigue[m].percent >= FATIGUE_REDUCE);
    if (tiredPrimary.length > 0) {
      sets = Math.max(2, sets - 1);
      tiredPrimary.forEach((m) => tired.add(m));
    }
    const history = [...(await adapter.getExerciseHistory(e.id))].sort((a, b) => b.workout.startedAt - a.workout.startedAt);
    const last = history.find((s) => s.sets.some((x) => x.completed));
    const done = last?.sets.filter((x) => x.completed) ?? [];
    items.push({
      exerciseId: e.id,
      name: e.name,
      sets,
      repsMin: compound ? 6 : 10,
      repsMax: compound ? 10 : 12,
      restSec: compound ? 120 : 75,
      weightKg: e.trackingMode === 'weighted' && done.length ? Math.max(...done.map((x) => x.weightKg)) : null,
      addedWeightKg: e.trackingMode === 'bodyweight' && done.length ? Math.max(...done.map((x) => x.addedWeightKg)) : null,
      lastDone: last?.workout.startedAt ?? null,
      reason: targets
        .filter((t) => roles[t])
        .map((t) => `${muscleDisplayLabel(t)} (${MUSCLE_ROLE_LABELS[roles[t]!].toLowerCase()})`)
        .join(', '),
    });
  }

  for (const t of targets) {
    if (fatigue[t].percent >= FATIGUE_EXCLUDE) notes.push(`${muscleDisplayLabel(t)} trop fatigués (${fatigue[t].percent} %) : pas d'exercice où ils sont principaux aujourd'hui.`);
  }
  for (const m of avoid) notes.push(`${muscleDisplayLabel(m)} ménagés : jamais principaux ni secondaires, au plus stabilisateurs (22 %).`);
  for (const m of tired) notes.push(`${muscleDisplayLabel(m)} encore fatigués (${fatigue[m].percent} %) : une série de moins.`);
  if (items.some((i) => i.lastDone === null)) notes.push('Charges à définir pour les exercices jamais faits.');

  return {
    name: sessionName(targets),
    environment: request.environment ?? (picked.every((e) => e.environment === 'home') ? 'home' : 'gym'),
    items,
    notes,
  };
}
