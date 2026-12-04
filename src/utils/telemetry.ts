/**
 * Télémétrie d'une course GPS (V8.1). Fonctions pures, testées : vitesse par segment
 * (lissée), vitesse moyenne et de pointe, tracé coloré selon le rythme, phases de
 * ralentissement pour le graphique vitesse / temps.
 */

import { haversineMeters, paceSecondsPerKm, type LatLng } from './geo';
import { PALETTE } from '../theme';

/** Point GPS validé pendant une course. */
export interface TrackSample {
  lat: number;
  lng: number;
  /** Horodatage ms. */
  t: number;
  /** Vitesse instantanée au point (km/h). */
  speedKmh: number;
  /** Précision annoncée (m). */
  accuracy: number;
  /** Reprise après une pause : le segment qui arrive à ce point n'est pas compté. */
  gap?: boolean;
}

export type SpeedBand = 'fast' | 'medium' | 'slow';

/** Couleurs des bandes, alignées sur les tokens de `index.css` (vert, ambre, rouge). */
export const BAND_COLORS: Readonly<Record<SpeedBand, string>> = {
  fast: PALETTE.green,
  medium: PALETTE.orange,
  slow: PALETTE.red,
};

export const BAND_LABELS: Readonly<Record<SpeedBand, string>> = {
  fast: 'Rapide',
  medium: 'Rythme moyen',
  slow: 'Ralentissement',
};

/** Seuils relatifs à la vitesse moyenne de la course. */
export const BAND_THRESHOLDS = Object.freeze({
  /** ≥ 105 % de la moyenne : phase rapide. */
  fastRatio: 1.05,
  /** < 70 % de la moyenne : fort ralentissement. */
  slowRatio: 0.7,
  /** Sous 2 km/h on est à l'arrêt, quelle que soit la moyenne. */
  stopKmh: 2,
  /** Durée minimale d'un ralentissement signalé sur le graphique (s). */
  minSlowdownSec: 5,
});

export interface TrackSegment {
  from: LatLng;
  to: LatLng;
  /** Début / fin en temps de course (pauses exclues), secondes. */
  startSec: number;
  endSec: number;
  /** Vitesse lissée du segment (km/h). */
  speedKmh: number;
  band: SpeedBand;
}

