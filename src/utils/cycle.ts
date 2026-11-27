/**
 * Cycle d'entraînement (V8) : semaine courante d'un bloc et bilan hebdomadaire
 * (volume total, fréquence). Fonctions pures, testées.
 */

export const CYCLE_PHASES = ['force', 'volume', 'affutage'] as const;
export type CyclePhase = (typeof CYCLE_PHASES)[number];

export const CYCLE_PHASE_LABELS: Readonly<Record<CyclePhase, string>> = {
  force: 'Force',
  volume: 'Volume',
  affutage: 'Affûtage',
};

export interface TrainingCycle {
  /** Premier jour du cycle, `YYYY-MM-DD` (heure locale). */
  startDate: string;
  /** Durée en semaines (2 à 16). */
  weeks: number;
  phase: CyclePhase;
}

const DAY = 86_400_000;

/** Lundi 00:00 (heure locale) de la semaine contenant `t`. */
export function startOfWeek(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export interface CycleStatus {
  /** Semaine en cours, de 1 à `weeks`. */
  week: number;
  weeks: number;
  phase: CyclePhase;
  /** Cycle terminé (au-delà de la dernière semaine). */
  finished: boolean;
  /** Cycle pas encore commencé. */
  upcoming: boolean;
}

export function cycleStatus(cycle: TrainingCycle, now: number): CycleStatus {
  const [y = 1970, m = 1, d = 1] = cycle.startDate.split('-').map(Number);
  const start = new Date(y, m - 1, d).getTime();
  const elapsedDays = Math.floor((now - start) / DAY);
  const week = Math.floor(elapsedDays / 7) + 1;
  return {
    week: Math.min(Math.max(week, 1), cycle.weeks),
    weeks: cycle.weeks,
    phase: cycle.phase,
    finished: week > cycle.weeks,
    upcoming: elapsedDays < 0,
  };
}

export interface WeeklyStats {
  sessions: number;
  volumeKg: number;
  previousSessions: number;
  previousVolumeKg: number;
  /** Évolution du volume vs semaine précédente (%), `null` sans référence. */
  volumeChangePct: number | null;
}

/**
 * Bilan de la semaine en cours vs la précédente. `workouts` : séances terminées avec
 * leur volume total (calculé par l'appelant selon les modalités).
 */
export function weeklyStats(workouts: ReadonlyArray<{ startedAt: number; volumeKg: number }>, now: number): WeeklyStats {
  const thisWeek = startOfWeek(now);
  const lastWeek = thisWeek - 7 * DAY;
  let sessions = 0;
  let volumeKg = 0;
  let previousSessions = 0;
  let previousVolumeKg = 0;
  for (const w of workouts) {
    if (w.startedAt >= thisWeek && w.startedAt <= now) {
      sessions++;
      volumeKg += w.volumeKg;
    } else if (w.startedAt >= lastWeek && w.startedAt < thisWeek) {
      previousSessions++;
      previousVolumeKg += w.volumeKg;
    }
  }
  return {
    sessions,
    volumeKg: Math.round(volumeKg),
    previousSessions,
    previousVolumeKg: Math.round(previousVolumeKg),
    volumeChangePct: previousVolumeKg > 0 ? Math.round(((volumeKg - previousVolumeKg) / previousVolumeKg) * 100) : null,
  };
}

/** Repos effectif d'un exercice : réglage de l'exercice > modèle > réglage global. */
export function effectiveRestSec(exercisePref: number | null | undefined, templateRest: number | null | undefined, globalRest: number): number {
  if (typeof exercisePref === 'number' && exercisePref > 0) return exercisePref;
  if (typeof templateRest === 'number') return templateRest;
  return globalRest;
}
