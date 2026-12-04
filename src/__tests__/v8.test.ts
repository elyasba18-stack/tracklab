import { beforeEach, describe, expect, it } from 'vitest';
import {
  addExercise,
  addSet,
  db,
  deleteRoute,
  deleteWorkout,
  exportAll,
  finishWorkout,
  getCompletedSetsForExercise,
  getExercisePrefs,
  getMuscleFatigue,
  getRoutes,
  getSetsForWorkout,
  getSettings,
  getWorkoutDraft,
  importAll,
  logPastWorkout,
  parseExportPayload,
  saveExercisePref,
  saveRoute,
  saveRun,
  saveSettings,
  startWorkout,
  syncSeedExercises,
  updatePastWorkout,
  updateSet,
} from '../db/database';
import { platesPerSide, BARS, PLATES_KG } from '../utils/plates';
import {
  acceptTrackPoint,
  formatPace,
  formatRouteDistance,
  haversineMeters,
  pathDistance,
  paceSecondsPerKm,
  runSummaries,
  speedKmh,
  type TrackPoint,
} from '../utils/geo';
import { cycleStatus, effectiveRestSec, startOfWeek, weeklyStats } from '../utils/cycle';
import { computePersonalRecords } from '../utils/progression';
import type { SetDraft } from '../types/workout';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

const sd = (overrides: Partial<SetDraft>): SetDraft => ({
  weightKg: 0,
  addedWeightKg: 0,
  reps: 0,
  durationSec: 0,
  distanceMeters: null,
  rpe: null,
  ...overrides,
});

// ───────────────────────────── Calculateur de disques ─────────────────────────────

describe('calculateur de disques', () => {
  it('propose les barres 20 / 15 / EZ 10 et les disques 20 → 1,25 kg', () => {
    expect(BARS.map((b) => b.kg)).toEqual([20, 15, 10]);
    expect([...PLATES_KG]).toEqual([20, 15, 10, 5, 2.5, 1.25]);
  });

  it('donne les disques par côté, du plus lourd au plus léger', () => {
    expect(platesPerSide(100, 20)).toMatchObject({ perSide: [20, 20], achievedKg: 100, remainderKg: 0, belowBar: false });
    expect(platesPerSide(62.5, 20).perSide).toEqual([20, 1.25]);
    expect(platesPerSide(57.5, 10).perSide).toEqual([20, 2.5, 1.25]);
    expect(platesPerSide(85, 15).perSide).toEqual([20, 15]);
    expect(platesPerSide(142.5, 20).perSide).toEqual([20, 20, 20, 1.25]);
  });

  it('signale la barre seule, une charge trop faible et un reste impossible', () => {
    expect(platesPerSide(20, 20)).toEqual({ perSide: [], achievedKg: 20, remainderKg: 0, belowBar: false });
    expect(platesPerSide(15, 20)).toMatchObject({ perSide: [], belowBar: true });
    // 21 kg : 0,5 kg par côté, impossible avec un plus petit disque de 1,25 kg.
    expect(platesPerSide(21, 20)).toEqual({ perSide: [], achievedKg: 20, remainderKg: 1, belowBar: false });
    expect(platesPerSide(61, 20)).toMatchObject({ perSide: [20], achievedKg: 60, remainderKg: 1 });
  });
});

// ───────────────────────────── Géographie & GPS ─────────────────────────────

