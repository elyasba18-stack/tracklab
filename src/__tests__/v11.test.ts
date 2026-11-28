import { beforeEach, describe, expect, it } from 'vitest';
import {
  db,
  exportAll,
  getBodyMetrics,
  getSettings,
  importAll,
  logPastWorkout,
  parseExportPayload,
  saveBodyMetric,
  saveSettings,
  syncSeedExercises,
  toDayKey,
} from '../db/database';
import { exportBodyMetricsCsv, exportReportPdf, exportWorkoutsCsv } from '../db/exports';
import { BMI_CATEGORY_LABELS, bmiCategory, bmiGaugePosition, computeBmi, formatBmi, weightForBmi } from '../utils/bmi';
import { computeChecksum } from '../utils/export';
import { readPdfTextItems, type PdfJsLike } from '../utils/pdfText';
import { analyzeCsvText, analyzePdfItems, formatImportTotals } from '../utils/universalImporter';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

const set = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });

describe('IMC (v11) : calcul et seuils OMS', () => {
  it('IMC = poids / taille², une décimale ; rien sans taille ni poids', () => {
    expect(computeBmi(80.4, 178)).toBe(25.4);
    expect(computeBmi(78, 178)).toBe(24.6);
    expect(computeBmi(70, 175)).toBe(22.9);
    expect(computeBmi(80, null)).toBeNull();
    expect(computeBmi(null, 178)).toBeNull();
    expect(computeBmi(0, 178)).toBeNull();
    expect(formatBmi(24.6)).toBe('24,6');
    expect(weightForBmi(25, 180)).toBe(81);
  });

  it('catégories OMS aux bornes exactes', () => {
    expect(bmiCategory(18.4)).toBe('underweight');
    expect(bmiCategory(18.5)).toBe('normal');
    expect(bmiCategory(24.9)).toBe('normal');
    expect(bmiCategory(25)).toBe('overweight');
    expect(bmiCategory(29.9)).toBe('overweight');
    expect(bmiCategory(30)).toBe('obese');
    expect(Object.values(BMI_CATEGORY_LABELS)).toEqual(['Insuffisance pondérale', 'Corpulence normale', 'Surpoids', 'Obésité']);
  });

  it('jauge : 15 → 0, 40 → 1, bornée aux extrémités', () => {
    expect(bmiGaugePosition(15)).toBe(0);
    expect(bmiGaugePosition(27.5)).toBe(0.5);
    expect(bmiGaugePosition(40)).toBe(1);
    expect(bmiGaugePosition(12)).toBe(0);
    expect(bmiGaugePosition(52)).toBe(1);
  });
});

describe('taille (heightCm) dans les réglages, la sauvegarde JSON et le bilan PDF', () => {
  it('persistée dans settings (IndexedDB), bornée 100–250 cm, arrondie au centimètre', async () => {
    expect((await getSettings()).heightCm).toBeNull();
    await saveSettings({ ...(await getSettings()), heightCm: 178.6 });
    expect((await getSettings()).heightCm).toBe(179);
    expect((await db.settings.get('app'))?.value.heightCm).toBe(179);
    await saveSettings({ ...(await getSettings()), heightCm: 90 });
    expect((await getSettings()).heightCm).toBeNull();
  });

  it('sauvegarde JSON (format 13) : exportée, restaurée ; un format 12 sans taille reste importable', async () => {
    await saveSettings({ ...(await getSettings()), heightCm: 178 });
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(14);
    expect(exported.settings.heightCm).toBe(178);
    const json = JSON.parse(JSON.stringify(exported)) as Record<string, unknown>;
    await db.settings.clear();
    await importAll(parseExportPayload(json));
    expect((await getSettings()).heightCm).toBe(178);

    const old = JSON.parse(JSON.stringify(exported)) as Record<string, unknown> & { settings: Record<string, unknown> };
    delete old.settings.heightCm;
    old.schemaVersion = 12;
    old.checksum = computeChecksum(old);
    expect(parseExportPayload(old).settings.heightCm).toBeNull();
  });

  it('bilan PDF : taille et IMC écrits, puis relus par le parseur universel', async () => {
    await saveSettings({ ...(await getSettings()), heightCm: 178, targetWeightKg: 78 });
    await saveBodyMetric('2026-11-25', 80.4);
    await logPastWorkout({ startedAt: new Date(2026, 10, 25, 18).getTime(), title: 'Push', templateId: null, entries: [{ exerciseId: 'seed-bench-press', sets: [set({ weightKg: 80, reps: 8, rpe: 8 })] }] });
    const file = await exportReportPdf(new Date(2026, 10, 28, 12).getTime());
    const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsLike;
    const items = await readPdfTextItems(pdfjs, (file.content as Uint8Array).slice());
    expect(items.map((i) => i.str)).toContain('Taille : 178 cm · IMC actuel : 25,4 (Surpoids) · IMC cible : 24,6 (Corpulence normale)');
    const plan = analyzePdfItems(items, file.fileName, { knownExercises: (await db.exercises.toArray()).map((e) => e.name) }).plan;
    expect(plan.heightCm).toBe(178);
    expect(plan.sessions).toHaveLength(1);
    expect(plan.metrics).toEqual([{ date: '2026-11-25', weightKg: 80.4, note: '' }]);
    expect(formatImportTotals({ workouts: 0, sets: 0, metrics: 0, exercisesCreated: 0, duplicates: 2, profile: ['taille 178 cm'] })).toBe(
      '0 séance, 0 pesée biométrique, 0 exercice importés. 2 éléments déjà présents, ignorés. Profil complété : taille 178 cm.',
    );
  });

  it('colonne « Taille » d’un CSV de mesures : taille reprise, jamais confondue avec un poids', () => {
    const a = analyzeCsvText('Date;Poids (kg);Taille (cm)\n2026-11-20;80,4;178\n', 'mesures.csv');
    expect(a.plan.heightCm).toBe(178);
    expect(a.plan.metrics).toEqual([{ date: '2026-11-20', weightKg: 80.4, note: '' }]);
    expect(a.kinds).toEqual(['bodyMetrics', 'profile']);
  });
});

