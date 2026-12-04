/**
 * Cardio en salle (V12.2, V13.0.1) — fonctions pures, testées.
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
import { defaultSetValues, formatChrono, formatDuration, formatKg, formatSetSummary } from './metrics';
import type { SetValues } from '../types/workout';

/** Repère OMS : au moins 150 minutes d'activité d'endurance modérée par semaine. */
export const WEEKLY_CARDIO_GOAL_MIN = 150;

export type PaceUnit = 'km' | '500m';

/**
 * Famille de machine (V13.0.1), qui décide des champs de saisie :
 *  - `treadmill` : tapis, marche inclinée → durée, vitesse, inclinaison (distance estimée) ;
 *  - `stairs` : StairMaster, stepper, Climber → durée, niveau / palier, étages ;
 *  - `machine` : elliptique, vélos, rameur, Assault Bike, SkiErg → durée, distance, résistance ;
 *  - `free` : corde à sauter, rounds, cardio libre → durée, tours / répétitions.
 */
export type CardioKind = 'treadmill' | 'stairs' | 'machine' | 'free';

export interface CardioProfile {
  kind: CardioKind;
  /** Distance saisie (facultative sur le tapis : estimée par vitesse × durée). */
  distance: boolean;
  /** Vitesse affichée par le tapis (km/h). */
  speed: boolean;
  /** Inclinaison (%) : tapis de course, marche inclinée. */
  incline: boolean;
  /** Niveau de résistance ou palier. */
  level: boolean;
  /** Étages ou marches montés (escalier). */
  floors: boolean;
  /** Tours ou répétitions (corde, rounds, cardio libre). */
  rounds: boolean;
  /** Allure affichée : min/km (course, marche), min/500 m (rameur, SkiErg), sinon vitesse en km/h. */
  pace: PaceUnit | null;
}

/** Exercice traité comme du cardio : catégorie cardio, chronométré. */
export const isCardioExercise = (e: Pick<Exercise, 'category' | 'trackingMode'> | undefined): boolean =>
  Boolean(e && e.category === 'cardio' && e.trackingMode === 'timed');

const slugOf = (id: string) => (id.startsWith('seed-') ? id.slice(5) : '');

const TREADMILL = new Set(['treadmill', 'incline-walk', 'curved-treadmill']);
const STAIRS = new Set(['stair-climber', 'stair-mill', 'climber']);
const MACHINE = new Set(['elliptical', 'bike', 'recumbent-bike', 'spin-bike', 'bike-erg', 'rower', 'skierg', 'assault-bike', 'arm-bike']);
const RUN_PACE = new Set(['treadmill', 'incline-walk', 'curved-treadmill', 'run', 'sprint', 'interval-30-30']);
const ROW_PACE = new Set(['rower', 'skierg']);
/** Tapis sans moteur (incurvé) : ni vitesse réglée, ni inclinaison. */
const NO_MOTOR = new Set(['curved-treadmill']);

/** Famille d'une machine : bibliothèque par identifiant, exercice personnel par son nom. */
export function cardioKind(e: Pick<Exercise, 'id' | 'name'>): CardioKind {
  const slug = slugOf(e.id);
  if (slug) return TREADMILL.has(slug) ? 'treadmill' : STAIRS.has(slug) ? 'stairs' : MACHINE.has(slug) ? 'machine' : 'free';
  const n = e.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (/tapis|treadmill|marche inclin/.test(n)) return 'treadmill';
  if (/escalier|stair|stepper|stepmill|climber/.test(n)) return 'stairs';
  if (/velo|bike|elliptique|rameur|rower|aviron|skierg|erg\b/.test(n)) return 'machine';
  return 'free';
}

/** Champs utiles d'une machine (V13.0.1 : selon sa famille). */
export function cardioProfile(e: Pick<Exercise, 'id' | 'name' | 'tracksDistance'>): CardioProfile {
  const slug = slugOf(e.id);
  const kind = cardioKind(e);
  const n = e.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const motor = !NO_MOTOR.has(slug);
  const rowing = ROW_PACE.has(slug) || (!slug && /rameur|rower|aviron|skierg/.test(n));
  const running = RUN_PACE.has(slug) || (!slug && /tapis|treadmill|course|marche|run/.test(n));
  const distance = kind === 'treadmill' || kind === 'machine' ? true : kind === 'stairs' ? false : e.tracksDistance;
  return {
    kind,
    distance,
    speed: kind === 'treadmill' && motor,
    incline: kind === 'treadmill' && motor,
    level: kind === 'stairs' || kind === 'machine',
    floors: kind === 'stairs',
    rounds: kind === 'free',
    pace: !distance ? null : rowing ? '500m' : running ? 'km' : null,
  };
}

/**
 * Valeurs d'une première série (V13.0.1) : une machine de cardio démarre vide (durée et
 * distance à saisir, distance du tapis estimée) ; ailleurs, valeurs par défaut de la modalité
 * (100 m pour un sprint, 30 s pour un gainage…).
 */
