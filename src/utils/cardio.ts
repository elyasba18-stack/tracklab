/**
 * Cardio en salle (V12.2) — fonctions pures, testées.
 *
 * - Profil de chaque machine : quels réglages ont un sens (inclinaison du tapis, niveau de
 *   résistance, allure au km ou aux 500 m), déduit de l'identifiant de la bibliothèque ou du nom
 *   d'un exercice personnel.
 * - Vitesse et allure calculées à partir de la durée et de la distance (jamais stockées).
 * - Bilan de la semaine : minutes, distance, calories, comparées à la semaine passée et au
 *   repère de 150 minutes d'activité modérée par semaine (OMS).
 * Tout vient du Carnet : aucune valeur d'exemple.
 */
import type { CardioMetrics, Exercise, WorkoutSet } from '../types/workout';
import { formatChrono, formatDuration, formatKg, formatSetSummary } from './metrics';

/** Repère OMS : au moins 150 minutes d'activité d'endurance modérée par semaine. */
export const WEEKLY_CARDIO_GOAL_MIN = 150;

export type PaceUnit = 'km' | '500m';

export interface CardioProfile {
  /** Distance saisie (tapis, vélo, rameur…). */
  distance: boolean;
  /** Inclinaison (%) : tapis de course, marche inclinée. */
  incline: boolean;
  /** Niveau de résistance : vélos, elliptique, stepper, rameur, SkiErg. */
  level: boolean;
  /** Allure affichée : min/km (course, marche), min/500 m (rameur, SkiErg), sinon vitesse en km/h. */
  pace: PaceUnit | null;
}

/** Exercice traité comme du cardio : catégorie cardio, chronométré. */
export const isCardioExercise = (e: Pick<Exercise, 'category' | 'trackingMode'> | undefined): boolean =>
  Boolean(e && e.category === 'cardio' && e.trackingMode === 'timed');

const slugOf = (id: string) => (id.startsWith('seed-') ? id.slice(5) : '');

const INCLINE = new Set(['treadmill', 'incline-walk']);
const RUN_PACE = new Set(['treadmill', 'incline-walk', 'curved-treadmill', 'run', 'sprint', 'interval-30-30']);
const ROW_PACE = new Set(['rower', 'skierg']);
const LEVEL = new Set(['bike', 'recumbent-bike', 'spin-bike', 'bike-erg', 'rower', 'skierg', 'elliptical', 'stair-climber', 'stair-mill', 'climber', 'arm-bike', 'assault-bike']);

/** Réglages utiles d'une machine (bibliothèque par identifiant, exercice personnel par son nom). */
export function cardioProfile(e: Pick<Exercise, 'id' | 'name' | 'tracksDistance'>): CardioProfile {
  const slug = slugOf(e.id);
  const n = e.name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  const incline = INCLINE.has(slug) || (!slug && /tapis|treadmill/.test(n));
  const rowing = ROW_PACE.has(slug) || (!slug && /rameur|rower|aviron|skierg/.test(n));
  const running = RUN_PACE.has(slug) || (!slug && /tapis|treadmill|course|marche|run/.test(n));
  const level = LEVEL.has(slug) || (!slug && /velo|bike|elliptique|stepper|escalier|rameur|climber|skierg/.test(n));
  return {
    distance: e.tracksDistance,
    incline,
    level,
    pace: !e.tracksDistance ? null : rowing ? '500m' : running ? 'km' : null,
  };
}

/** Vitesse moyenne (km/h), `null` sans durée ou sans distance. */
export function speedKmh(durationSec: number, distanceMeters: number | null): number | null {
  if (!distanceMeters || durationSec <= 0) return null;
  return distanceMeters / 1000 / (durationSec / 3600);
}

/** Allure (secondes par km ou par 500 m), `null` sans durée ou sans distance. */
export function paceSec(durationSec: number, distanceMeters: number | null, unit: PaceUnit): number | null {
  if (!distanceMeters || durationSec <= 0) return null;
  return durationSec / (distanceMeters / (unit === 'km' ? 1000 : 500));
}

