/**
 * Audit V11.5.1 : un test de non-régression par bug corrigé.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  db,
  getBodyMetrics,
  getFinishedWorkouts,
  getSetsForWorkout,
  importCsvSessions,
  logPastWorkout,
  saveBodyMetric,
  syncSeedExercises,
  updateSet,
} from '../db/database';
import { SEED_EXERCISES } from '../db/seed';
import { exportReportPdf, exportWorkoutsCsv } from '../db/exports';
import { exerciseProgression, computePersonalRecords } from '../utils/progression';
import { analyzeProgressiveOverload } from '../copilot/analyzer';
import { parseSetsCsv } from '../utils/csvImport';
import { analyzeCsvText, analyzePdfItems } from '../utils/universalImporter';
import { readPdfTextItems, type PdfJsLike } from '../utils/pdfText';
import type { WorkoutSet } from '../types/workout';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

const draft = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });
const ws = (o: Partial<WorkoutSet>): WorkoutSet => ({
  id: Math.random().toString(36),
  workoutId: 'w',
  exerciseId: 'seed-bench-press',
  order: 0,
  weightKg: 0,
  addedWeightKg: 0,
  reps: 0,
  durationSec: 0,
  distanceMeters: null,
  bodyweightKg: null,
  rpe: null,
  completed: true,
  completedAt: 0,
  ...o,
});

describe('bug 1 : « Mettre à jour » la pesée du jour effaçait sa note', () => {
  it('sans note fournie, la note existante est gardée ; une note vide explicite l’efface', async () => {
    await saveBodyMetric('2026-11-25', 80.4, 'Matin · Masse grasse 18 %');
    await saveBodyMetric('2026-11-25', 80.1); // Progression → Poids de corps → Mettre à jour
    expect((await getBodyMetrics())[0]).toMatchObject({ weightKg: 80.1, note: 'Matin · Masse grasse 18 %' });
    await saveBodyMetric('2026-11-25', 80.1, '');
    expect((await getBodyMetrics())[0]?.note).toBe('');
  });
});

describe('bug 2 : l’échauffement comptait dans les indicateurs de Progression', () => {
  it('réps max, durée et volume ignorent l’échauffement, comme le record', () => {
    const sets = [ws({ reps: 15, isWarmup: true }), ws({ reps: 8 }), ws({ reps: 7 })];
    const [point] = exerciseProgression([{ workout: { id: 'w', startedAt: 0 }, sets }], { mode: 'bodyweight', bodyweightKg: 80 });
    expect(point?.bestReps).toBe(8);
    expect(computePersonalRecords(sets, 'bodyweight', 80).find((r) => r.kind === 'maxReps')?.value).toBe(8);
    const [weighted] = exerciseProgression([{ workout: { id: 'w', startedAt: 0 }, sets: [ws({ weightKg: 40, reps: 10, isWarmup: true }), ws({ weightKg: 80, reps: 8 })] }]);
    expect(weighted?.tonnage).toBe(640); // 80 × 8, sans les 400 kg d'échauffement
  });
});

describe('bug 3 : l’échauffement bloquait la surcharge progressive du copilote', () => {
  it('3 séances au haut de la fourchette, échauffements à 5 réps compris : suggestion proposée', () => {
    const bench = SEED_EXERCISES.find((e) => e.id === 'seed-bench-press')!;
    const session = (i: number) => ({
      workout: { id: `w${i}`, startedAt: i, templateId: null },
      sets: [ws({ weightKg: 40, reps: 5, isWarmup: true }), ws({ weightKg: 80, reps: 12 }), ws({ weightKg: 80, reps: 12 })],
    });
    const found = analyzeProgressiveOverload(bench, [session(3), session(2), session(1)], { min: 8, max: 12 });
    expect(found?.kind).toBe('progressive-overload');
    expect(found?.target).toMatchObject({ weightKg: 82.5, reps: 8 });
  });
});

describe('bug 4 : « Créer « X » » dans le sélecteur ne faisait rien (muscle obligatoire)', () => {
  it('le raccourci ouvre le créateur ; plus aucun écran ne crée un exercice sans muscle', async () => {
    const picker = (await import('../components/ExercisePicker.tsx?raw')).default as string;
    // Ancien raccourci supprimé (« onCreated » est le rappel du créateur, il reste).
    expect(picker).not.toMatch(/\bonCreate\b/);
    expect(picker).toContain('onCreated={onPick}');
    expect(picker.match(/onClick=\{\(\) => setCreating\(true\)\}/g)).toHaveLength(2);
    for (const file of ['../views/WorkoutActiveView.tsx', '../components/PastWorkoutEditor.tsx', '../components/TemplateEditor.tsx']) {
      const code = (await import(`${file}?raw`)).default as string;
      expect(code, file).not.toContain('onCreate=');
      expect(code, file).not.toContain('muscles: []');
    }
  });
});

describe('bug 5 : exercices personnels sans muscle (anciens imports), invisibles sur la silhouette', () => {
  it('réparés à la synchronisation de la bibliothèque, au démarrage', async () => {
    await db.exercises.add({ id: 'old', name: 'Curl araignée maison', category: 'free-weight', muscles: [], trackingMode: 'weighted', tracksDistance: false, environment: 'gym', isCustom: true, createdAt: 1 });
    await syncSeedExercises();
    expect((await db.exercises.get('old'))?.muscles).toEqual(['biceps']);
  });
});

describe('bug 6 : l’échauffement était perdu à l’aller-retour CSV / PDF', () => {
  async function seedWithWarmup() {
    const w = await logPastWorkout({
      startedAt: new Date(2026, 10, 25, 18).getTime(),
      title: 'Push',
      templateId: null,
      entries: [{ exerciseId: 'seed-bench-press', sets: [draft({ weightKg: 40, reps: 10 }), draft({ weightKg: 80, reps: 8 })] }],
    });
    const [warm] = await getSetsForWorkout(w.id);
    await updateSet(warm!.id, { isWarmup: true });
  }

  it('CSV : colonne « Échauffement », relue par l’import CSV et le parseur universel', async () => {
    await seedWithWarmup();
    const csv = (await exportWorkoutsCsv()).content as string;
    expect(csv.split('\r\n')[0]).toMatch(/;Échauffement;/);
    expect(parseSetsCsv(csv).sessions[0]?.rows.map((r) => Boolean(r.isWarmup))).toEqual([true, false]);
    expect(analyzeCsvText(csv, 'x.csv', { knownExercises: SEED_EXERCISES.map((e) => e.name) }).plan.sessions[0]?.rows.map((r) => Boolean(r.isWarmup))).toEqual([true, false]);
    await Promise.all([db.workouts.clear(), db.sets.clear()]);
    await importCsvSessions(parseSetsCsv(csv).sessions);
    const [w] = await getFinishedWorkouts();
    expect((await getSetsForWorkout(w!.id)).map((s) => Boolean(s.isWarmup))).toEqual([true, false]);
  });

  it('PDF : « Échauff. » dans la colonne Série, relu comme échauffement', async () => {
    await seedWithWarmup();
    const file = await exportReportPdf(new Date(2026, 10, 28, 12).getTime());
    const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsLike;
    const items = await readPdfTextItems(pdfjs, (file.content as Uint8Array).slice());
    expect(items.map((i) => i.str)).toContain('Échauff.');
    const rows = analyzePdfItems(items, file.fileName, { knownExercises: SEED_EXERCISES.map((e) => e.name) }).plan.sessions[0]?.rows ?? [];
    expect(rows.map((r) => Boolean(r.isWarmup))).toEqual([true, false]);
  });
});
