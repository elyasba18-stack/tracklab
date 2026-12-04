/**
 * V13.0.1 : saisie cardio selon la machine (tapis : vitesse et inclinaison, distance estimée ;
 * escalier : niveau et étages ; machines : distance et résistance ; cardio libre : tours),
 * affichée dans l'historique, « Dernière fois », le CSV et le PDF.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { db, exportAll, getFinishedWorkouts, getSetsForWorkout, importAll, importCsvSessions, logPastWorkout, syncSeedExercises } from '../db/database';
import { SEED_EXERCISES } from '../db/seed';
import { exportReportPdf, exportWorkoutsCsv } from '../db/exports';
import { analyzeCsvText, analyzePdfItems } from '../utils/universalImporter';
import { readPdfTextItems, type PdfJsLike } from '../utils/pdfText';
import { initialSetValues, cardioDistance, cardioKind, cardioProfile, cardioSettings, cardioTotals, cleanCardio, formatCardioSummary, formatSetLine } from '../utils/cardio';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

const ex = (slug: string) => SEED_EXERCISES.find((e) => e.id === `seed-${slug}`)!;
const draft = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });

describe('champs selon la machine (v13.0.1)', () => {
  it('tapis et marche inclinée : durée, vitesse, inclinaison, distance facultative', () => {
    for (const slug of ['treadmill', 'incline-walk']) {
      expect(cardioProfile(ex(slug)), slug).toMatchObject({ kind: 'treadmill', speed: true, incline: true, distance: true, level: false, floors: false, rounds: false });
    }
    expect(cardioProfile(ex('curved-treadmill'))).toMatchObject({ kind: 'treadmill', speed: false, incline: false });
  });

  it('escalier : niveau / palier et étages, sans distance', () => {
    for (const slug of ['stair-climber', 'stair-mill', 'climber']) {
      expect(cardioProfile(ex(slug)), slug).toMatchObject({ kind: 'stairs', level: true, floors: true, distance: false, speed: false });
    }
  });

  it('elliptique, vélos, rameur, Assault Bike, SkiErg : distance et résistance', () => {
    for (const slug of ['elliptical', 'bike', 'recumbent-bike', 'rower', 'assault-bike', 'skierg']) {
      expect(cardioProfile(ex(slug)), slug).toMatchObject({ kind: 'machine', distance: true, level: true, incline: false, rounds: false });
    }
  });

  it('corde à sauter et cardio libre : tours / répétitions', () => {
    for (const slug of ['jump-rope', 'shadow-boxing', 'battle-ropes']) {
      expect(cardioProfile(ex(slug)), slug).toMatchObject({ kind: 'free', rounds: true, level: false });
    }
    expect(cardioKind({ id: 'perso', name: 'Stepmill Technogym' })).toBe('stairs');
    expect(cardioKind({ id: 'perso', name: 'Tapis incliné' })).toBe('treadmill');
    expect(cardioKind({ id: 'perso', name: 'Corde ondulatoire' })).toBe('free');
  });
});

describe('première série (v13.0.1)', () => {
  it('une machine démarre vide (plus de 100 m de sprint sur le tapis), le sprint garde ses 100 m', () => {
    expect(initialSetValues(ex('treadmill'))).toMatchObject({ durationSec: 0, distanceMeters: null });
    expect(initialSetValues(ex('rower'))).toMatchObject({ distanceMeters: null });
    expect(initialSetValues(ex('sprint'))).toMatchObject({ distanceMeters: 100 });
    expect(initialSetValues(ex('plank'))).toMatchObject({ durationSec: 30 });
  });
});

describe('mesures et affichage (v13.0.1)', () => {
  const walk = { durationSec: 1200, distanceMeters: null, cardio: { speedKmh: 5.5, inclinePct: 12 } };

  it('distance estimée par la vitesse × la durée si elle n’est pas saisie', () => {
    expect(cardioDistance(walk)).toEqual({ meters: 1833, estimated: true });
    expect(cardioDistance({ ...walk, distanceMeters: 2000 })).toEqual({ meters: 2000, estimated: false });
    expect(cardioTotals([{ ...walk, completed: true }]).distanceMeters).toBe(1833);
  });

  it('« 20 min · ≈ 1,83 km (5,5 km/h · Inclinaison 12 %) »', () => {
    expect(formatCardioSummary(walk)).toBe('20 min · ≈ 1,83 km');
    expect(formatSetLine({ ...walk, weightKg: 0, addedWeightKg: 0, reps: 0 }, ex('incline-walk'))).toBe('20 min · ≈ 1,83 km (5,5 km/h · Inclinaison 12 %)');
    expect(formatSetLine({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 900, distanceMeters: null, cardio: { level: 8, floors: 42 } }, ex('stair-mill'))).toBe('15 min (Niveau 8 · 42 étages)');
    expect(formatSetLine({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 630, distanceMeters: null, cardio: { rounds: 300 } }, ex('jump-rope'))).toBe('10 min 30 s (300 tours)');
  });

  it('nouvelles mesures bornées ; réglages repris (vitesse, inclinaison, niveau), jamais étages ni tours', () => {
    expect(cleanCardio({ speedKmh: 5.56, floors: 42.4, rounds: 0 })).toEqual({ speedKmh: 5.6, floors: 42 });
    expect(cardioSettings({ speedKmh: 5.5, inclinePct: 12, level: 8, floors: 40, rounds: 300, calories: 200 })).toEqual({ speedKmh: 5.5, inclinePct: 12, level: 8 });
  });
});

describe('historique et exports (v13.0.1)', () => {
  async function seed() {
    await logPastWorkout({
      startedAt: new Date(2026, 11, 1, 18).getTime(),
      title: 'Cardio',
      templateId: null,
      entries: [
        { exerciseId: 'seed-incline-walk', sets: [draft({ durationSec: 1200, cardio: { speedKmh: 5.5, inclinePct: 12 } })] },
        { exerciseId: 'seed-stair-mill', sets: [draft({ durationSec: 600, cardio: { level: 8, floors: 42 } })] },
        { exerciseId: 'seed-jump-rope', sets: [draft({ durationSec: 300, cardio: { rounds: 250 } })] },
      ],
    });
  }
  const cardioOf = async () => {
    const [w] = await getFinishedWorkouts();
    return (await getSetsForWorkout(w!.id)).map((s) => s.cardio ?? null);
  };
  const expected = [{ speedKmh: 5.5, inclinePct: 12 }, { level: 8, floors: 42 }, { rounds: 250 }];

  it('sauvegarde JSON (format 19) et ancienne sauvegarde sans ces champs', async () => {
    await seed();
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(19);
    const json = JSON.parse(JSON.stringify(exported));
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(json);
    expect(await cardioOf()).toEqual(expected);
  });

  it('CSV : colonnes Vitesse, Étages, Tours relues à l’import', async () => {
    await seed();
    const csv = (await exportWorkoutsCsv()).content as string;
    const plan = analyzeCsvText(csv, 'x.csv', { knownExercises: SEED_EXERCISES.map((e) => e.name) }).plan;
    expect(plan.sessions[0]!.rows.map((r) => r.cardio ?? null)).toEqual(expected);
    await Promise.all([db.workouts.clear(), db.sets.clear()]);
    await importCsvSessions(plan.sessions);
    expect(await cardioOf()).toEqual(expected);
  });

  it('PDF : réglages dans la colonne Charge des séries de cardio ; relecture inchangée', async () => {
    await seed();
    const file = await exportReportPdf(new Date(2026, 11, 3, 12).getTime());
    const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsLike;
    const items = await readPdfTextItems(pdfjs, (file.content as Uint8Array).slice());
    const text = items.map((i) => i.str).join(' ');
    expect(text).toContain('5,5 km/h · 12 %');
    expect(text).toContain('Niv. 8 · 42 ét.');
    expect(text).toContain('250 tours');
    const rows = analyzePdfItems(items, file.fileName, { knownExercises: SEED_EXERCISES.map((e) => e.name) }).plan.sessions[0]?.rows ?? [];
    expect(rows.map((r) => [r.exercise, r.durationSec])).toEqual([
      ['Marche inclinée sur tapis', 1200],
      ['StairMaster (escalier roulant)', 600],
      ['Corde à sauter', 300],
    ]);
  });

  it('interface : champs selon la machine en séance et dans le Carnet', async () => {
    const row = (await import('../components/SetLoggerRow.tsx?raw')).default as string;
    for (const t of ['label="Vitesse"', 'Distance estimée', 'étages / marches', 'tours / réps', "'Niveau / palier'"]) expect(row).toContain(t);
    const editor = (await import('../components/SetDraftEditor.tsx?raw')).default as string;
    for (const t of ['label="km/h"', 'label="incl. %"', 'label="étages"', 'label="tours"']) expect(editor).toContain(t);
  });
});
