import type { BodyMetric, TrackingMode, Workout, WorkoutSet } from '../types/workout';
import { DEFAULT_BODYWEIGHT_KG, effectiveLoadKg, setVolume, totalVolume } from './metrics';

/**
 * Moteur analytique de progression (V3, hybride en V4). Fonctions pures.
 *
 * Exercices au poids du corps : la charge effective (poids de corps relevé à la
 * validation, sinon `bodyweightKg`, + lest) alimente 1RM, volume et records.
 * Exercices chronométrés : records de durée (sans distance) ou de meilleur chrono
 * à distance égale (avec distance) ; jamais de tonnage.
 */

const round2 = (n: number): number => Math.round(n * 100) / 100;

// ───────────────────────────── 1RM estimé ─────────────────────────────

/**
 * 1RM estimé par la formule d'Epley : w × (1 + r / 30).
 * Garde-fous : 1 répétition → w (charge réelle) ; charge nulle (poids du corps
 * pur sans poids connu) ou aucune répétition → 0 (pas de 1RM calculable).
 */
export function estimateOneRepMax(weightKg: number, reps: number): number {
  if (!(weightKg > 0) || !(reps > 0)) return 0;
  if (reps === 1) return round2(weightKg);
  return round2(weightKg * (1 + reps / 30));
}

// ───────────────────────────── Records personnels ─────────────────────────────

export type RecordKind = 'oneRepMax' | 'maxWeight' | 'setVolume' | 'maxReps' | 'maxDuration' | 'bestTime';

export const RECORD_LABELS: Readonly<Record<RecordKind, string>> = {
  oneRepMax: 'Max estimé',
  maxWeight: 'Charge max',
  setVolume: 'Volume sur une série',
  maxReps: 'Répétitions max',
  maxDuration: 'Durée max',
  bestTime: 'Meilleur chrono',
};

/** Libellé tenant compte de la modalité (la « charge » d'un exercice au poids du corps est le lest). */
export function recordLabel(kind: RecordKind, mode: TrackingMode): string {
  if (kind === 'maxWeight' && mode === 'bodyweight') return 'Lest max';
  return RECORD_LABELS[kind];
}

/** Records pertinents selon la modalité de l'exercice. */
export function recordKindsFor(mode: TrackingMode): readonly RecordKind[] {
  switch (mode) {
    case 'weighted':
      return ['oneRepMax', 'maxWeight', 'setVolume'];
    case 'bodyweight':
      return ['oneRepMax', 'maxReps', 'maxWeight', 'setVolume'];
    case 'timed':
      return ['maxDuration', 'bestTime'];
  }
}

type RecordInput = Pick<WorkoutSet, 'weightKg' | 'reps' | 'durationSec' | 'completed'> &
  Partial<Pick<WorkoutSet, 'addedWeightKg' | 'bodyweightKg' | 'distanceMeters' | 'isWarmup'>>;

/** « Plus grand = meilleur », sauf le chrono sur distance (plus petit = meilleur). */
const lowerIsBetter = (kind: RecordKind): boolean => kind === 'bestTime';

/**
 * Valeur d'une série pour un type de record, ou `null` si non applicable.
 * Pour `bestTime`, la valeur n'est comparable qu'à distance égale (voir `recordKey`).
 */
export function recordValue(
  set: RecordInput,
  kind: RecordKind,
  mode: TrackingMode = 'weighted',
  bodyweightKg: number = DEFAULT_BODYWEIGHT_KG,
): number | null {
  // Échauffement (V11.3) : jamais un record.
  if (!set.completed || set.isWarmup) return null;
  const positive = (v: number): number | null => (v > 0 ? v : null);
  switch (kind) {
    case 'oneRepMax':
      return positive(estimateOneRepMax(effectiveLoadKg(set, mode, bodyweightKg), set.reps));
    case 'maxWeight':
      return set.reps > 0 ? positive(mode === 'bodyweight' ? (set.addedWeightKg ?? 0) : set.weightKg) : null;
    case 'setVolume':
      return positive(setVolume(set, mode, bodyweightKg));
    case 'maxReps':
      return positive(set.reps);
    case 'maxDuration':
      // Maintien / corde : sans distance, plus long = meilleur.
      return set.distanceMeters ? null : positive(set.durationSec);
    case 'bestTime':
      // Sprint : à distance donnée, plus rapide = meilleur.
      return set.distanceMeters && set.durationSec > 0 ? set.durationSec : null;
  }
}

/** Clé de comparaison : un record de chrono par distance (`bestTime@100`). */
const recordKey = (kind: RecordKind, set: RecordInput): string =>
  kind === 'bestTime' ? `${kind}@${set.distanceMeters ?? 0}` : kind;

export interface PersonalRecord {
  kind: RecordKind;
  value: number;
  /** Distance du record de chrono (`bestTime`), sinon `null`. */
  distanceMeters: number | null;
  setId: string;
  workoutId: string;
  achievedAt: number | null;
}

const chronological = (sets: readonly WorkoutSet[]): WorkoutSet[] =>
  sets
    .filter((s) => s.completed && !s.isWarmup)
    .sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0) || a.order - b.order);

const beats = (kind: RecordKind, value: number, best: number): boolean =>
  lowerIsBetter(kind) ? value < best : value > best;

