import { beforeEach, describe, expect, it } from 'vitest';
import {
  db,
  deleteRun,
  exportAll,
  getRoutes,
  getSetsForWorkout,
  getWorkout,
  importAll,
  parseExportPayload,
  saveRun,
  setWorkoutRpe,
  syncSeedExercises,
} from '../db/database';
import { acceptTrackPoint, GPS_FILTER } from '../utils/geo';
import { analyzeTrack, BAND_THRESHOLDS, cleanTrack, sampleSpeedKmh, speedBand, type TrackSample } from '../utils/telemetry';
import { parseStoredPosition } from '../lastPosition';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

const M_PER_DEG_LAT = 111_195;
const T0 = new Date(2026, 10, 27, 8, 0).getTime();

/** Tracé vers le nord : une étape = `meters` parcourus en `seconds`. */
function buildTrack(steps: ReadonlyArray<{ meters: number; seconds: number; gap?: boolean }>): TrackSample[] {
  let lat = 48.85;
  let t = T0;
  const out: TrackSample[] = [{ lat, lng: 2.35, t, speedKmh: 0, accuracy: 5 }];
  for (const s of steps) {
    lat += s.meters / M_PER_DEG_LAT;
    t += s.seconds * 1000;
    out.push({ lat, lng: 2.35, t, speedKmh: (s.meters / s.seconds) * 3.6, accuracy: 5, ...(s.gap ? { gap: true } : {}) });
  }
  return out;
}

const fast = Array.from({ length: 10 }, () => ({ meters: 30, seconds: 10 })); // 10,8 km/h
const stop = Array.from({ length: 3 }, () => ({ meters: 2, seconds: 10 })); // 0,72 km/h

describe('télémétrie de course', () => {
  it('calcule distance, vitesse moyenne et vitesse de pointe lissée', () => {
    const a = analyzeTrack(buildTrack([...fast, ...stop, ...fast]), 230);
    expect(a.distanceMeters).toBeGreaterThanOrEqual(605);
    expect(a.distanceMeters).toBeLessThanOrEqual(607);
    expect(a.durationSec).toBe(230);
    expect(a.avgSpeedKmh).toBe(9.5);
    expect(a.maxSpeedKmh).toBe(10.8);
    expect(a.paceSecPerKm).toBeCloseTo(230 / 0.606, -1);
  });

  it('colore les segments : rapide, rythme moyen, fort ralentissement', () => {
    const a = analyzeTrack(buildTrack([...fast, ...stop, ...fast]), 230);
    expect(a.segments).toHaveLength(23);
    expect(a.segments.slice(0, 9).every((s) => s.band === 'fast')).toBe(true);
    expect(a.segments[9]?.band).toBe('medium'); // transition lissée
    expect(a.segments.slice(10, 13).map((s) => s.band)).toEqual(['slow', 'slow', 'slow']);
    expect(a.segments[13]?.band).toBe('medium');
    expect(a.segments.slice(14).every((s) => s.band === 'fast')).toBe(true);
    expect(a.segments[0]).toMatchObject({ startSec: 0, endSec: 10 });
    expect(a.segments[0]?.from).toEqual([48.85, 2.35]);
  });

  it('repère les ralentissements pour le graphique vitesse / temps', () => {
    const a = analyzeTrack(buildTrack([...fast, ...stop, ...fast]), 230);
    expect(a.slowdowns).toEqual([{ startSec: 100, endSec: 130 }]);
    expect(a.series).toHaveLength(24);
    expect(a.series[0]).toEqual({ tSec: 0, speedKmh: 10.8 });
    expect(a.series[a.series.length - 1]?.tSec).toBe(230);
    // Un ralentissement trop bref n'est pas signalé.
    const brief = analyzeTrack(buildTrack([...fast, { meters: 1, seconds: 3 }, ...fast]));
    expect(brief.slowdowns).toEqual([]);
    expect(BAND_THRESHOLDS.minSlowdownSec).toBe(5);
  });

  it('ignore le trajet fait pendant une pause (point de reprise `gap`)', () => {
    const track = buildTrack([...fast, { meters: 400, seconds: 300, gap: true }, ...fast]);
    const a = analyzeTrack(track);
    expect(a.durationSec).toBe(200); // temps en mouvement, pause exclue
    expect(a.distanceMeters).toBe(600);
    expect(a.slowdowns).toEqual([]);
    expect(a.segments).toHaveLength(20);
    expect(a.segments[10]?.startSec).toBe(100); // la courbe enchaîne sans trou
  });

  it('reste neutre sans données', () => {
    expect(analyzeTrack([])).toMatchObject({ distanceMeters: 0, avgSpeedKmh: 0, maxSpeedKmh: 0, paceSecPerKm: null, segments: [], series: [], slowdowns: [] });
  });

  it('classe une vitesse par rapport à la moyenne de la course', () => {
    expect(speedBand(11, 10)).toBe('fast');
    expect(speedBand(10, 10)).toBe('medium');
    expect(speedBand(6.9, 10)).toBe('slow');
    expect(speedBand(1.5, 1.6)).toBe('slow'); // arrêt, même à faible allure moyenne
  });

  it('prend la vitesse du GPS, sinon la déduit du point précédent', () => {
    const a = { lat: 48.85, lng: 2.35, t: T0 };
    const b = { lat: 48.85 + 30 / M_PER_DEG_LAT, lng: 2.35, t: T0 + 10_000 };
    expect(sampleSpeedKmh(a, b, 3)).toBe(10.8);
    expect(sampleSpeedKmh(a, b, null)).toBe(10.8);
    expect(sampleSpeedKmh(a, b, Number.NaN)).toBe(10.8);
    expect(sampleSpeedKmh(null, b, null)).toBe(0);
  });

  it('écarte les points dont la précision dépasse 30 m', () => {
    expect(GPS_FILTER.maxAccuracyM).toBe(30);
    const p = (accuracy: number) => ({ lat: 48.85, lng: 2.35, t: T0, accuracy });
    expect(acceptTrackPoint(null, p(30))).toBe(true);
    expect(acceptTrackPoint(null, p(31))).toBe(false);
  });

  it('nettoie un tracé importé', () => {
    const cleaned = cleanTrack([
      { lat: 48.1234567, lng: 2.7654321, t: 1000.4, speedKmh: 12.345, accuracy: 4.6 },
      { lat: 200, lng: 2, t: 2000, speedKmh: 10, accuracy: 5 },
      { lat: 48.2, lng: 2.8, t: 3000, speedKmh: 999, accuracy: -3, gap: true },
      'pirate',
    ]);
    expect(cleaned).toEqual([
      { lat: 48.123457, lng: 2.765432, t: 1000, speedKmh: 12.3, accuracy: 5 },
      { lat: 48.2, lng: 2.8, t: 3000, speedKmh: 150, accuracy: 0, gap: true },
    ]);
    expect(cleanTrack([{ lat: 1, lng: 1, t: 1 }])).toBeNull();
    expect(cleanTrack('non')).toBeNull();
  });
});

