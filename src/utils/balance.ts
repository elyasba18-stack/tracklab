/**
 * Équilibre biomécanique (V13) — fonctions pures, testées.
 *
 * Sur 14 jours, à partir des séries effectives par faisceau (principal 1, secondaire 0,5,
 * échauffement exclu) :
 *  - poussée / tirage de l'épaule : deltoïde antérieur + pectoraux face à deltoïde postérieur
 *    + trapèzes moyens / rhomboïdes ;
 *  - quadriceps face aux ischio-jambiers ;
 *  - équilibre interne d'un muscle (3 faisceaux des pectoraux, 3 faisceaux de l'épaule).
 * Seuls les déséquilibres réels sont signalés : assez de séries pour juger et un écart net.
 */
import { MUSCLE_HEAD_LABELS, mapMuscleInfo, type MuscleGroup } from '../types/workout';

export const BALANCE_WINDOW_DAYS = 14;

export interface Imbalance {
  id: string;
  title: string;
  detail: string;
  /** Faisceaux en retard, à travailler (accès direct aux exercices ciblés). */
  lagging: MuscleGroup[];
}

type Sets = Readonly<Record<MuscleGroup, number>>;

const sum = (s: Sets, ms: readonly MuscleGroup[]) => ms.reduce((n, m) => n + (s[m] ?? 0), 0);
const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString('fr-FR');

/** Rapport « fort / faible » au-delà duquel un écart entre deux côtés est signalé. */
export const PAIR_RATIO = 1.5;
/** Séries effectives minimales (deux côtés réunis) pour juger une paire. */
export const PAIR_MIN_SETS = 8;
/** Un faisceau sous ce pourcentage du plus travaillé de son muscle est en retard. */
export const HEAD_SHARE = 0.34;
/** Séries effectives minimales d'un muscle pour juger ses faisceaux. */
export const HEAD_MIN_SETS = 8;

const PUSH: readonly MuscleGroup[] = ['deltoid_anterior', 'chest_upper', 'chest_mid', 'chest_lower'];
const PULL: readonly MuscleGroup[] = ['deltoid_posterior', 'traps_mid_rhomboids'];

function pair(id: string, sets: Sets, a: { label: string; muscles: readonly MuscleGroup[] }, b: { label: string; muscles: readonly MuscleGroup[] }, advice: string): Imbalance | null {
  const va = sum(sets, a.muscles);
  const vb = sum(sets, b.muscles);
  if (va + vb < PAIR_MIN_SETS) return null;
  const [strong, weak, vs, vw] = va >= vb ? [a, b, va, vb] : [b, a, vb, va];
  if (vs < PAIR_RATIO * Math.max(vw, 0.5)) return null;
  return {
    id,
    title: `${strong.label} > ${weak.label}`,
    detail: `${fmt(vs)} séries contre ${fmt(vw)} sur 14 jours. ${advice.replace('{weak}', weak.label.toLowerCase())}`,
    lagging: [...weak.muscles].sort((x, y) => (sets[x] ?? 0) - (sets[y] ?? 0)),
  };
}

function heads(id: 'chest' | 'shoulders', sets: Sets): Imbalance | null {
  const group = mapMuscleInfo(id);
  const total = sum(sets, group.muscles);
  if (total < HEAD_MIN_SETS) return null;
  const top = Math.max(...group.muscles.map((m) => sets[m] ?? 0));
  const behind = group.muscles.filter((m) => (sets[m] ?? 0) < HEAD_SHARE * top);
  if (behind.length === 0) return null;
  return {
    id: `heads-${id}`,
    title: `${group.label} : ${behind.map((m) => MUSCLE_HEAD_LABELS[m].toLowerCase()).join(' et ')} en retard`,
    detail: `${behind.map((m) => `${MUSCLE_HEAD_LABELS[m]} ${fmt(sets[m] ?? 0)}`).join(', ')} séries contre ${fmt(top)} pour le plus travaillé, sur 14 jours.`,
    lagging: behind,
  };
}

/** Déséquilibres réels sur 14 jours, les plus marqués d'abord. */
export function detectImbalances(sets: Sets): Imbalance[] {
  const list = [
    pair('push-pull', sets, { label: 'Poussée', muscles: PUSH }, { label: 'Tirage arrière', muscles: PULL }, 'Ajoutez du travail de {weak} (oiseau, face pull, rowing) pour la posture de l’épaule.'),
    pair('quads-hams', sets, { label: 'Quadriceps', muscles: ['quads'] }, { label: 'Ischio-jambiers', muscles: ['hamstrings'] }, 'Rééquilibrez avec du travail des {weak}.'),
    heads('chest', sets),
    heads('shoulders', sets),
  ];
  return list.filter((x): x is Imbalance => x !== null);
}
