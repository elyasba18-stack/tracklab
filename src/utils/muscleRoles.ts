/**
 * Hiérarchie musculaire à 3 niveaux (V9.1) : principal (100 %), secondaire (50 %),
 * stabilisateur / préhension (22 %). Fonctions pures, testées.
 */
import { LEGACY_MUSCLE_MAP, MUSCLE_GROUPS, muscleDisplayLabel, type Exercise, type MuscleGroup } from '../types/workout';

export const MUSCLE_ROLES = ['primary', 'secondary', 'tertiary'] as const;
export type MuscleRole = (typeof MUSCLE_ROLES)[number];
/** Rôle de chaque muscle sollicité ; un muscle absent n'est pas sollicité. */
export type MuscleRoles = Partial<Record<MuscleGroup, MuscleRole>>;

/** Pondération de la fatigue 72 h par rôle. */
export const MUSCLE_ROLE_WEIGHTS: Readonly<Record<MuscleRole, number>> = { primary: 1, secondary: 0.5, tertiary: 0.22 };

export const MUSCLE_ROLE_LABELS: Readonly<Record<MuscleRole, string>> = {
  primary: 'Principal',
  secondary: 'Secondaire',
  tertiary: 'Stabilisateur',
};

const isMuscle = (v: unknown): v is MuscleGroup => typeof v === 'string' && (MUSCLE_GROUPS as readonly string[]).includes(v);
const isRole = (v: unknown): v is MuscleRole => typeof v === 'string' && (MUSCLE_ROLES as readonly string[]).includes(v);

/** Ancien format (liste) : le 1er muscle est principal, les suivants secondaires. */
export function legacyRoles(muscles: readonly MuscleGroup[]): MuscleRoles {
  const roles: MuscleRoles = {};
  muscles.forEach((m, i) => {
    if (!roles[m]) roles[m] = i === 0 ? 'primary' : 'secondary';
  });
  return roles;
}

/** Valide des rôles venant d'un import ou d'un ancien format ; `null` sans muscle valide. */
export function normalizeRoles(value: unknown): MuscleRoles | null {
  let roles: MuscleRoles = {};
  if (Array.isArray(value)) roles = legacyRoles(value.flatMap(toMuscles));
  else if (typeof value === 'object' && value !== null) {
    for (const [key, role] of Object.entries(value)) {
      if (!isRole(role)) continue;
      // Ancien identifiant (V1 à V11) : converti vers son ou ses faisceaux, le rôle le plus fort gardé.
      for (const muscle of toMuscles(key)) if (rank(role) < rank(roles[muscle])) roles[muscle] = role;
    }
  }
  if (Object.keys(roles).length === 0) return null;
  // Toujours au moins un principal : à défaut, le premier muscle du niveau le plus haut.
  if (!Object.values(roles).includes('primary')) {
    const promote = (Object.keys(roles) as MuscleGroup[]).sort((a, b) => rank(roles[a]) - rank(roles[b]))[0]!;
    roles = { ...roles, [promote]: 'primary' };
  }
  return roles;
}

const rank = (role: MuscleRole | undefined) => (role ? MUSCLE_ROLES.indexOf(role) : 3);

/** Faisceau(x) d'un identifiant, ancien (V1 à V11) ou actuel ; vide s'il est inconnu. */
export function toMuscles(id: unknown): MuscleGroup[] {
  if (isMuscle(id)) return [id];
  return typeof id === 'string' && id in LEGACY_MUSCLE_MAP ? [...(LEGACY_MUSCLE_MAP[id] ?? [])] : [];
}

/** Rôles d'un exercice : rôles explicites (V9.1), sinon déduits de la liste. */
export function rolesOf(exercise: Pick<Exercise, 'muscles'> & { muscleRoles?: MuscleRoles }): MuscleRoles {
  return (exercise.muscleRoles && normalizeRoles(exercise.muscleRoles)) || legacyRoles(exercise.muscles);
}

/** Liste ordonnée (principaux, secondaires, stabilisateurs) : le 1er reste le principal. */
export function orderedMuscles(roles: MuscleRoles): MuscleGroup[] {
  const muscles = Object.keys(roles) as MuscleGroup[];
  return MUSCLE_ROLES.flatMap((role) => muscles.filter((m) => roles[m] === role));
}

export function musclesWithRole(roles: MuscleRoles, role: MuscleRole): MuscleGroup[] {
  return orderedMuscles(roles).filter((m) => roles[m] === role);
}

/** Pondération de chaque muscle (fatigue 72 h, séries par muscle). */
export function roleWeights(roles: MuscleRoles): Map<MuscleGroup, number> {
  const weights = new Map<MuscleGroup, number>();
  for (const muscle of orderedMuscles(roles)) weights.set(muscle, MUSCLE_ROLE_WEIGHTS[roles[muscle]!]);
  return weights;
}

/** Toucher un muscle : non sollicité → stabilisateur → secondaire → principal → non sollicité. */
export function nextRole(role: MuscleRole | undefined): MuscleRole | undefined {
  if (!role) return 'tertiary';
  if (role === 'tertiary') return 'secondary';
  if (role === 'secondary') return 'primary';
  return undefined;
}

export function sameRoles(a: MuscleRoles, b: MuscleRoles): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<MuscleGroup>;
  for (const k of keys) if (a[k] !== b[k]) return false;
  return true;
}

/**
 * Résumé court des muscles d'un exercice (V12) : faisceaux principaux, puis « +N » pour les
 * secondaires (« Pectoraux · faisceau sternal +4 »). Les noms complets restent dans la fiche.
 */
/**
 * Polyarticulaire (V13) : au moins trois muscles chargés en principal ou secondaire (squat,
 * développé, tirages, soulevé de terre…) ; repos par défaut plus long.
 */
export function isCompound(exercise: Pick<Exercise, 'muscles'> & { muscleRoles?: MuscleRoles }): boolean {
  return Object.values(rolesOf(exercise)).filter((r) => r !== 'tertiary').length >= 3;
}

export function musclesSummary(exercise: Pick<Exercise, 'muscles'> & { muscleRoles?: MuscleRoles }): string {
  const roles = rolesOf(exercise);
  const primary = (Object.keys(roles) as MuscleGroup[]).filter((m) => roles[m] === 'primary');
  const others = (Object.keys(roles) as MuscleGroup[]).filter((m) => roles[m] === 'secondary').length;
  // V12.2.1 : « Épaules · Deltoïde latéral », « Pectoraux · Faisceau claviculaire (haut) » (référentiel unique).
  return `${primary.map(muscleDisplayLabel).join(', ')}${others > 0 ? ` +${others}` : ''}`;
}
