import type { BodyMetric, TrackingMode, Workout, WorkoutSet } from '../types/workout';
import { setVolume, totalVolume } from './metrics';

/**
 * Moteur analytique de progression (V3). Fonctions pures, sans accès à la base.
 */

const round2 = (n: number): number => Math.round(n * 100) / 100;

// ───────────────────────────── 1RM estimé ─────────────────────────────

/**
 * 1RM estimé par la formule d'Epley : w × (1 + r / 30).
 * Garde-fous : 1 répétition → w (charge réelle) ; charge nulle (poids du corps pur)
 * ou aucune répétition → 0 (pas de 1RM calculable).
 */
export function estimateOneRepMax(weightKg: number, reps: number): number {
  if (!(weightKg > 0) || !(reps > 0)) return 0;
  if (reps === 1) return round2(weightKg);
  return round2(weightKg * (1 + reps / 30));
}

// ───────────────────────────── Records personnels ─────────────────────────────

export type RecordKind = 'oneRepMax' | 'maxWeight' | 'setVolume' | 'maxReps' | 'maxDuration';

export const RECORD_LABELS: Readonly<Record<RecordKind, string>> = {
  oneRepMax: '1RM estimé',
  maxWeight: 'Charge max',
  setVolume: 'Volume sur une série',
  maxReps: 'Répétitions max',
  maxDuration: 'Durée max',
};

/** Records pertinents selon le mode de saisie de l'exercice. */
export function recordKindsFor(tracking: TrackingMode): readonly RecordKind[] {
  switch (tracking) {
    case 'weight-reps':
      return ['oneRepMax', 'maxWeight', 'setVolume'];
    case 'reps':
      return ['maxReps', 'maxWeight']; // charge = lest
    case 'duration':
      return ['maxDuration'];
  }
}

type RecordInput = Pick<WorkoutSet, 'weightKg' | 'reps' | 'durationSec' | 'completed'>;

/** Valeur d'une série pour un type de record (0 si non applicable). */
export function recordValue(set: RecordInput, kind: RecordKind): number {
  if (!set.completed) return 0;
  switch (kind) {
    case 'oneRepMax':
      return estimateOneRepMax(set.weightKg, set.reps);
    case 'maxWeight':
      return set.reps > 0 ? Math.max(0, set.weightKg) : 0;
    case 'setVolume':
      return setVolume(set);
    case 'maxReps':
      return Math.max(0, set.reps);
    case 'maxDuration':
      return Math.max(0, set.durationSec);
  }
}

export interface PersonalRecord {
  kind: RecordKind;
  value: number;
  setId: string;
  workoutId: string;
  achievedAt: number | null;
}

const chronological = (sets: readonly WorkoutSet[]): WorkoutSet[] =>
  sets
    .filter((s) => s.completed)
    .sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0) || a.order - b.order);

/** Meilleure performance par type de record (la première série qui l'a atteinte). */
export function computePersonalRecords(sets: readonly WorkoutSet[], tracking: TrackingMode): PersonalRecord[] {
  const ordered = chronological(sets);
  const records: PersonalRecord[] = [];
  for (const kind of recordKindsFor(tracking)) {
    let best: PersonalRecord | null = null;
    for (const set of ordered) {
      const value = recordValue(set, kind);
      if (value > 0 && (!best || value > best.value)) {
        best = { kind, value, setId: set.id, workoutId: set.workoutId, achievedAt: set.completedAt };
      }
    }
    if (best) records.push(best);
  }
  return records;
}

/**
 * Séries qui ont battu un record ÉTABLI au moment où elles ont été validées.
 * La toute première série d'un exercice n'est pas un PR : il n'y avait rien à battre.
 * Renvoie `setId → types de records battus`.
 */