describe('course enregistrée avec télémétrie', () => {
  const run = (sessionRpe: number | null = null) => ({
    startedAt: T0,
    endedAt: T0 + 240_000,
    durationSec: 230,
    points: buildTrack([...fast, ...stop, ...fast]),
    sessionRpe,
  });

  it('sauvegarde le tracé complet dans IndexedDB et permet la synthèse', async () => {
    await syncSeedExercises();
    const { route, workout } = await saveRun(run());
    const [stored] = await getRoutes();
    expect(stored?.id).toBe(route.id);
    expect(stored?.track).toHaveLength(24);
    expect(stored?.track?.[1]).toMatchObject({ speedKmh: 10.8, accuracy: 5 });
    const analysis = analyzeTrack(stored!.track!, stored!.durationSec);
    expect(analysis.maxSpeedKmh).toBe(10.8);
    expect(analysis.slowdowns).toHaveLength(1);
    expect((await getWorkout(workout.id))?.sessionRpe).toBeNull();
  });

  it('note la sensation après coup et supprime la course partout', async () => {
    await syncSeedExercises();
    const { route, workout } = await saveRun(run());
    await setWorkoutRpe(workout.id, 8);
    expect((await getWorkout(workout.id))?.sessionRpe).toBe(8);
    await setWorkoutRpe(workout.id, 42);
    expect((await getWorkout(workout.id))?.sessionRpe).toBeNull();

    await deleteRun(route.id);
    expect(await getRoutes()).toEqual([]);
    expect(await getWorkout(workout.id)).toBeUndefined();
    expect(await getSetsForWorkout(workout.id)).toEqual([]);
  });

  it('exporte et restaure la télémétrie (format 9)', async () => {
    await syncSeedExercises();
    await saveRun(run(6));
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(19);
    const json = JSON.stringify(exported);
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(parseExportPayload(JSON.parse(json)));
    const [restored] = await getRoutes();
    expect(restored?.track).toEqual(exported.routes[0]?.track);
    expect(restored?.track).toHaveLength(24);
  });
});

describe('dernière position connue', () => {
  it('lit une position valide et rejette le reste', () => {
    expect(parseStoredPosition(JSON.stringify({ lat: 45.76, lng: 4.83, t: 5 }))).toEqual({ lat: 45.76, lng: 4.83, t: 5 });
    expect(parseStoredPosition(JSON.stringify({ lat: 45.76, lng: 4.83 }))).toEqual({ lat: 45.76, lng: 4.83, t: 0 });
    expect(parseStoredPosition(null)).toBeNull();
    expect(parseStoredPosition('{oups')).toBeNull();
    expect(parseStoredPosition(JSON.stringify({ lat: 95, lng: 4 }))).toBeNull();
    expect(parseStoredPosition(JSON.stringify({ lat: '45', lng: 4 }))).toBeNull();
  });
});