export function initialSetValues(e: Pick<Exercise, 'id' | 'name' | 'category' | 'trackingMode' | 'tracksDistance'>): SetValues {
  const base = defaultSetValues(e.trackingMode, e.tracksDistance);
  return isCardioExercise(e) && cardioKind(e) !== 'free' ? { ...base, durationSec: 0, distanceMeters: null } : base;
}

/** Distance saisie, sinon estimée par la vitesse du tapis × la durée ; `null` si aucune. */
export function cardioDistance(set: Pick<WorkoutSet, 'durationSec' | 'distanceMeters' | 'cardio'>): { meters: number; estimated: boolean } | null {
  if (set.distanceMeters && set.distanceMeters > 0) return { meters: set.distanceMeters, estimated: false };
  const v = set.cardio?.speedKmh;
  if (v && set.durationSec > 0) return { meters: Math.round((v * 1000 * set.durationSec) / 3600), estimated: true };
  return null;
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

/** « 20 min », « 20 min 30 s », « 45 s » ; chrono au dixième si mesuré. */
export function formatCardioDuration(durationSec: number): string {
  if (!Number.isInteger(durationSec)) return formatChrono(durationSec);
  const m = Math.floor(durationSec / 60);
  const s = durationSec % 60;
  if (m === 0) return `${s} s`;
  return s ? `${m} min ${s} s` : `${m} min`;
}

/** Résumé d'une série de cardio : « 20 min · 1,83 km », « ≈ 1,83 km » si la distance est estimée. */
export function formatCardioSummary(set: Pick<WorkoutSet, 'durationSec' | 'distanceMeters'> & Partial<Pick<WorkoutSet, 'cardio'>>): string {
  const time = formatCardioDuration(set.durationSec);
  const d = cardioDistance({ cardio: undefined, ...set });
  return d ? `${time} · ${d.estimated ? '≈ ' : ''}${formatKm(d.meters)}` : time;
}

/**
 * Ligne d'une série dans le Carnet : cardio « 20 min · ≈ 1,83 km (5,5 km/h · Inclinaison 12 %) »,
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

/** Bornes des mesures de cardio (valeur max, décimales). */
const CARDIO_LIMITS: Readonly<Record<keyof CardioMetrics, readonly [number, number]>> = {
  speedKmh: [40, 1],
  inclinePct: [40, 1],
  level: [50, 0],
  floors: [5000, 0],
  rounds: [10000, 0],
  calories: [5000, 0],
  avgHeartRate: [230, 0],
};

/** Garde seulement les mesures renseignées (> 0), bornées ; `undefined` si aucune. */
export function cleanCardio(c: unknown): CardioMetrics | undefined {
  if (typeof c !== 'object' || c === null) return undefined;
  const v = c as Record<string, unknown>;
  const out: CardioMetrics = {};
  for (const [key, [max, decimals]] of Object.entries(CARDIO_LIMITS) as [keyof CardioMetrics, readonly [number, number]][]) {
    const x = v[key];
    if (typeof x === 'number' && Number.isFinite(x) && x > 0) out[key] = Math.min(max, Number(x.toFixed(decimals)));
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Réglages de la machine repris d'une séance à l'autre (vitesse, inclinaison, niveau) ; jamais les mesures. */
export function cardioSettings(c: CardioMetrics | undefined): CardioMetrics | undefined {
  return cleanCardio({ speedKmh: c?.speedKmh, inclinePct: c?.inclinePct, level: c?.level });
}

/**
 * Détail d'une série de cardio, ex. « 5,5 km/h · Inclinaison 12 % », « Niveau 8 · 42 étages »,
 * « 4:50 /km · 320 kcal · 142 bpm ». Durée et distance restent dans le résumé.
 */
export function formatCardioDetails(set: Pick<WorkoutSet, 'durationSec' | 'distanceMeters' | 'cardio'>, profile: CardioProfile): string {
  const parts: string[] = [];
  const c = set.cardio;
  if (c?.speedKmh) parts.push(`${formatKg(c.speedKmh)} km/h`);
  else {
    const speed = formatSpeedOrPace(set.durationSec, set.distanceMeters, profile);
    if (speed) parts.push(speed);
  }
  if (c?.inclinePct) parts.push(`Inclinaison ${formatKg(c.inclinePct)} %`);
  if (c?.level) parts.push(`Niveau ${c.level}`);
  if (c?.floors) parts.push(`${c.floors} étage${c.floors > 1 ? 's' : ''}`);
  if (c?.rounds) parts.push(`${c.rounds} tour${c.rounds > 1 ? 's' : ''}`);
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
    t.distanceMeters += cardioDistance({ cardio: undefined, ...s })?.meters ?? 0;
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
    const distances = list.map((s) => cardioDistance(s)?.meters ?? 0).filter((d) => d > 0);
    const speeds = list.filter((s) => s.durationSec >= 300).map((s) => speedKmh(s.durationSec, cardioDistance(s)?.meters ?? null)).filter((v): v is number => v !== null);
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
