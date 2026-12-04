/**
 * V12.2 : cardio en salle dans la séance (durée, distance, inclinaison, niveau, calories,
 * fréquence cardiaque), noms anglais des exercices, audit (échauffement conservé à la
 * modification d'une séance du Carnet).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addSet,
  db,
  exportAll,
  getCardioSets,
  getExercises,
  getFinishedWorkouts,
  getSetsForWorkout,
  getWorkoutDraft,
  importAll,
  importCsvSessions,
  logPastWorkout,
  startWorkout,
  syncSeedExercises,
  updatePastWorkout,
  updateSet,
} from '../db/database';
import { SEED_EXERCISES, UNKNOWN_ALIAS_KEYS } from '../db/seed';
import { exportReportPdf, exportWorkoutsCsv } from '../db/exports';
import { parseSetsCsv } from '../utils/csvImport';
import { analyzeCsvText, analyzePdfItems } from '../utils/universalImporter';
import { readPdfTextItems, type PdfJsLike } from '../utils/pdfText';
import { searchExercises } from '../utils/exerciseSearch';
import {
  cardioProfile,
  cardioTotals,
  cardioWeek,
  cleanCardio,
  formatCardioDetails,
  formatCardioSummary,
  formatSetLine,
  formatSpeedOrPace,
  machineSummaries,
  startOfWeek,
} from '../utils/cardio';
import { prefillFromLastSession } from '../utils/sessionAids';
import { totalVolume } from '../utils/metrics';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

const draft = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });
const ex = (slug: string) => SEED_EXERCISES.find((e) => e.id === `seed-${slug}`)!;
const names = (q: string) => searchExercises(SEED_EXERCISES, q).map((e) => e.name);

describe('machines de cardio (v12.2)', () => {
  it('appareils standards présents, cardio chronométré', () => {
    for (const slug of ['treadmill', 'incline-walk', 'elliptical', 'stair-climber', 'stair-mill', 'climber', 'rower', 'bike', 'recumbent-bike', 'spin-bike', 'assault-bike', 'skierg', 'jump-rope']) {
      expect(ex(slug), slug).toBeDefined();
      expect(ex(slug).category).toBe('cardio');
      expect(ex(slug).trackingMode).toBe('timed');
    }
    expect(ex('elliptical').tracksDistance).toBe(true);
  });

  it('profil : inclinaison sur le tapis, niveau sur vélo / rameur, allure au km ou aux 500 m', () => {
    expect(cardioProfile(ex('treadmill'))).toMatchObject({ kind: 'treadmill', distance: true, incline: true, speed: true, level: false, pace: 'km' });
    expect(cardioProfile(ex('rower'))).toMatchObject({ level: true, pace: '500m', incline: false });
    expect(cardioProfile(ex('bike'))).toMatchObject({ level: true, pace: null });
    expect(cardioProfile(ex('stair-climber'))).toMatchObject({ distance: false, level: true });
    // Exercice personnel : déduit du nom.
    expect(cardioProfile({ id: 'perso', name: 'Tapis Technogym', tracksDistance: true })).toMatchObject({ incline: true, pace: 'km' });
  });

  it('vitesse, allure et détail', () => {
    expect(formatSpeedOrPace(1800, 5000, cardioProfile(ex('bike')))).toBe('10 km/h');
    expect(formatSpeedOrPace(1800, 6000, cardioProfile(ex('treadmill')))).toBe('5:00 /km');
    expect(formatSpeedOrPace(480, 2000, cardioProfile(ex('rower')))).toBe('2:00 /500 m');
    const set = { durationSec: 1800, distanceMeters: 5230, cardio: { inclinePct: 6, calories: 320, avgHeartRate: 142 } };
    expect(formatCardioSummary(set)).toBe('30 min · 5,23 km');
    expect(formatCardioDetails(set, cardioProfile(ex('treadmill')))).toBe('5:44 /km · Inclinaison 6 % · 320 kcal · 142 bpm');
    expect(formatSetLine({ ...set, weightKg: 0, addedWeightKg: 0, reps: 0 }, ex('treadmill'))).toBe('30 min · 5,23 km (5:44 /km · Inclinaison 6 % · 320 kcal · 142 bpm)');
    expect(formatSetLine({ weightKg: 80, addedWeightKg: 0, reps: 8, durationSec: 0, distanceMeters: null }, ex('bench-press'))).toBe('80 kg × 8');
  });

  it('mesures nettoyées et bornées ; aucune → champ absent', () => {
    expect(cleanCardio({ inclinePct: 6.25, level: 8.4, calories: 0, avgHeartRate: 999, autre: 3 })).toEqual({ inclinePct: 6.3, level: 8, avgHeartRate: 230 });
    expect(cleanCardio({ calories: 0 })).toBeUndefined();
    expect(cleanCardio('x')).toBeUndefined();
  });
});

describe('cardio dans une séance (v12.2)', () => {
  it('plusieurs blocs enregistrés, réglages repris, temps cardio hors volume total', async () => {
    const w = await startWorkout();
    const a = await addSet(w.id, 'seed-treadmill', { durationSec: 600, distanceMeters: 1500 });
    await updateSet(a.id, { completed: true, cardio: { inclinePct: 8, calories: 90 } });
    const b = await addSet(w.id, 'seed-rower', { durationSec: 480, distanceMeters: 2000, cardio: { level: 6 } });
    await updateSet(b.id, { completed: true });
    const sets = await getSetsForWorkout(w.id);
    expect(sets.find((s) => s.id === a.id)!.cardio).toEqual({ inclinePct: 8, calories: 90 });
    expect(sets.find((s) => s.id === b.id)!.cardio).toEqual({ level: 6 });
    expect(cardioTotals(sets)).toEqual({ durationSec: 1080, distanceMeters: 3500, calories: 90, count: 2 });
    expect(totalVolume(sets, { modeOf: () => 'timed', bodyweightKg: 75 })).toBe(0);
    // Effacer toutes les mesures retire le champ.
    await updateSet(a.id, { cardio: { inclinePct: 0, calories: 0 } });
    expect((await db.sets.get(a.id))!.cardio).toBeUndefined();
    // Prochaine fois : réglages repris (niveau), jamais les mesures (calories, fréquence cardiaque).
    expect(prefillFromLastSession([{ ...sets.find((s) => s.id === b.id)!, cardio: { level: 6, calories: 120 } }], 'timed')).toMatchObject({ durationSec: 480, distanceMeters: 2000, cardio: { level: 6 } });
  });

  it('bilan de la semaine et résumé par machine', async () => {
    const now = new Date(2026, 11, 3, 12).getTime(); // jeudi
    const monday = startOfWeek(now);
    expect(new Date(monday).getDay()).toBe(1);
    const sets = [
      { exerciseId: 'seed-treadmill', completed: true, durationSec: 1800, distanceMeters: 5000, at: monday + 3_600_000, cardio: { calories: 300 } },
      { exerciseId: 'seed-treadmill', completed: true, durationSec: 2400, distanceMeters: 6000, at: monday - 86_400_000 },
      { exerciseId: 'seed-bike', completed: true, durationSec: 1200, distanceMeters: null, at: now - 3_600_000 },
    ];
    const week = cardioWeek(sets, now);
    expect(week.thisWeek).toEqual({ durationSec: 3000, distanceMeters: 5000, calories: 300, count: 2 });
    expect(week.lastWeek.durationSec).toBe(2400);
    expect(week.goalRatio).toBeCloseTo(50 / 150);
    const machines = machineSummaries(sets);
    expect(machines.map((m) => m.exerciseId)).toEqual(['seed-bike', 'seed-treadmill']);
    expect(machines[1]).toMatchObject({ count: 2, bestDistance: 6000, longestSec: 2400, bestSpeedKmh: 10 });
  });

  it('getCardioSets : séries de cardio validées et datées, musculation exclue', async () => {
    await logPastWorkout({
      startedAt: new Date(2026, 10, 30, 18).getTime(),
      title: null,
      templateId: null,
      entries: [
        { exerciseId: 'seed-bench-press', sets: [draft({ weightKg: 80, reps: 8 })] },
        { exerciseId: 'seed-elliptical', sets: [draft({ durationSec: 900, distanceMeters: 2500, cardio: { level: 10 } })] },
      ],
    });
    const list = await getCardioSets();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ exerciseId: 'seed-elliptical', durationSec: 900, distanceMeters: 2500, cardio: { level: 10 } });
  });

  it('audit : modifier une séance du Carnet garde l’échauffement et les mesures de cardio', async () => {
    const w = await logPastWorkout({
      startedAt: new Date(2026, 10, 30, 18).getTime(),
      title: 'Haut + cardio',
      templateId: null,
      entries: [
        { exerciseId: 'seed-bench-press', sets: [draft({ weightKg: 40, reps: 10 }), draft({ weightKg: 80, reps: 8 })] },
        { exerciseId: 'seed-treadmill', sets: [draft({ durationSec: 1200, distanceMeters: 3000, cardio: { inclinePct: 10, avgHeartRate: 150 } })] },
      ],
    });
    const warm = (await getSetsForWorkout(w.id)).find((s) => s.weightKg === 40)!;
    await updateSet(warm.id, { isWarmup: true });
    const d = (await getWorkoutDraft(w.id))!;
    await updatePastWorkout(w.id, { ...d, title: 'Modifiée' });
    const after = await getSetsForWorkout(w.id);
    expect(after.find((s) => s.weightKg === 40)!.isWarmup).toBe(true);
    expect(after.find((s) => s.weightKg === 80)!.isWarmup).toBeUndefined();
    expect(after.find((s) => s.exerciseId === 'seed-treadmill')!.cardio).toEqual({ inclinePct: 10, avgHeartRate: 150 });
  });
});

describe('exports et imports avec le cardio (v12.2)', () => {
  async function seedCardio() {
    await logPastWorkout({
      startedAt: new Date(2026, 10, 25, 18).getTime(),
      title: 'Jambes + cardio',
      templateId: null,
      entries: [
        { exerciseId: 'seed-leg-press', sets: [draft({ weightKg: 150, reps: 10 })] },
        { exerciseId: 'seed-treadmill', sets: [draft({ durationSec: 1500, distanceMeters: 4000, cardio: { inclinePct: 7.5, calories: 260, avgHeartRate: 138 } })] },
        { exerciseId: 'seed-rower', sets: [draft({ durationSec: 600, distanceMeters: 2400, cardio: { level: 5 } })] },
      ],
    });
  }
  const cardioOf = async () => {
    const [w] = await getFinishedWorkouts();
    return (await getSetsForWorkout(w!.id)).map((s) => s.cardio ?? null);
  };
  const expected = [null, { inclinePct: 7.5, calories: 260, avgHeartRate: 138 }, { level: 5 }];

  it('sauvegarde JSON (format 17) : mesures de cardio et noms anglais restaurés', async () => {
    await seedCardio();
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(19);
    expect(exported.exercises.find((e) => e.id === 'seed-pec-deck')!.aliases).toContain('Pec fly');
    const json = JSON.parse(JSON.stringify(exported));
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(json);
    expect(await cardioOf()).toEqual(expected);
    expect((await getExercises()).find((e) => e.id === 'seed-pec-deck')!.aliases).toContain('Pec deck');
  });

  it('CSV : colonnes Inclinaison, Niveau, Calories, FC moyenne, relues par l’import CSV et le parseur universel', async () => {
    await seedCardio();
    const csv = (await exportWorkoutsCsv()).content as string;
    const [header, , tread] = csv.replace('﻿', '').split('\r\n');
    expect(header).toMatch(/;Vitesse \(km\/h\);Inclinaison \(%\);Niveau;Étages;Tours;Calories \(kcal\);FC moyenne \(bpm\)$/);
    expect(tread).toMatch(/;;7,5;;;;260;138$/);
    expect(parseSetsCsv(csv).sessions[0]!.rows.map((r) => r.cardio ?? null)).toEqual(expected);
    const plan = analyzeCsvText(csv, 'x.csv', { knownExercises: SEED_EXERCISES.map((e) => e.name) }).plan;
    expect(plan.sessions[0]!.rows.map((r) => r.cardio ?? null)).toEqual(expected);
    // Les colonnes de cardio ne volent pas la charge ni les répétitions.
    expect(plan.sessions[0]!.rows[0]).toMatchObject({ weightKg: 150, reps: 10 });
    await Promise.all([db.workouts.clear(), db.sets.clear()]);
    await importCsvSessions(plan.sessions);
    expect(await cardioOf()).toEqual(expected);
  });

  it('PDF : temps de cardio dans le résumé de la séance ; relecture inchangée', async () => {
    await seedCardio();
    const file = await exportReportPdf(new Date(2026, 10, 28, 12).getTime());
    const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsLike;
    const items = await readPdfTextItems(pdfjs, (file.content as Uint8Array).slice());
    expect(items.map((i) => i.str).join(' ')).toMatch(/Cardio 35 min · 6,4 km · 260 kcal/);
    const rows = analyzePdfItems(items, file.fileName, { knownExercises: SEED_EXERCISES.map((e) => e.name) }).plan.sessions[0]?.rows ?? [];
    expect(rows.map((r) => [r.exercise, r.durationSec, r.distanceMeters])).toEqual([
      ['Presse à cuisses', null, null],
      ['Tapis de course', 1500, 4000],
      ['Rameur', 600, 2400],
    ]);
  });
});

describe('noms anglais et synonymes (v12.2)', () => {
  it('tous les alias visent un exercice existant', () => {
    expect(UNKNOWN_ALIAS_KEYS).toEqual([]);
    expect(SEED_EXERCISES.length).toBe(211);
  });

  it('exemples obligatoires', () => {
    const cases: [string, RegExp][] = [
      ['pec fly', /Pec deck|Écartés à la machine/],
      ['pec deck', /Pec deck/],
      ['chest fly', /Écartés/],
      ['lat pulldown', /^Tirage vertical/],
      ['seated row', /Rowing assis|Tirage horizontal/],
      ['cable row', /Tirage horizontal/],
      ['rear delt fly', /^Oiseau/],
      ['reverse pec deck', /^Oiseau/],
      ['face pull', /Face pull/],
      ['lateral raise', /^Élévations latérales/],
      ['overhead press', /^Développé militaire/],
      ['shoulder press', /Développé (militaire|épaules)/],
      ['military press', /^Développé militaire$/],
      ['bench press', /^Développé couché/],
      ['incline bench press', /^Développé incliné/],
      ['tricep pushdown', /^Extension triceps/],
      ['rope pushdown', /^Extension triceps/],
      ['skullcrusher', /Barre au front/],
      ['hammer curl', /^Curl marteau/],
      ['preacher curl', /^Curl pupitre/],
      ['leg extension', /^Leg extension$/],
      ['leg curl', /^Leg curl/],
      ['leg press', /^Presse à cuisses/],
      ['hip thrust', /Hip thrust/],
      ['deadlift', /^Soulevé de terre/],
      ['rdl', /^Soulevé de terre roumain$/],
      ['pull-ups', /^Tractions/],
      ['chin-ups', /^Tractions/],
      ['dead hang', /^Dead hang/],
      ['stairmaster', /StairMaster|Escalier/],
      ['stepmill', /StairMaster|Escalier/],
    ];
    for (const [q, re] of cases) expect(names(q)[0], q).toMatch(re);
  });

  it('nom, alias, muscles et catégorie, sans accents ni casse', () => {
    expect(names('PEC FLY')).toContain('Écartés à la machine (pec fly)');
    expect(names('ecartes machine')[0]).toBe('Écartés à la machine (pec fly)');
    expect(names('concept2')).toEqual(expect.arrayContaining(['Rameur', 'SkiErg']));
    expect(names('cardio')).toContain('Tapis de course');
    expect(names('pecs')).toContain('Écartés à la machine (pec fly)');
  });

  it('une installation existante reçoit les noms anglais à la synchronisation', async () => {
    await db.exercises.update('seed-lat-pulldown', { aliases: undefined });
    expect((await db.exercises.get('seed-lat-pulldown'))!.aliases).toBeUndefined();
    await syncSeedExercises();
    expect((await db.exercises.get('seed-lat-pulldown'))!.aliases).toEqual(['Lat pulldown', 'Pulldown']);
  });

  it('interface : section Cardio, « Ajouter du cardio », alias en sous-titre, cardio dans Progression', async () => {
    const view = (await import('../views/WorkoutActiveView.tsx?raw')).default as string;
    for (const t of ['Ajouter du cardio', "initialGroup={pickerOpen === 'cardio' ? 'cardio' : null}", 'className="cardio-head"', "'Bloc de cardio'"]) expect(view).toContain(t);
    const row = (await import('../components/SetLoggerRow.tsx?raw')).default as string;
    for (const t of ['label="Inclinaison"', "label={cardio.kind === 'stairs' ? 'Niveau / palier' : 'Résistance / niveau'}", 'label="Vitesse"', 'label="kcal"', "'km (facultatif)' : 'km'", 'unit="min"']) expect(row).toContain(t);
    const picker = (await import('../components/ExercisePicker.tsx?raw')).default as string;
    expect(picker).toContain('picker-alias');
    const progression = (await import('../views/ProgressionView.tsx?raw')).default as string;
    expect(progression).toContain('<CardioSection');
  });
});
