/**
 * Calculs géographiques du Parcours (V8). Fonctions pures, testées : distance d'un
 * tracé posé à la main ou enregistré au GPS, filtrage du bruit GPS, allure et vitesse.
 */

export type LatLng = readonly [lat: number, lng: number];

export interface TrackPoint {
  lat: number;
  lng: number;
  /** Horodatage ms. */
  t: number;
  /** Précision annoncée par le GPS, en mètres. */
  accuracy: number;
}

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Distance orthodromique (formule de haversine), en mètres. */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Longueur d'un tracé (somme des segments), en mètres. */
export function pathDistance(points: readonly LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineMeters(points[i - 1]!, points[i]!);
  return total;
}

/** Seuils de filtrage du GPS. */
export const GPS_FILTER = Object.freeze({
  /** Point ignoré si la précision annoncée est pire que ceci (m). */
  maxAccuracyM: 30,
  /** Déplacement minimal pour retenir un point (anti-tremblement, m). */
  minStepM: 3,
  /** Vitesse au-delà de laquelle un saut est une erreur GPS (m/s ≈ 43 km/h). */
  maxSpeedMs: 12,
});

/**
 * Faut-il ajouter `next` au tracé ? Écarte les points imprécis, le tremblement à
 * l'arrêt et les sauts physiquement impossibles.
 */
export function acceptTrackPoint(previous: TrackPoint | null, next: TrackPoint): boolean {
  if (!(next.accuracy <= GPS_FILTER.maxAccuracyM)) return false;
  if (!previous) return true;
  const step = haversineMeters([previous.lat, previous.lng], [next.lat, next.lng]);
  if (step < GPS_FILTER.minStepM) return false;
  const seconds = (next.t - previous.t) / 1000;
  return seconds > 0 && step / seconds <= GPS_FILTER.maxSpeedMs;
}

/** Allure en secondes par kilomètre, `null` si la distance est trop courte pour être fiable. */
export function paceSecondsPerKm(distanceMeters: number, durationSec: number): number | null {
  if (distanceMeters < 50 || durationSec <= 0) return null;
  return durationSec / (distanceMeters / 1000);
}

/** Vitesse moyenne en km/h. */
export function speedKmh(distanceMeters: number, durationSec: number): number {
  return durationSec > 0 ? distanceMeters / 1000 / (durationSec / 3600) : 0;
}

/** `312` → `5'12"/km`. */
export function formatPace(secondsPerKm: number | null): string {
  if (secondsPerKm === null || !Number.isFinite(secondsPerKm)) return `–'––"`;
  const total = Math.round(secondsPerKm);
  return `${Math.floor(total / 60)}'${String(total % 60).padStart(2, '0')}"`;
}

const km = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** `850` → `850 m`, `2437` → `2,44 km`. */
export function formatRouteDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters)} m` : `${km.format(meters / 1000)} km`;
}

export interface RunSummary {
  date: number;
  distanceMeters: number;
  durationSec: number;
  paceSecPerKm: number;
  speedKmh: number;
}

/**
 * Courses exploitables (≥ 50 m, durée > 0), triées par date : base des records
 * d'allure et de la tendance de vitesse (Progression, V8).
 */
export function runSummaries(
  runs: ReadonlyArray<{ date: number; distanceMeters: number | null; durationSec: number }>,
): RunSummary[] {
  const out: RunSummary[] = [];
  for (const r of runs) {
    const d = r.distanceMeters ?? 0;
    const pace = paceSecondsPerKm(d, r.durationSec);
    if (pace === null || r.durationSec <= 0) continue;
    out.push({ date: r.date, distanceMeters: d, durationSec: r.durationSec, paceSecPerKm: pace, speedKmh: speedKmh(d, r.durationSec) });
  }
  return out.sort((a, b) => a.date - b.date);
}

/** Fix « verrouillé » (satellite) : précision annoncée ≤ 50 m (V8.2.1). */
export const GPS_LOCK_ACCURACY_M = 50;

/**
 * Faut-il remplacer la position affichée par ce nouveau fix ? Oui s'il est verrouillé
 * (≤ 50 m) ou plus précis que le meilleur de la session ; un fix Wi-Fi / antenne
 * imprécis n'écrase jamais une meilleure position.
 */
export function shouldAcceptFix(bestAccuracy: number | null, accuracy: number): boolean {
  if (!Number.isFinite(accuracy) || accuracy < 0) return false;
  return accuracy <= GPS_LOCK_ACCURACY_M || bestAccuracy === null || accuracy < bestAccuracy;
}

/** Indicateur discret : `GPS ±8 m` (verrouillé) ou `Calibrage GPS (±1200 m)…`. */
export function gpsStatus(accuracy: number | null): { locked: boolean; text: string } {
  if (accuracy === null || !Number.isFinite(accuracy)) return { locked: false, text: 'Recherche GPS…' };
  const meters = Math.round(accuracy);
  return accuracy <= GPS_LOCK_ACCURACY_M ? { locked: true, text: `GPS ±${meters} m` } : { locked: false, text: `Calibrage GPS (±${meters} m)…` };
}