/** Meilleure performance par type de record (la première série qui l'a atteinte). */
export function computePersonalRecords(
  sets: readonly WorkoutSet[],
  mode: TrackingMode,
  bodyweightKg: number = DEFAULT_BODYWEIGHT_KG,
): PersonalRecord[] {
  const best = new Map<string, PersonalRecord>();
  const order: string[] = [];
  for (const kind of recordKindsFor(mode)) {
    for (const set of chronological(sets)) {
      const value = recordValue(set, kind, mode, bodyweightKg);
      if (value === null) continue;
      const key = recordKey(kind, set);
      const current = best.get(key);
      if (!current) order.push(key);
      if (!current || beats(kind, value, current.value)) {
        best.set(key, {
          kind,
          value,
          distanceMeters: kind === 'bestTime' ? (set.distanceMeters ?? null) : null,
          setId: set.id,
          workoutId: set.workoutId,
          achievedAt: set.completedAt,
        });
      }
    }
  }
  return order.map((key) => best.get(key)!);
}

/**
 * Séries qui ont battu un record ÉTABLI au moment où elles ont été validées.
 * La première série (ou la première à une distance donnée) n'est pas un PR :
 * il n'y avait rien à battre. Une égalité n'est pas un PR.
 * Renvoie `setId → types de records battus`.
 */
export function markRecordSets(
  sets: readonly WorkoutSet[],
  mode: TrackingMode,
  bodyweightKg: number = DEFAULT_BODYWEIGHT_KG,
): Map<string, RecordKind[]> {
  const kinds = recordKindsFor(mode);
  const best = new Map<string, number>();
  const result = new Map<string, RecordKind[]>();
  for (const set of chronological(sets)) {
    const beaten: RecordKind[] = [];
    for (const kind of kinds) {
      const value = recordValue(set, kind, mode, bodyweightKg);
      if (value === null) continue;
      const key = recordKey(kind, set);
      const previous = best.get(key);
      if (previous === undefined) {
        best.set(key, value);
      } else if (beats(kind, value, previous)) {
        beaten.push(kind);
        best.set(key, value);
      }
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
  /** Meilleur chrono à la distance de référence, `null` si non couru ce jour-là. */
  bestTime: number | null;
}

export interface ProgressionOptions {
  mode?: TrackingMode;
  bodyweightKg?: number;
  /** Distance de référence pour `bestTime` (ex. 100 m). */
  referenceDistance?: number | null;
}

const maxOf = (values: readonly (number | null)[]): number => Math.max(0, ...values.map((v) => v ?? 0));

/** Une valeur par séance, de la plus ancienne à la plus récente. */
export function exerciseProgression(
  sessions: ReadonlyArray<{ workout: Pick<Workout, 'id' | 'startedAt'>; sets: readonly WorkoutSet[] }>,
  options: ProgressionOptions = {},
): ProgressPoint[] {
  const mode = options.mode ?? 'weighted';
  const bw = options.bodyweightKg ?? DEFAULT_BODYWEIGHT_KG;
  return sessions
    .map(({ workout, sets }) => {
      // Échauffement (V11.3) : hors courbes et indicateurs, comme hors records (V11.5.1).
      const done = sets.filter((s) => s.completed && !s.isWarmup);
      const times = done
        .filter((s) => options.referenceDistance && s.distanceMeters === options.referenceDistance && s.durationSec > 0)
        .map((s) => s.durationSec);
      return {
        workoutId: workout.id,
        date: workout.startedAt,
        oneRepMax: maxOf(done.map((s) => recordValue(s, 'oneRepMax', mode, bw))),
        maxWeight: maxOf(done.map((s) => recordValue(s, 'maxWeight', mode, bw))),
        tonnage: totalVolume(done, { modeOf: () => mode, bodyweightKg: bw }),
        bestReps: maxOf(done.map((s) => (mode === 'timed' ? 0 : s.reps))),
        bestDuration: maxOf(done.map((s) => (s.distanceMeters ? 0 : s.durationSec))),
        bestTime: times.length > 0 ? Math.min(...times) : null,
      };
    })
    .filter((p) => p.oneRepMax > 0 || p.tonnage > 0 || p.bestReps > 0 || p.bestDuration > 0 || p.bestTime !== null)
    .sort((a, b) => a.date - b.date);
}

/** Distance la plus souvent courue (référence des chronos), `null` sans distance. */
export function mostFrequentDistance(sets: readonly Pick<WorkoutSet, 'distanceMeters' | 'completed'>[]): number | null {
  const counts = new Map<number, number>();
  for (const s of sets) if (s.completed && s.distanceMeters) counts.set(s.distanceMeters, (counts.get(s.distanceMeters) ?? 0) + 1);
  let best: number | null = null;
  let n = 0;
  for (const [d, c] of counts) {
    if (c > n || (c === n && best !== null && d < best)) {
      best = d;
      n = c;
    }
  }
  return best;
}

export interface ProgressionSummary {
  bestOneRepMax: number;
  maxWeight: number;
  totalTonnage: number;
  bestReps: number;
  bestDuration: number;
  bestTime: number | null;
  sessions: number;
}

export function summarizeProgression(points: readonly ProgressPoint[]): ProgressionSummary {
  const times = points.map((p) => p.bestTime).filter((t): t is number => t !== null);
  return {
    bestOneRepMax: Math.max(0, ...points.map((p) => p.oneRepMax)),
    maxWeight: Math.max(0, ...points.map((p) => p.maxWeight)),
    totalTonnage: round2(points.reduce((sum, p) => sum + p.tonnage, 0)),
    bestReps: Math.max(0, ...points.map((p) => p.bestReps)),
    bestDuration: Math.max(0, ...points.map((p) => p.bestDuration)),
    bestTime: times.length > 0 ? Math.min(...times) : null,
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