describe('distance des parcours', () => {
  it('calcule une distance orthodromique fiable (haversine)', () => {
    // 1° de latitude ≈ 111,2 km.
    expect(haversineMeters([48, 2], [49, 2])).toBeCloseTo(111_195, -2);
    expect(haversineMeters([48.8566, 2.3522], [48.8566, 2.3522])).toBe(0);
    // Paris – Lyon ≈ 391,5 km à vol d'oiseau.
    expect(haversineMeters([48.8566, 2.3522], [45.764, 4.8357]) / 1000).toBeCloseTo(391.5, 0);
  });

  it('additionne les segments d’un tracé posé à la main', () => {
    const a = [48.85, 2.35] as const;
    const b = [48.851, 2.35] as const;
    const c = [48.851, 2.352] as const;
    expect(pathDistance([a, b, c])).toBeCloseTo(haversineMeters(a, b) + haversineMeters(b, c), 6);
    expect(pathDistance([a])).toBe(0);
    expect(pathDistance([])).toBe(0);
  });

  it('filtre le bruit GPS : précision, tremblement, sauts impossibles', () => {
    const p = (lat: number, t: number, accuracy = 8): TrackPoint => ({ lat, lng: 2.35, t, accuracy });
    expect(acceptTrackPoint(null, p(48.85, 0))).toBe(true);
    expect(acceptTrackPoint(null, p(48.85, 0, 50))).toBe(false); // trop imprécis
    expect(acceptTrackPoint(p(48.85, 0), p(48.85001, 1000))).toBe(false); // ~1 m : tremblement
    expect(acceptTrackPoint(p(48.85, 0), p(48.85005, 2000))).toBe(true); // ~5,6 m en 2 s
    expect(acceptTrackPoint(p(48.85, 0), p(48.851, 1000))).toBe(false); // 111 m en 1 s
  });

  it('calcule allure et vitesse, et les formate', () => {
    expect(paceSecondsPerKm(5000, 1500)).toBe(300);
    expect(paceSecondsPerKm(30, 10)).toBeNull();
    expect(speedKmh(5000, 1500)).toBeCloseTo(12, 6);
    expect(formatPace(312)).toBe(`5'12"`);
    expect(formatPace(null)).toBe(`–'––"`);
    expect(formatRouteDistance(850)).toBe('850 m');
    expect(formatRouteDistance(2437).replace(/\s/g, ' ')).toBe('2,44 km');
    const runs = runSummaries([
      { date: 2, distanceMeters: 5000, durationSec: 1500 },
      { date: 1, distanceMeters: 3000, durationSec: 1080 },
      { date: 3, distanceMeters: 20, durationSec: 10 },
      { date: 4, distanceMeters: null, durationSec: 60 },
    ]);
    expect(runs.map((r) => r.date)).toEqual([1, 2]);
    expect(runs[0]?.paceSecPerKm).toBe(360);
  });
});

describe('parcours et courses en base', () => {
  it('enregistre un tracé en recalculant sa distance, puis le supprime', async () => {
    const points = [
      [48.85, 2.35],
      [48.851, 2.35],
      [48.851, 2.352],
    ] as const;
    const route = await saveRoute('  Boucle du parc ', points);
    expect(route).toMatchObject({ name: 'Boucle du parc', kind: 'drawn', workoutId: null, durationSec: null, track: null });
    expect(route.distanceMeters).toBe(Math.round(pathDistance(points)));
    expect((await getRoutes()).map((r) => r.id)).toEqual([route.id]);
    await expect(saveRoute('Seul', [[48.85, 2.35]])).rejects.toThrow(/deux points/);
    await expect(saveRoute('Invalide', [[48.85, 2.35], [200, 2]])).rejects.toThrow(/deux points/);
    await deleteRoute(route.id);
    expect(await getRoutes()).toEqual([]);
  });

  it('enregistre une course GPS dans le Carnet et les records chronos', async () => {
    await syncSeedExercises();
    const t0 = new Date(2026, 10, 20, 8, 0).getTime();
    const points: TrackPoint[] = Array.from({ length: 11 }, (_, i) => ({ lat: 48.85 + i * 0.0009, lng: 2.35, t: t0 + i * 30_000, accuracy: 6 }));
    const expected = Math.round(pathDistance(points.map((p) => [p.lat, p.lng] as const)));
    const { workout, route } = await saveRun({ startedAt: t0, endedAt: t0 + 330_000, durationSec: 300, points, sessionRpe: 7 });

    expect(workout.title).toMatch(/^Course · 1,00 km$/);
    expect(workout.sessionRpe).toBe(7);
    expect(route).toMatchObject({ kind: 'recorded', workoutId: workout.id, durationSec: 300, distanceMeters: expected });
    const sets = await getSetsForWorkout(workout.id);
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({ exerciseId: 'seed-run', durationSec: 300, distanceMeters: expected, completed: true });

    const records = computePersonalRecords(await getCompletedSetsForExercise('seed-run'), 'timed');
    expect(records.find((r) => r.kind === 'bestTime')).toMatchObject({ value: 300, distanceMeters: expected });

    await expect(saveRun({ startedAt: t0, endedAt: t0, durationSec: 0, points, sessionRpe: null })).rejects.toThrow(/trop courte/);
  });
});

// ───────────────────────────── Cycle & repos ─────────────────────────────