/** `5230` → « 5,23 km » ; sous 1 km, « 850 m ». */
export function formatKm(meters: number): string {
  return meters >= 1000 ? `${formatKg(Math.round(meters / 10) / 100)} km` : `${Math.round(meters)} m`;
}

/** « 12,4 km/h » ou « 4:50 /km » / « 2:05 /500 m » selon la machine. */
export function formatSpeedOrPace(durationSec: number, distanceMeters: number | null, profile: CardioProfile): string | null {
  if (profile.pace) {
    const p = paceSec(durationSec, distanceMeters, profile.pace);
    return p === null ? null : `${formatDuration(Math.round(p))} /${profile.pace === 'km' ? 'km' : '500 m'}`;
  }
  const v = speedKmh(durationSec, distanceMeters);
  return v === null ? null : `${formatKg(Math.round(v * 10) / 10)} km/h`;
}

/** Résumé d'une série de cardio : « 30:00 · 5,23 km ». */
export function formatCardioSummary(set: Pick<WorkoutSet, 'durationSec' | 'distanceMeters'>): string {
  const time = Number.isInteger(set.durationSec) ? formatDuration(set.durationSec) : formatChrono(set.durationSec);
  return set.distanceMeters ? `${time} · ${formatKm(set.distanceMeters)}` : time;
}

/**
 * Ligne d'une série dans le Carnet : cardio « 30:00 · 5,23 km (12,4 km/h · Niveau 8) »,
 * sinon le résumé habituel de la modalité.
 */
export function formatSetLine(
  set: Pick<WorkoutSet, 'weightKg' | 'addedWeightKg' | 'reps' | 'durationSec' | 'distanceMeters' | 'cardio'>,
  exercise: Pick<Exercise, 'id' | 'name' | 'category' | 'trackingMode' | 'tracksDistance'> | undefined,
): string {
  if (!exercise || !isCardioExercise(exercise)) return formatSetSummary(set, exercise?.trackingMode ?? 'weighted');
  const details = formatCardioDetails(set, cardioProfile(exercise));
  return details ? `${formatCardioSummary(set)} (${details})` : formatCardioSummary(set);
}

