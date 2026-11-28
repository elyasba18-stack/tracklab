import { beforeEach, describe, expect, it } from 'vitest';
import {
  db,
  getBodyMetrics,
  getFinishedWorkouts,
  getSetsForWorkout,
  importCsvBodyMetrics,
  importCsvExercises,
  importCsvSessions,
  logPastWorkout,
  saveBodyMetric,
  saveSettings,
  getSettings,
  syncSeedExercises,
  syncSeedTemplates,
} from '../db/database';
import { exportReportPdf } from '../db/exports';
import { buildReportPdf, textWidth } from '../utils/pdfReport';
import { readPdfTextItems, type PdfJsLike } from '../utils/pdfText';
import { analyzePdfItems, describeFile } from '../utils/universalImporter';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
  await syncSeedTemplates();
});

const set = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });
const NOW = new Date(2026, 10, 28, 14, 0).getTime();

/** pdf.js « legacy » sous Node : la même lecture que dans le navigateur (`readPdfTextItems`). */
async function readPdf(bytes: Uint8Array) {
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsLike;
  return readPdfTextItems(pdfjs, bytes.slice());
}

async function seed() {
  await saveSettings({ ...(await getSettings()), targetWeightKg: 78, heightCm: 178 });
  await saveBodyMetric('2026-11-18', 81.2, 'Matin');
  await saveBodyMetric('2026-11-25', 80.4);
  await logPastWorkout({
    startedAt: new Date(2026, 10, 18, 18, 0).getTime(),
    title: 'Haut du corps',
    templateId: null,
    entries: [
      { exerciseId: 'seed-bench-press', sets: [set({ weightKg: 80, reps: 8, rpe: 8 }), set({ weightKg: 82.5, reps: 6, rpe: 9 })] },
      { exerciseId: 'seed-pull-up', sets: [set({ addedWeightKg: 10, reps: 6 }), set({ reps: 10 })] },
    ],
  });
  await logPastWorkout({
    startedAt: new Date(2026, 10, 25, 9, 30).getTime(),
    title: null,
    templateId: null,
    entries: [
      { exerciseId: 'seed-sprint', sets: [set({ durationSec: 13.8, distanceMeters: 100 })] },
      { exerciseId: 'seed-plank', sets: [set({ durationSec: 90 })] },
    ],
  });
}

/** Instantané comparable des séances et pesées en base. */
async function snapshot() {
  const workouts = (await getFinishedWorkouts()).sort((a, b) => a.startedAt - b.startedAt);
  const sessions = [];
  for (const w of workouts) {
    const sets = await getSetsForWorkout(w.id);
    sessions.push({
      title: w.title,
      sets: sets.map((s) => [s.exerciseId, s.weightKg, s.addedWeightKg, s.reps, s.durationSec, s.distanceMeters, s.rpe]),
    });
  }
  return { sessions, metrics: (await getBodyMetrics()).map((m) => [m.date, m.weightKg]) };
}