describe('cycle d’entraînement et repos', () => {
  it('donne la semaine en cours du cycle', () => {
    const cycle = { startDate: '2026-11-02', weeks: 6, phase: 'force' as const };
    expect(cycleStatus(cycle, new Date(2026, 10, 2, 9).getTime())).toMatchObject({ week: 1, weeks: 6, finished: false, upcoming: false });
    expect(cycleStatus(cycle, new Date(2026, 10, 18).getTime()).week).toBe(3);
    expect(cycleStatus(cycle, new Date(2026, 11, 20).getTime())).toMatchObject({ week: 6, finished: true });
    expect(cycleStatus(cycle, new Date(2026, 9, 30).getTime())).toMatchObject({ week: 1, upcoming: true });
  });

  it('fait le bilan de la semaine (lundi → maintenant) contre la précédente', () => {
    const now = new Date(2026, 10, 27, 12).getTime(); // vendredi
    expect(new Date(startOfWeek(now)).getDay()).toBe(1);
    const stats = weeklyStats(
      [
        { startedAt: new Date(2026, 10, 24, 18).getTime(), volumeKg: 3000 },
        { startedAt: new Date(2026, 10, 26, 18).getTime(), volumeKg: 3000 },
        { startedAt: new Date(2026, 10, 18, 18).getTime(), volumeKg: 5000 },
        { startedAt: new Date(2026, 10, 1, 18).getTime(), volumeKg: 9000 },
      ],
      now,
    );
    expect(stats).toEqual({ sessions: 2, volumeKg: 6000, previousSessions: 1, previousVolumeKg: 5000, volumeChangePct: 20 });
    expect(weeklyStats([], now).volumeChangePct).toBeNull();
  });

  it('priorise le repos : exercice > modèle > réglage global', () => {
    expect(effectiveRestSec(150, 90, 120)).toBe(150);
    expect(effectiveRestSec(null, 90, 120)).toBe(90);
    expect(effectiveRestSec(undefined, 0, 120)).toBe(0); // circuit : repos nul du modèle respecté
    expect(effectiveRestSec(null, null, 120)).toBe(120);
  });

  it('enregistre et borne le cycle dans les réglages', async () => {
    await saveSettings({ ...(await getSettings()), cycle: { startDate: '2026-11-02', weeks: 8, phase: 'volume' } });
    expect((await getSettings()).cycle).toEqual({ startDate: '2026-11-02', weeks: 8, phase: 'volume' });
    await saveSettings({ ...(await getSettings()), cycle: { startDate: 'hier', weeks: 8, phase: 'volume' } as never });
    expect((await getSettings()).cycle).toBeNull();
  });

  it('garde une note technique et un repos par exercice', async () => {
    await saveExercisePref('seed-bench-press', { note: '  Banc cran 4 ' });
    await saveExercisePref('seed-bench-press', { restSec: 150 });
    expect((await getExercisePrefs()).get('seed-bench-press')).toMatchObject({ note: 'Banc cran 4', restSec: 150 });
    await saveExercisePref('seed-bench-press', { restSec: null });
    expect((await getExercisePrefs()).get('seed-bench-press')).toMatchObject({ note: 'Banc cran 4', restSec: null });
  });
});

// ───────────────────────────── Exercice personnalisé ─────────────────────────────

describe('création d’exercice terrain', () => {
  it('crée un exercice avec lieu et muscles, relié à la carte de fatigue', async () => {
    await syncSeedExercises();
    const custom = await addExercise({
      name: '  Fentes bulgares ',
      category: 'free-weight',
      muscles: ['glutes', 'quads', 'glutes'],
      trackingMode: 'weighted',
      environment: 'outdoor',
    });
    expect(custom).toMatchObject({ name: 'Fentes bulgares', environment: 'outdoor', isCustom: true, trackingMode: 'weighted' });
    expect(custom.muscles).toEqual(['glutes', 'quads']); // 1er = principal, doublon retiré
    expect(await db.exercises.get(custom.id)).toEqual(custom);

    const now = Date.now();
    await logPastWorkout({
      startedAt: now - 2 * 3_600_000,
      title: null,
      templateId: null,
      entries: [{ exerciseId: custom.id, sets: [sd({ weightKg: 30, reps: 10 }), sd({ weightKg: 30, reps: 10 })] }],
    });
    const fatigue = await getMuscleFatigue(now);
    expect(fatigue.glutes.percent).toBeGreaterThan(0);
    expect(fatigue.glutes.percent).toBeGreaterThanOrEqual(fatigue.quads.percent);
    expect(fatigue.glutes.lastExerciseId).toBe(custom.id);
    expect(fatigue.chest_mid.percent).toBe(0);
  });

  it('prend le lieu par défaut de la catégorie et refuse un nom vide', async () => {
    const pdc = await addExercise({ name: 'Pompes diamant', category: 'bodyweight', muscles: ['triceps_lateral'], trackingMode: 'bodyweight' });
    expect(pdc.environment).toBe('home');
    await expect(addExercise({ name: '   ', category: 'bodyweight', muscles: [], trackingMode: 'bodyweight' })).rejects.toThrow();
  });
});