export function markRecordSets(sets: readonly WorkoutSet[], tracking: TrackingMode): Map<string, RecordKind[]> {
  const kinds = recordKindsFor(tracking);
  const best = new Map<RecordKind, number>(kinds.map((k) => [k, 0]));
  const result = new Map<string, RecordKind[]>();
  for (const set of chronological(sets)) {
    const beaten: RecordKind[] = [];
    for (const kind of kinds) {
      const value = recordValue(set, kind);
      const previous = best.get(kind) ?? 0;
      if (previous > 0 && value > previous) beaten.push(kind);
      if (value > previous) best.set(kind, value);
    }
    if (beaten.length > 0) result.set(set.id, beaten);
  }
  return result;
}

// ───────────────────────────── Séries temporelles par exercice ─────────────────────────────

export interface ProgressPoint {
  workoutId: string;
  /** Début de la séance (ms). */
  date: number;
  oneRepMax: number;
  maxWeight: number;
  tonnage: number;
  bestReps: number;
  bestDuration: number;
}

/** Une valeur par séance, de la plus ancienne à la plus récente. */
export function exerciseProgression(
  sessions: ReadonlyArray<{ workout: Pick<Workout, 'id' | 'startedAt'>; sets: readonly WorkoutSet[] }>,
): ProgressPoint[] {
  return sessions
    .map(({ workout, sets }) => {
      const done = sets.filter((s) => s.completed);
      return {
        workoutId: workout.id,
        date: workout.startedAt,
        oneRepMax: Math.max(0, ...done.map((s) => recordValue(s, 'oneRepMax'))),
        maxWeight: Math.max(0, ...done.map((s) => recordValue(s, 'maxWeight'))),
        tonnage: totalVolume(done),
        bestReps: Math.max(0, ...done.map((s) => s.reps)),
        bestDuration: Math.max(0, ...done.map((s) => s.durationSec)),
      };
    })
    .filter((p) => p.oneRepMax > 0 || p.tonnage > 0 || p.bestReps > 0 || p.bestDuration > 0)
    .sort((a, b) => a.date - b.date);
}

export interface ProgressionSummary {
  bestOneRepMax: number;
  maxWeight: number;
  totalTonnage: number;
  sessions: number;
}

export function summarizeProgression(points: readonly ProgressPoint[]): ProgressionSummary {
  return {
    bestOneRepMax: Math.max(0, ...points.map((p) => p.oneRepMax)),
    maxWeight: Math.max(0, ...points.map((p) => p.maxWeight)),
    totalTonnage: round2(points.reduce((sum, p) => sum + p.tonnage, 0)),
    sessions: points.length,
  };
}

// ───────────────────────────── Poids de corps ─────────────────────────────

/** Numéro de jour (jours depuis 1970) d'une date `YYYY-MM-DD`, indépendant du fuseau. */
export function dayIndex(dayKey: string): number {
  const [y = 1970, m = 1, d = 1] = dayKey.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export interface BodyweightPoint {
  date: string;
  day: number;
  weightKg: number;
  /** Moyenne des mesures des `windowDays` derniers jours (jour courant inclus). */
  average: number;
}

/** Courbe de poids lissée : moyenne glissante sur 7 jours calendaires. */
export function rollingAverage(metrics: readonly Pick<BodyMetric, 'date' | 'weightKg'>[], windowDays = 7): BodyweightPoint[] {
  const sorted = [...metrics].sort((a, b) => dayIndex(a.date) - dayIndex(b.date));
  return sorted.map((m, i) => {
    const day = dayIndex(m.date);
    let sum = 0;
    let count = 0;
    for (let j = i; j >= 0; j--) {
      const other = sorted[j]!;
      if (day - dayIndex(other.date) >= windowDays) break;
      sum += other.weightKg;
      count++;
    }
    return { date: m.date, day, weightKg: m.weightKg, average: Math.round((sum / count) * 100) / 100 };
  });
}

/** Écart au poids cible (positif = au-dessus de l'objectif). */
export function weightGap(currentKg: number | null, targetKg: number | null): number | null {
  if (currentKg === null || targetKg === null) return null;
  return Math.round((currentKg - targetKg) * 10) / 10;
}
