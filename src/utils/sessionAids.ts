/**
 * Aides de saisie pendant la séance (V11.3) — fonctions pures, testées.
 */
import type { CardioMetrics, SetPatch, TrackingMode, WorkoutSet } from '../types/workout';
import { cardioSettings } from './cardio';
import { formatChrono, formatDistance, formatDuration, formatKg } from './metrics';

type SetLike = Pick<WorkoutSet, 'weightKg' | 'addedWeightKg' | 'reps' | 'durationSec' | 'distanceMeters'> & Partial<Pick<WorkoutSet, 'isWarmup' | 'completed' | 'cardio'>>;

/**
 * Meilleure série d'une séance (hors échauffement) : la plus lourde (à charge égale, le plus
 * de reps) ; au poids du corps, le lest le plus lourd puis les reps ; en chronométré, le
 * meilleur temps sur distance, sinon la plus longue durée.
 */
export function bestSet<T extends SetLike>(sets: readonly T[], mode: TrackingMode): T | null {
  const work = sets.filter((s) => !s.isWarmup && s.completed !== false);
  if (work.length === 0) return null;
  const score = (s: SetLike): [number, number] => {
    if (mode === 'weighted') return [s.weightKg, s.reps];
    if (mode === 'bodyweight') return [s.addedWeightKg, s.reps];
    return s.distanceMeters ? [s.distanceMeters, -s.durationSec] : [0, s.durationSec];
  };
  return work.reduce((best, s) => {
    const [a1, a2] = score(s);
    const [b1, b2] = score(best);
    return a1 > b1 || (a1 === b1 && a2 > b2) ? s : best;
  });
}

/**
 * Valeurs de la première série d'un exercice déjà pratiqué (V12.1) : meilleure série de la
 * dernière séance (charge, lest, reps, durée, distance), sans effort ni échauffement ;
 * `null` si l'exercice n'a jamais été fait (valeurs par défaut de la modalité).
 */
export function prefillFromLastSession<T extends SetLike>(
  sets: readonly T[],
  mode: TrackingMode,
): (Pick<WorkoutSet, 'weightKg' | 'addedWeightKg' | 'reps' | 'durationSec' | 'distanceMeters'> & { cardio?: CardioMetrics }) | null {
  const best = bestSet(sets, mode);
  if (!best) return null;
  const settings = cardioSettings(best.cardio);
  return { weightKg: best.weightKg, addedWeightKg: best.addedWeightKg, reps: best.reps, durationSec: best.durationSec, distanceMeters: best.distanceMeters, ...(settings ? { cardio: settings } : {}) };
}

/** « 10 réps × 65 kg », « 8 réps · lest +10 kg », « 8 réps · poids du corps », « 13.8 s sur 100 m ». */
export function formatBestSet(set: SetLike, mode: TrackingMode): string {
  if (mode === 'weighted') return `${set.reps} réps × ${formatKg(set.weightKg)} kg`;
  if (mode === 'bodyweight') return `${set.reps} réps · ${set.addedWeightKg > 0 ? `lest +${formatKg(set.addedWeightKg)} kg` : 'poids du corps'}`;
  const time = Number.isInteger(set.durationSec) ? formatDuration(set.durationSec) : formatChrono(set.durationSec);
  return set.distanceMeters ? `${time} sur ${formatDistance(set.distanceMeters)}` : time;
}

/** Valeurs à recopier d'une série (bouton « dupliquer la série précédente ») ; RPE et validation exclus. */
export function copyValues(source: SetLike): SetPatch {
  return {
    weightKg: source.weightKg,
    addedWeightKg: source.addedWeightKg,
    reps: source.reps,
    durationSec: source.durationSec,
    distanceMeters: source.distanceMeters,
    // Cardio (V12.2) : réglages de la machine repris (inclinaison, niveau), jamais les mesures.
    ...(source.cardio?.inclinePct || source.cardio?.level ? { cardio: cardioSettings(source.cardio) } : {}),
  };
}

/** Les valeurs de deux séries sont-elles identiques (inutile de proposer la copie) ? */
export function sameValues(a: SetLike, b: SetLike): boolean {
  return a.weightKg === b.weightKg && a.addedWeightKg === b.addedWeightKg && a.reps === b.reps && a.durationSec === b.durationSec && a.distanceMeters === b.distanceMeters &&
    (a.cardio?.inclinePct ?? 0) === (b.cardio?.inclinePct ?? 0) && (a.cardio?.level ?? 0) === (b.cardio?.level ?? 0);
}