// ───────────────────────────── Édition du Carnet ─────────────────────────────

describe('édition du Carnet', () => {
  it('modifie une série, en ajoute, en supprime ; les PR se recalculent', async () => {
    await syncSeedExercises();
    const startedAt = new Date(2026, 10, 20, 18).getTime();
    const logged = await logPastWorkout({
      startedAt,
      title: 'Push',
      templateId: null,
      sessionRpe: 6,
      entries: [{ exerciseId: 'seed-bench-press', sets: [sd({ weightKg: 80, reps: 8 }), sd({ weightKg: 100, reps: 5 })] }],
    });
    const prBefore = computePersonalRecords(await getCompletedSetsForExercise('seed-bench-press'), 'weighted');
    expect(prBefore.find((r) => r.kind === 'maxWeight')?.value).toBe(100);

    const draft = (await getWorkoutDraft(logged.id))!;
    expect(draft.entries[0]?.sets.map((s) => s.weightKg)).toEqual([80, 100]);
    expect(draft.sessionRpe).toBe(6);

    // 80 → 85 kg, série à 100 kg supprimée (erreur de saisie), tractions lestées ajoutées.
    const updated = await updatePastWorkout(logged.id, {
      ...draft,
      sessionRpe: 8,
      entries: [
        { exerciseId: 'seed-bench-press', sets: [sd({ weightKg: 85, reps: 8, rpe: 8 })] },
        { exerciseId: 'seed-pull-up', sets: [sd({ addedWeightKg: 10, reps: 6 })] },
      ],
    });
    expect(updated.id).toBe(logged.id);
    expect(updated.sessionRpe).toBe(8);
    expect(await db.workouts.count()).toBe(1);

    const sets = await getSetsForWorkout(logged.id);
    expect(sets.map((s) => [s.exerciseId, s.weightKg, s.addedWeightKg, s.reps])).toEqual([
      ['seed-bench-press', 85, 0, 8],
      ['seed-pull-up', 0, 10, 6],
    ]);
    expect(sets.every((s) => s.completed)).toBe(true);
    const prAfter = computePersonalRecords(await getCompletedSetsForExercise('seed-bench-press'), 'weighted');
    expect(prAfter.find((r) => r.kind === 'maxWeight')?.value).toBe(85);

    // Effacer le RPE de séance est possible.
    const cleared = await updatePastWorkout(logged.id, { ...(await getWorkoutDraft(logged.id))!, sessionRpe: null });
    expect(cleared.sessionRpe).toBeNull();
  });

  it('modifie un temps et refuse une séance en cours ou vide', async () => {
    await syncSeedExercises();
    const logged = await logPastWorkout({
      startedAt: new Date(2026, 10, 21, 9).getTime(),
      title: null,
      templateId: null,
      entries: [{ exerciseId: 'seed-sprint', sets: [sd({ durationSec: 14.2, distanceMeters: 100 })] }],
    });
    const draft = (await getWorkoutDraft(logged.id))!;
    await updatePastWorkout(logged.id, { ...draft, entries: [{ exerciseId: 'seed-sprint', sets: [sd({ durationSec: 13.6, distanceMeters: 100 })] }] });
    expect((await getSetsForWorkout(logged.id))[0]).toMatchObject({ durationSec: 13.6, distanceMeters: 100 });
    await expect(updatePastWorkout(logged.id, { ...draft, entries: [] })).rejects.toThrow(/au moins une série/);

    const active = await startWorkout();
    await expect(updatePastWorkout(active.id, draft)).rejects.toThrow(/en cours/);
    const set = await addSet(active.id, 'seed-bench-press', { weightKg: 60, reps: 10 });
    await updateSet(set.id, { completed: true });
    expect(await finishWorkout(active.id, 7)).toBe('saved');
    expect((await db.workouts.get(active.id))?.sessionRpe).toBe(7);
  });

  it('supprime une séance et ses séries : PR et fatigue repartent de zéro', async () => {
    await syncSeedExercises();
    const now = Date.now();
    const logged = await logPastWorkout({
      startedAt: now - 3_600_000,
      title: null,
      templateId: null,
      entries: [{ exerciseId: 'seed-bench-press', sets: [sd({ weightKg: 90, reps: 5 })] }],
    });
    expect((await getMuscleFatigue(now)).chest_mid.percent).toBeGreaterThan(0);
    await deleteWorkout(logged.id);
    expect(await getSetsForWorkout(logged.id)).toEqual([]);
    expect(computePersonalRecords(await getCompletedSetsForExercise('seed-bench-press'), 'weighted')).toEqual([]);
    expect((await getMuscleFatigue(now)).chest_mid.percent).toBe(0);
  });
});