export interface TrackAnalysis {
  distanceMeters: number;
  /** Temps de course retenu (s) : chrono s'il est fourni, sinon temps en mouvement. */
  durationSec: number;
  avgSpeedKmh: number;
  /** Vitesse de pointe, sur la vitesse lissée (insensible à un point aberrant). */
  maxSpeedKmh: number;
  paceSecPerKm: number | null;
  segments: TrackSegment[];
  /** Courbe vitesse / temps : un point au départ puis un par fin de segment. */
  series: Array<{ tSec: number; speedKmh: number }>;
  /** Phases de fort ralentissement ou d'arrêt (≥ 5 s). */
  slowdowns: Array<{ startSec: number; endSec: number }>;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function speedBand(speedKmh: number, referenceKmh: number): SpeedBand {
  if (speedKmh < BAND_THRESHOLDS.stopKmh || speedKmh < referenceKmh * BAND_THRESHOLDS.slowRatio) return 'slow';
  if (speedKmh >= referenceKmh * BAND_THRESHOLDS.fastRatio) return 'fast';
  return 'medium';
}

/**
 * Analyse un tracé. `durationSec` (chrono, pauses exclues) sert à la vitesse moyenne
 * pour rester cohérent avec l'écran de course ; à défaut, temps en mouvement.
 */
export function analyzeTrack(samples: readonly TrackSample[], durationSec?: number | null): TrackAnalysis {
  interface Raw {
    from: TrackSample;
    to: TrackSample;
    meters: number;
    seconds: number;
  }
  const raw: Raw[] = [];
  for (let i = 1; i < samples.length; i++) {
    const from = samples[i - 1]!;
    const to = samples[i]!;
    if (to.gap) continue;
    const seconds = (to.t - from.t) / 1000;
    if (!(seconds > 0)) continue;
    raw.push({ from, to, meters: haversineMeters([from.lat, from.lng], [to.lat, to.lng]), seconds });
  }

  const distanceMeters = raw.reduce((sum, r) => sum + r.meters, 0);
  const movingSec = raw.reduce((sum, r) => sum + r.seconds, 0);
  const total = durationSec && durationSec > 0 ? durationSec : movingSec;
  const avgSpeedKmh = total > 0 ? (distanceMeters / total) * 3.6 : 0;

  // Lissage : moyenne pondérée par le temps sur le segment et ses voisins immédiats.
  const smoothed = raw.map((_, i) => {
    let meters = 0;
    let seconds = 0;
    for (let j = Math.max(0, i - 1); j <= Math.min(raw.length - 1, i + 1); j++) {
      meters += raw[j]!.meters;
      seconds += raw[j]!.seconds;
    }
    return seconds > 0 ? (meters / seconds) * 3.6 : 0;
  });

  let clock = 0;
  const segments: TrackSegment[] = raw.map((r, i) => {
    const startSec = clock;
    clock += r.seconds;
    const speed = round1(smoothed[i]!);
    return {
      from: [r.from.lat, r.from.lng],
      to: [r.to.lat, r.to.lng],
      startSec: round1(startSec),
      endSec: round1(clock),
      speedKmh: speed,
      band: speedBand(speed, avgSpeedKmh),
    };
  });

  const slowdowns: TrackAnalysis['slowdowns'] = [];
  for (const segment of segments) {
    if (segment.band !== 'slow') continue;
    const last = slowdowns[slowdowns.length - 1];
    if (last && Math.abs(last.endSec - segment.startSec) < 0.05) last.endSec = segment.endSec;
    else slowdowns.push({ startSec: segment.startSec, endSec: segment.endSec });
  }

  return {
    distanceMeters: Math.round(distanceMeters),
    durationSec: Math.round(total),
    avgSpeedKmh: round1(avgSpeedKmh),
    maxSpeedKmh: round1(Math.max(0, ...smoothed)),
    paceSecPerKm: paceSecondsPerKm(distanceMeters, total),
    segments,
    series: segments.length ? [{ tSec: 0, speedKmh: segments[0]!.speedKmh }, ...segments.map((s) => ({ tSec: s.endSec, speedKmh: s.speedKmh }))] : [],
    slowdowns: slowdowns.filter((s) => s.endSec - s.startSec >= BAND_THRESHOLDS.minSlowdownSec),
  };
}

/** Vitesse d'un nouveau point : celle du GPS si fournie, sinon déduite du point précédent. */
export function sampleSpeedKmh(previous: Pick<TrackSample, 'lat' | 'lng' | 't'> | null, next: Pick<TrackSample, 'lat' | 'lng' | 't'>, gpsSpeedMs: number | null): number {
  if (gpsSpeedMs !== null && Number.isFinite(gpsSpeedMs) && gpsSpeedMs >= 0) return round1(gpsSpeedMs * 3.6);
  if (!previous) return 0;
  const seconds = (next.t - previous.t) / 1000;
  return seconds > 0 ? round1((haversineMeters([previous.lat, previous.lng], [next.lat, next.lng]) / seconds) * 3.6) : 0;
}

/** Nettoie un tracé importé ou enregistré (valeurs bornées, arrondies). */
export function cleanTrack(value: unknown): TrackSample[] | null {
  if (!Array.isArray(value)) return null;
  const out: TrackSample[] = [];
  for (const v of value) {
    if (typeof v !== 'object' || v === null) continue;
    const s = v as Record<string, unknown>;
    const { lat, lng, t, speedKmh, accuracy } = s;
    if (typeof lat !== 'number' || typeof lng !== 'number' || typeof t !== 'number') continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(t) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const sample: TrackSample = {
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      t: Math.round(t),
      speedKmh: typeof speedKmh === 'number' && Number.isFinite(speedKmh) ? Math.min(150, Math.max(0, round1(speedKmh))) : 0,
      accuracy: typeof accuracy === 'number' && Number.isFinite(accuracy) ? Math.max(0, Math.round(accuracy)) : 0,
    };
    if (s.gap === true) sample.gap = true;
    out.push(sample);
  }
  return out.length >= 2 ? out : null;
}