describe('bilan complet PDF (v10.3.2)', () => {
  it('génère un vrai PDF : en-tête, xref, pages, lisible par pdf.js', async () => {
    await seed();
    const file = await exportReportPdf(NOW);
    expect(file.fileName).toBe('tracklab-bilan-2026-11-28.pdf');
    expect(file.mimeType).toBe('application/pdf');
    expect(file.summary).toBe('Bilan PDF exporté : 2 séances, 6 séries, 2 pesées.');
    const bytes = file.content as Uint8Array;
    const head = new TextDecoder('latin1').decode(bytes.slice(0, 8));
    const tail = new TextDecoder('latin1').decode(bytes.slice(-6));
    expect(head).toBe('%PDF-1.4');
    expect(tail).toBe('%%EOF\n');
    const text = (await readPdf(bytes)).map((i) => i.str);
    // Contexte de séance : heure de la première série validée (clé anti-doublon de l'import).
    expect(text.filter((t) => t.startsWith('Séance du '))).toEqual(['Séance du 18/11/2026 à 18:03 — Haut du corps', 'Séance du 25/11/2026 à 09:33 — Séance libre']);
    for (const expected of [
      'Bilan complet TrackLab',
      'Profil biométrique',
      'Poids actuel : 80,4 kg · poids cible : 78 kg · écart : +2,4 kg',
      'Taille : 178 cm · IMC actuel : 25,4 (Surpoids) · IMC cible : 24,6 (Corpulence normale)',
      'Moyenne sur 7 jours : 80,4 kg · 2 pesées enregistrées · évolution depuis la première : -0,8 kg',
      'Records personnels',
      'Développé couché (barre)',
      '82,5 kg',
      '+10 kg',
      'Poids du corps',
      'Record',
      'Effort',
      'Réps',
      '13,8 s',
      '1:30',
      '100 m',
    ])
      expect(text, expected).toContain(expected);
  });

  it('aller-retour : PDF exporté → parseur universel → base identique, sans doublon', async () => {
    await seed();
    const before = await snapshot();
    const file = await exportReportPdf(NOW);
    const items = await readPdf(file.content as Uint8Array);
    const known = (await db.exercises.toArray()).map((e) => e.name);
    const analysis = analyzePdfItems(items, file.fileName, { knownExercises: known });
    expect(describeFile(analysis)).toBe('tracklab-bilan-2026-11-28.pdf — PDF · biométrie + exercices + séances + profil');
    expect(analysis.plan.heightCm).toBe(178); // taille relue (« Taille : 178 cm »)
    expect(analysis.plan.sessions.map((s) => [s.title, s.rows.length])).toEqual([
      ['Haut du corps', 4],
      ['Séance libre', 2],
    ]);
    expect(analysis.plan.metrics.map((m) => [m.date, m.weightKg, m.note])).toEqual([
      ['2026-11-18', 81.2, 'Matin'],
      ['2026-11-25', 80.4, ''],
    ]);

    // Réimport dans la même base : tout est reconnu comme déjà présent.
    expect(await importCsvSessions(analysis.plan.sessions)).toMatchObject({ workouts: 0, duplicates: 2 });
    expect(await importCsvBodyMetrics(analysis.plan.metrics)).toMatchObject({ metrics: 0, duplicates: 2 });
    expect(await importCsvExercises(analysis.plan.exercises.map((x) => ({ exercise: x.name, category: x.category, muscle: x.muscle })))).toMatchObject({ exercisesCreated: 0 });

    // Appareil neuf : séances et pesées restaurées à l'identique.
    await Promise.all([db.workouts.clear(), db.sets.clear(), db.bodyMetrics.clear()]);
    await importCsvBodyMetrics(analysis.plan.metrics);
    expect(await importCsvSessions(analysis.plan.sessions)).toEqual({ workouts: 2, sets: 6, exercisesCreated: 0, duplicates: 0 });
    expect(await snapshot()).toEqual(before);
  });

  it('pages multiples : en-tête et contexte répétés, toutes les séries relues (« Série » = numéro, pas un nombre)', async () => {
    for (let d = 0; d < 6; d++) {
      await logPastWorkout({
        startedAt: new Date(2026, 9, 1 + d * 3, 18, 0).getTime(),
        title: `Bloc ${d + 1}`,
        templateId: null,
        entries: [
          { exerciseId: 'seed-back-squat', sets: Array.from({ length: 8 }, (_, i) => set({ weightKg: 100 + i * 2.5, reps: 5 })) },
          { exerciseId: 'seed-cable-row', sets: Array.from({ length: 6 }, () => set({ weightKg: 60, reps: 10 })) },
        ],
      });
    }
    const file = await exportReportPdf(NOW);
    const items = await readPdf(file.content as Uint8Array);
    expect(Math.max(...items.map((i) => i.page))).toBeGreaterThan(1);
    const analysis = analyzePdfItems(items, file.fileName, { knownExercises: (await db.exercises.toArray()).map((e) => e.name) });
    expect(analysis.plan.sessions.map((s) => s.rows.length)).toEqual([14, 14, 14, 14, 14, 14]);
    expect(await importCsvSessions(analysis.plan.sessions)).toMatchObject({ workouts: 0, duplicates: 6 });
  });

  it('caractères hors WinAnsi remplacés, noms longs réduits sans déborder sur la colonne suivante', () => {
    const name = 'Développé couché prise serrée à la barre EZ sur banc incliné';
    const { bytes, items } = buildReportPdf({
      generatedAt: NOW,
      appVersion: 'test',
      bodySummary: ['Aucune pesée enregistrée.'],
      metrics: [],
      records: [],
      sessions: [{ firstSetAt: NOW, title: 'Test 💪', summary: '', rows: [{ exercise: name, setNumber: 1, load: '80 kg', reps: '8', duration: '', distance: '', rpe: '', pr: false }] }],
    });
    const cell = items.find((i) => i.str === name)!;
    expect(cell.x + cell.width).toBeLessThan(248 - 4); // colonne « Série »
    expect(new TextDecoder('latin1').decode(bytes)).toContain('Test ?');
    expect(textWidth('Exercice', 9)).toBeGreaterThan(30);
  });
});