// ───────────────────────────── Sauvegarde v8 & réseau ─────────────────────────────

describe('sauvegarde format 8', () => {
  it('exporte et restaure parcours, préférences et RPE de séance', async () => {
    await syncSeedExercises();
    await saveRoute('Boucle', [
      [48.85, 2.35],
      [48.86, 2.36],
    ]);
    await saveExercisePref('seed-back-squat', { note: 'Pieds à 30°', restSec: 180 });
    await logPastWorkout({
      startedAt: new Date(2026, 10, 22, 10).getTime(),
      title: null,
      templateId: null,
      sessionRpe: 9,
      entries: [{ exerciseId: 'seed-back-squat', sets: [sd({ weightKg: 100, reps: 5 })] }],
    });
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(19);
    expect(exported.routes).toHaveLength(1);
    expect(exported.exercisePrefs).toHaveLength(1);
    const json = JSON.stringify(exported);

    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(parseExportPayload(JSON.parse(json)));
    const restored = await exportAll();
    expect(restored.routes).toEqual(exported.routes);
    expect(restored.exercisePrefs).toEqual(exported.exercisePrefs);
    expect(restored.workouts.map((w) => w.sessionRpe)).toEqual([9]);
  });
});

describe('réseau V8', () => {
  it('seules les tuiles de carte (mapConfig) et l’API Gemini sont des hôtes distants', () => {
    const app = import.meta.glob(['../**/*.{ts,tsx}', '!../__tests__/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const MAP_HOSTS = new Set(['tile.openstreetmap.org', 'basemaps.cartocdn.com', 'www.openstreetmap.org', 'carto.com']);
    for (const [file, raw] of Object.entries(app)) {
      if (file.endsWith('copilot/gemini-parser.ts')) continue;
      // Commentaires retirés : seules les URL réellement utilisées comptent.
      const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
      const hosts = [...code.matchAll(/https:\/\/([^/`'"$\s;)]+)/g)].map((m) => m[1]!);
      for (const host of hosts) {
        if (file.endsWith('/mapConfig.ts')) expect(MAP_HOSTS.has(host), `${file} : hôte ${host}`).toBe(true);
        else expect.fail(`${file} : hôte distant inattendu ${host}`);
      }
    }
    const config = Object.entries(app).find(([file]) => file.endsWith('/mapConfig.ts'))![1];
    expect(config).toContain("'https://tile.openstreetmap.org/{z}/{x}/{y}.png'");
    expect(config).toContain("'https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png'");
    // La clé CARTO vit seulement dans le localStorage, jamais dans IndexedDB.
    expect(config).not.toMatch(/database|dexie/);
  });

  it('choisit CARTO avec une clé, sinon OpenStreetMap assombri, avec attribution', async () => {
    const { tileSource } = await import('../mapConfig');
    expect(tileSource(null)).toMatchObject({ url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', filtered: true });
    expect(tileSource(null).attribution).toMatch(/OpenStreetMap/);
    const carto = tileSource('abc 123');
    expect(carto.url).toBe('https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=abc%20123');
    expect(carto.attribution).toMatch(/OpenStreetMap[\s\S]*CARTO/);
    expect(carto.filtered).toBe(false);
  });
});