describe('pesée rapide et exports CSV', () => {
  it('« + Pesée » : une pesée du jour ajoutée dans bodyMetrics (une par jour, mise à jour ensuite)', async () => {
    const today = toDayKey(Date.now());
    await saveBodyMetric(today, 79.6);
    expect((await getBodyMetrics()).map((m) => [m.date, m.weightKg])).toEqual([[today, 79.6]]);
    await saveBodyMetric(today, 79.4);
    expect((await getBodyMetrics()).map((m) => [m.date, m.weightKg])).toEqual([[today, 79.4]]);
  });

  it('exports CSV non vides : une ligne par série validée et par pesée', async () => {
    await saveBodyMetric('2026-11-25', 80.4);
    await logPastWorkout({
      startedAt: new Date(2026, 10, 25, 18).getTime(),
      title: 'Push',
      templateId: null,
      entries: [{ exerciseId: 'seed-bench-press', sets: [set({ weightKg: 80, reps: 8 }), set({ weightKg: 82.5, reps: 6 })] }],
    });
    const lines = (csv: string | Uint8Array) => String(csv).replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
    const sets = await exportWorkoutsCsv();
    const body = await exportBodyMetricsCsv();
    expect(lines(sets.content)).toHaveLength(3); // en-tête + 2 séries
    expect(lines(body.content)).toEqual(['Date;Poids (kg);Moyenne 7 jours (kg);Note', '2026-11-25;80,4;80,4;']);
    expect(sets.empty || body.empty).toBe(false);
  });

  it('« Série » numérote, « Séries » compte : une suite de tableau à une ligne n’est pas développée', () => {
    const numbered = analyzeCsvText('Date;Exercice;Série;Charge;Reps\n2026-11-20 18:00;Squat (barre);6;100 kg;5\n', 'suite.csv');
    expect(numbered.plan.sessions[0]!.rows).toHaveLength(1);
    const counted = analyzeCsvText('Date;Exercice;Séries;Charge;Reps\n2026-11-20 18:00;Squat (barre);4;100 kg;5\n', 'resume.csv');
    expect(counted.plan.sessions[0]!.rows).toHaveLength(4);
  });
});

describe('interface v11', () => {
  it('Progression : carte « Biométrie · Poids & Composition corporelle » tout en bas, repliée, avec « + Pesée », IMC et courbe', async () => {
    const view = (await import('../views/ProgressionView.tsx?raw')).default as string;
    expect(view).toMatch(/<SprintRecordsSection \/>\s*<BiometricsSection settings=\{settings\} \/>\s*<\/div>/);
    expect(view).toMatch(/<Disclosure\s+title="Biométrie · Poids & Composition corporelle"/);
    expect(view.match(/defaultOpen/g)).toHaveLength(1); // seul le cycle est ouvert par défaut
    for (const t of ['+ Pesée', 'IMC actuel', 'IMC cible', 'BmiGauge', "label: 'IMC cible'", "label: 'Objectif'"]) expect(view).toContain(t);
  });

  it('Réglages : taille au même endroit que le poids par défaut et l’objectif', async () => {
    const view = (await import('../views/SettingsView.tsx?raw')).default as string;
    const profile = view.slice(view.indexOf('Profil & poids'), view.indexOf('Minuteurs de repos'));
    expect(profile).toContain('Indiquer ma taille');
    expect(profile).toContain('label="Taille"');
    expect(profile).toContain('Poids de corps par défaut');
  });
});