/** Garde seulement les mesures renseignées (> 0), bornées ; `undefined` si aucune. */
export function cleanCardio(c: unknown): CardioMetrics | undefined {
  if (typeof c !== 'object' || c === null) return undefined;
  const v = c as Record<string, unknown>;
  const out: CardioMetrics = {};
  const take = (key: keyof CardioMetrics, max: number, decimals: number) => {
    const x = v[key];
    if (typeof x === 'number' && Number.isFinite(x) && x > 0) out[key] = Math.min(max, Number(x.toFixed(decimals)));
  };
  take('inclinePct', 40, 1);
  take('level', 50, 0);
  take('calories', 5000, 0);
  take('avgHeartRate', 230, 0);
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Réglages de la machine repris d'une séance à l'autre (inclinaison, niveau) ; jamais les mesures. */
export function cardioSettings(c: CardioMetrics | undefined): CardioMetrics | undefined {
  return cleanCardio({ inclinePct: c?.inclinePct, level: c?.level });
}

/**
 * Détail d'une série de cardio, ex. « 12,4 km/h · Inclinaison 6 % · 320 kcal · 142 bpm ».
 * Durée et distance restent dans le résumé principal (`formatSetSummary`).
 */
export function formatCardioDetails(set: Pick<WorkoutSet, 'durationSec' | 'distanceMeters' | 'cardio'>, profile: CardioProfile): string {
  const parts: string[] = [];
  const speed = formatSpeedOrPace(set.durationSec, set.distanceMeters, profile);
  if (speed) parts.push(speed);
  const c = set.cardio;
  if (c?.inclinePct) parts.push(`Inclinaison ${formatKg(c.inclinePct)} %`);
  if (c?.level) parts.push(`Niveau ${c.level}`);
  if (c?.calories) parts.push(`${c.calories} kcal`);
  if (c?.avgHeartRate) parts.push(`${c.avgHeartRate} bpm`);
  return parts.join(' · ');
}

export interface CardioTotals {
  /** Durée totale (s). */
  durationSec: number;
  distanceMeters: number;
  calories: number;
  /** Nombre de séries de cardio comptées. */
  count: number;
}

/** Totaux des séries de cardio validées (échauffement compris : c'est du temps d'endurance réel). */
export function cardioTotals(sets: readonly Pick<WorkoutSet, 'completed' | 'durationSec' | 'distanceMeters' | 'cardio'>[]): CardioTotals {
  const t: CardioTotals = { durationSec: 0, distanceMeters: 0, calories: 0, count: 0 };
  for (const s of sets) {
    if (!s.completed) continue;
    t.durationSec += Math.max(0, s.durationSec);
    t.distanceMeters += Math.max(0, s.distanceMeters ?? 0);
    t.calories += s.cardio?.calories ?? 0;
    t.count++;
  }
  return t;
}

/** « 35 min · 5,4 km · 380 kcal » (parties vides omises). */
export function formatCardioTotals(t: CardioTotals): string {
  const parts = [`${Math.round(t.durationSec / 60)} min`];
  if (t.distanceMeters > 0) parts.push(formatKm(t.distanceMeters));
  if (t.calories > 0) parts.push(`${t.calories} kcal`);
  return parts.join(' · ');
}

const DAY_MS = 86_400_000;

/** Lundi 0 h (heure locale) de la semaine de `t`. */
export function startOfWeek(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  const offset = (d.getDay() + 6) % 7; // lundi = 0
  d.setDate(d.getDate() - offset);
  return d.getTime();
}

export interface CardioSetAt extends Pick<WorkoutSet, 'exerciseId' | 'completed' | 'durationSec' | 'distanceMeters' | 'cardio'> {
  /** Date de la série (validation, sinon début de la séance). */
  at: number;
}

export interface CardioWeek {
  thisWeek: CardioTotals;
  lastWeek: CardioTotals;
  /** Minutes de cette semaine rapportées au repère OMS (0 à 1, borné). */
  goalRatio: number;
}

/** Bilan cardio de la semaine en cours (lundi → maintenant) et de la précédente. */
export function cardioWeek(sets: readonly CardioSetAt[], now: number): CardioWeek {
  const monday = startOfWeek(now);
  const prevMonday = startOfWeek(monday - DAY_MS);
  const thisWeek = cardioTotals(sets.filter((s) => s.at >= monday && s.at <= now));
  const lastWeek = cardioTotals(sets.filter((s) => s.at >= prevMonday && s.at < monday));
  return { thisWeek, lastWeek, goalRatio: Math.min(1, thisWeek.durationSec / 60 / WEEKLY_CARDIO_GOAL_MIN) };
}

export interface MachineSummary {
  exerciseId: string;
  /** Dernière série validée. */
  last: CardioSetAt;
  /** Séances (séries) faites sur la machine. */
  count: number;
  /** Plus longue distance, plus longue durée et meilleure allure (séries validées). */
  bestDistance: number | null;
  longestSec: number;
  /** Meilleure vitesse moyenne (km/h), sur les séries d'au moins 5 minutes avec distance. */
  bestSpeedKmh: number | null;
}

/** Résumé par machine, la plus récemment utilisée d'abord. */
export function machineSummaries(sets: readonly CardioSetAt[]): MachineSummary[] {
  const byId = new Map<string, CardioSetAt[]>();
  for (const s of sets) {
    if (!s.completed) continue;
    const list = byId.get(s.exerciseId) ?? [];
    list.push(s);
    byId.set(s.exerciseId, list);
  }
  const out: MachineSummary[] = [];
  for (const [exerciseId, list] of byId) {
    const last = list.reduce((a, b) => (b.at > a.at ? b : a));
    const distances = list.map((s) => s.distanceMeters ?? 0).filter((d) => d > 0);
    const speeds = list.filter((s) => s.durationSec >= 300).map((s) => speedKmh(s.durationSec, s.distanceMeters)).filter((v): v is number => v !== null);
    out.push({
      exerciseId,
      last,
      count: list.length,
      bestDistance: distances.length ? Math.max(...distances) : null,
      longestSec: Math.max(...list.map((s) => s.durationSec)),
      bestSpeedKmh: speeds.length ? Math.max(...speeds) : null,
    });
  }
  return out.sort((a, b) => b.last.at - a.last.at);
}
