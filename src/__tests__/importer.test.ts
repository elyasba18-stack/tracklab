import { beforeEach, describe, expect, it } from 'vitest';
import {
  db,
  exportAll,
  getBodyMetrics,
  getFinishedWorkouts,
  getSetsForWorkout,
  importCsvBodyMetrics,
  importCsvExercises,
  importCsvSessions,
  logPastWorkout,
  saveBodyMetric,
  syncSeedExercises,
} from '../db/database';
import {
  analyzeCsvText,
  analyzeJsonValue,
  analyzePdfItems,
  contentScore,
  describeFile,
  detectDelimiter,
  formatImportTotals,
  formatOf,
  headerScore,
  mapColumns,
  parseDurationSec,
  parseFlexibleDate,
  parseLooseNumber,
  pdfItemsToLines,
  pdfLinesToTables,
  tablesFromJson,
  type FileAnalysis,
  type PdfTextItem,
} from '../utils/universalImporter';
import { parseBodyweightCsv, parseSetsCsv } from '../utils/csvImport';
import { buildBodyweightCsv, buildSetsCsv } from '../utils/export';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

const known = async () => (await db.exercises.toArray()).map((e) => e.name);

/** Importe un plan comme Réglages : pesées, exercices, puis séances. */
async function importPlan(a: FileAnalysis) {
  const metrics = await importCsvBodyMetrics(a.plan.metrics);
  const exercises = await importCsvExercises(a.plan.exercises.map((x) => ({ exercise: x.name, category: x.category, muscle: x.muscle })));
  const sessions = await importCsvSessions(a.plan.sessions);
  return { workouts: sessions.workouts, sets: sessions.sets, metrics: metrics.metrics, exercisesCreated: exercises.exercisesCreated + sessions.exercisesCreated, duplicates: metrics.duplicates + sessions.duplicates };
}

// ───────────────────────────── Normalisation ─────────────────────────────

describe('normalisation des dates et des nombres', () => {
  it('lit les nombres avec unités, virgule ou point, séparateurs de milliers', () => {
    expect(parseLooseNumber('70,5 kg')).toBe(70.5);
    expect(parseLooseNumber('62.5')).toBe(62.5);
    expect(parseLooseNumber('1 234,5')).toBe(1234.5);
    expect(parseLooseNumber('1,234.5')).toBe(1234.5);
    expect(parseLooseNumber('18 %')).toBe(18);
    expect(parseLooseNumber('+10 kg')).toBe(10);
    expect(parseLooseNumber('Squat')).toBeNull();
    expect(parseLooseNumber('')).toBeNull();
  });

  it('lit les dates ISO, françaises, textuelles et les horodatages', () => {
    const ref = new Date(2026, 10, 20, 18, 30).getTime();
    expect(parseFlexibleDate('2026-11-20 18:30')).toBe(ref);
    expect(parseFlexibleDate('20/11/2026 18:30')).toBe(ref);
    expect(parseFlexibleDate('20.11.2026 18h30')).toBe(ref);
    expect(parseFlexibleDate('11/20/2026 18:30')).toBe(ref); // jour > 12 : format américain
    expect(parseFlexibleDate('vendredi 20 novembre 2026 à 18h30')).toBe(ref);
    expect(parseFlexibleDate('20 nov. 2026')).toBe(new Date(2026, 10, 20, 12).getTime());
    expect(parseFlexibleDate(String(Math.floor(ref / 1000)))).toBe(ref);
    expect(parseFlexibleDate(String(ref))).toBe(ref);
    expect(parseFlexibleDate('2026-11-20T17:30:00Z')).toBe(Date.UTC(2026, 10, 20, 17, 30));
    expect(parseFlexibleDate('31/02/2026')).toBeNull();
    expect(parseFlexibleDate('80')).toBeNull();
    expect(parseDurationSec('1:30')).toBe(90);
    expect(parseDurationSec('2 min 30 s')).toBe(150);
    expect(parseDurationSec('13,8')).toBe(13.8);
    expect(parseDurationSec('13,8 s')).toBe(13.8); // décimale gardée (bilan PDF)
  });

  it('note les colonnes par en-tête (sans casse ni accents) et par contenu', () => {
    expect(headerScore('exerciseName', 'EXERCICE')).toBe(1);
    expect(headerScore('weight', 'Charge (kg)')).toBeGreaterThanOrEqual(0.8);
    expect(headerScore('bodyWeight', 'Poids corporel')).toBeGreaterThanOrEqual(0.8);
    expect(headerScore('exerciseName', 'exercises name')).toBeGreaterThan(headerScore('sessionName', 'exercises name'));
    expect(headerScore('sessionName', 'workouts title')).toBeGreaterThan(headerScore('exerciseName', 'workouts title'));
    expect(contentScore('date', ['20/11/2026', '21/11/2026'])).toBe(1);
    expect(contentScore('bodyFat', ['18,5 %', '18 %'])).toBeGreaterThan(0.8);
    expect(contentScore('exerciseName', ['Squat (barre)'], new Set(['squat barre']))).toBeGreaterThan(0.9);
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
    expect(detectDelimiter('"Nom; prénom",b,c\n1,2,3')).toBe(',');
    expect(formatOf({ name: 'Bilan.PDF', type: '' })).toBe('pdf');
    expect(formatOf({ name: 'x', type: 'text/csv' })).toBe('csv');
  });
});

// ───────────────────────────── 1. JSON ─────────────────────────────

describe('JSON : sauvegarde TrackLab (V10) et format alternatif', () => {
  it('reconnaît une sauvegarde TrackLab complète (remplacement après confirmation)', async () => {
    await logPastWorkout({
      startedAt: new Date(2026, 10, 18, 18).getTime(),
      title: null,
      templateId: null,
      entries: [{ exerciseId: 'seed-bench-press', sets: [{ weightKg: 80, addedWeightKg: 0, reps: 8, durationSec: 0, distanceMeters: null, rpe: null }] }],
    });
    const backup = JSON.parse(JSON.stringify(await exportAll())) as unknown;
    const a = analyzeJsonValue(backup, 'tracklab-backup.json');
    expect(a.kind).toBe('backup');
    expect(describeFile(a)).toBe('tracklab-backup.json — JSON · sauvegarde TrackLab complète');
  });

  it('importe un JSON d’une autre application (listes imbriquées, clés inconnues), sans doublon', async () => {
    const other = {
      app: 'AutreCarnet',
      exportedAt: '2026-11-25',
      user: { name: 'Athlète' },
      workouts: [
        {
          date: '2026-11-20T18:30:00',
          title: 'Push',
          exercises: [
            { name: 'Développé couché (barre)', sets: [{ weight: '80 kg', reps: 8, rpe: 8 }, { weight: 82.5, reps: 6 }] },
            { name: 'Élévations frontales', muscle: 'Épaules', sets: [{ weight: 10, reps: 12 }] },
          ],
        },
        { date: '2026-11-22T10:00:00', title: 'Jambes', exercises: [{ name: 'Squat (barre)', sets: [{ weight: 100, reps: 5 }] }] },
      ],
      measurements: [
        { day: '2026-11-20', bodyWeight: 80.4, fat: '18 %' },
        { day: '2026-11-22', bodyWeight: 80.1 },
      ],
    };
    const tables = tablesFromJson(other, 'autre.json');
    expect(tables.map((t) => t.name)).toEqual(['autre.json › workouts › exercises › sets', 'autre.json › measurements']);
    const a = analyzeJsonValue(other, 'autre.json', { knownExercises: await known() });
    expect(a.kind).toBe('data');
    expect(a.kinds).toEqual(['workouts', 'bodyMetrics']);
    expect(a.plan.sections[0]!.mapping).toMatchObject({ exerciseName: 'exercises name', sessionName: 'workouts title', weight: 'sets weight', reps: 'sets reps', rpe: 'sets rpe' });
    expect(a.plan.sessions.map((s) => [s.title, s.rows.length])).toEqual([
      ['Push', 3],
      ['Jambes', 1],
    ]);
    expect(a.plan.metrics).toEqual([
      { date: '2026-11-20', weightKg: 80.4, note: 'Masse grasse 18 %' },
      { date: '2026-11-22', weightKg: 80.1, note: '' },
    ]);

    expect(await importPlan(a)).toEqual({ workouts: 2, sets: 4, metrics: 2, exercisesCreated: 1, duplicates: 0 });
    const workouts = (await getFinishedWorkouts()).sort((x, y) => x.startedAt - y.startedAt);
    expect(workouts.map((w) => w.title)).toEqual(['Push', 'Jambes']);
    const push = await getSetsForWorkout(workouts[0]!.id);
    expect(push.map((s) => [s.exerciseId, s.weightKg, s.reps, s.rpe])).toEqual([
      ['seed-bench-press', 80, 8, 8],
      ['seed-bench-press', 82.5, 6, null],
      [expect.any(String), 10, 12, null],
    ]);
    const created = (await db.exercises.toArray()).find((e) => e.name === 'Élévations frontales')!;
    expect(created).toMatchObject({ isCustom: true, trackingMode: 'weighted', muscles: ['deltoid_lateral'] });
    // Réimport : rien n'est ajouté.
    expect(await importPlan(analyzeJsonValue(other, 'autre.json'))).toMatchObject({ workouts: 0, sets: 0, metrics: 0, duplicates: 4 });
  });

  it('une liste d’exercices seule devient des exercices (sans séance)', async () => {
    const a = analyzeJsonValue([{ exercise: 'Tirage poitrine prise serrée', category: 'Machines', muscles: ['Dorsaux', 'Biceps'] }, { exercise: 'Squat (barre)' }], 'exos.json');
    expect(a.kinds).toEqual(['exercises']);
    expect(await importPlan(a)).toMatchObject({ exercisesCreated: 1, workouts: 0 });
    expect((await db.exercises.toArray()).find((e) => e.name === 'Tirage poitrine prise serrée')).toMatchObject({ category: 'machine', muscles: ['lats', 'biceps'] });
  });
});

// ───────────────────────────── 2. CSV de séances ─────────────────────────────

describe('CSV de séances : séparateur « ; », colonnes dans le désordre', () => {
  const csv = [
    '\uFEFFReps;Charge (kg);Mouvement;Jour;N° série;Nom de la séance;Ressenti effort (RPE);Commentaire',
    '8;80,5;Développé couché (barre);20/11/2026 18:30;1;Push;8;"propre; contrôlé"',
    '6;82,5 kg;Développé couché (barre);20/11/2026 18:34;2;Push;9;',
    '12;;Pompes;20/11/2026 18:45;1;Push;;',
    '10;100;Squat (barre);22/11/2026 10:00;1;Jambes;7;',
  ].join('\r\n');

  it('retrouve chaque colonne par son en-tête et son contenu', async () => {
    const a = analyzeCsvText(csv, 'carnet.csv', { knownExercises: await known() });
    expect(a.kinds).toEqual(['workouts']);
    expect(a.plan.sections[0]!.mapping).toEqual({
      reps: 'Reps',
      weight: 'Charge (kg)',
      exerciseName: 'Mouvement',
      date: 'Jour',
      setNumber: 'N° série',
      sessionName: 'Nom de la séance',
      rpe: 'Ressenti effort (RPE)',
      notes: 'Commentaire',
    });
    expect(a.plan.sessions.map((s) => [s.title, s.rows.map((r) => [r.exercise, r.weightKg, r.reps, r.rpe])])).toEqual([
      [
        'Push',
        [
          ['Développé couché (barre)', 80.5, 8, 8],
          ['Développé couché (barre)', 82.5, 6, 9],
          ['Pompes', null, 12, null],
        ],
      ],
      ['Jambes', [['Squat (barre)', 100, 10, 7]]],
    ]);
    expect(await importPlan(a)).toEqual({ workouts: 2, sets: 4, metrics: 0, exercisesCreated: 0, duplicates: 0 });
    expect(await importPlan(analyzeCsvText(csv, 'carnet.csv'))).toMatchObject({ workouts: 0, duplicates: 2 });
  });

  it('sans en-tête : le contenu seul suffit (date, exercice connu, charge, reps)', async () => {
    const headerless = '2026-11-20 18:30,Squat (barre),100 kg,5 reps\n2026-11-20 18:35,Squat (barre),105 kg,3 reps\n';
    const a = analyzeCsvText(headerless, 'brut.csv', { knownExercises: await known() });
    expect(a.plan.sections[0]!.mapping).toMatchObject({ date: 'colonne 1', exerciseName: 'colonne 2', weight: 'colonne 3', reps: 'colonne 4' });
    expect(a.plan.sessions[0]!.rows.map((r) => [r.weightKg, r.reps])).toEqual([
      [100, 5],
      [105, 3],
    ]);
  });

  it('une ligne de synthèse « 4 séries » est développée en 4 séries', async () => {
    const summary = 'Date,Exercise,Sets,Reps,Weight (lbs)\n2026-11-20,Squat (barre),3,5,225\n';
    const a = analyzeCsvText(summary, 'summary.csv', { knownExercises: await known() });
    expect(a.plan.sessions[0]!.rows).toHaveLength(3);
    expect(a.plan.sessions[0]!.rows[0]).toMatchObject({ reps: 5, weightKg: 102 }); // 225 lb ≈ 102 kg
  });
});

describe('aller-retour avec les exports CSV de TrackLab', () => {
  it('le parseur universel relit les CSV de TrackLab comme l’import V10.1.2', async () => {
    const set = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });
    await logPastWorkout({
      startedAt: new Date(2026, 10, 18, 18).getTime(),
      title: 'Haut du corps',
      templateId: null,
      entries: [
        { exerciseId: 'seed-bench-press', sets: [set({ weightKg: 80, reps: 8, rpe: 8 }), set({ weightKg: 82.5, reps: 6 })] },
        { exerciseId: 'seed-pull-up', sets: [set({ addedWeightKg: 10, reps: 6 })] },
      ],
    });
    await logPastWorkout({ startedAt: new Date(2026, 10, 20, 9).getTime(), title: null, templateId: null, entries: [{ exerciseId: 'seed-sprint', sets: [set({ durationSec: 13.8, distanceMeters: 100 })] }] });
    await saveBodyMetric('2026-11-18', 80.4, 'Matin');
    const [exercises, workouts, templates, sets] = await Promise.all([db.exercises.toArray(), getFinishedWorkouts(), db.templates.toArray(), db.sets.toArray()]);
    const setsCsv = buildSetsCsv({ exercises, workouts, sets, templates, bodyweightKg: 80 });
    const bodyCsv = buildBodyweightCsv(await getBodyMetrics());

    const a = analyzeCsvText(setsCsv, 'seances.csv', { knownExercises: await known() });
    expect(a.kinds).toEqual(['workouts']);
    expect(a.plan.sessions).toEqual(parseSetsCsv(setsCsv).sessions);
    const b = analyzeCsvText(bodyCsv, 'biometrie.csv');
    expect(b.kinds).toEqual(['bodyMetrics']);
    expect(b.plan.metrics).toEqual(parseBodyweightCsv(bodyCsv).metrics);
  });
});

// ───────────────────────────── 3. CSV de biométrie ─────────────────────────────

describe('CSV de biométrie', () => {
  it('importe les pesées et la masse grasse, une par jour, sans doublon', async () => {
    const csv = 'Masse grasse (%)\tDate\tPoids corporel (kg)\tRemarque\n18,5 %\t2026-11-01\t81,2 kg\tMatin\n\t08/11/2026\t80,4\t\n';
    const a = analyzeCsvText(csv, 'balance.tsv');
    expect(a.kinds).toEqual(['bodyMetrics']);
    expect(a.plan.metrics).toEqual([
      { date: '2026-11-01', weightKg: 81.2, note: 'Matin · Masse grasse 18,5 %' },
      { date: '2026-11-08', weightKg: 80.4, note: '' },
    ]);
    expect(await importPlan(a)).toMatchObject({ metrics: 2, duplicates: 0 });
    expect((await getBodyMetrics()).map((m) => [m.date, m.weightKg])).toEqual([
      ['2026-11-01', 81.2],
      ['2026-11-08', 80.4],
    ]);
    expect(await importPlan(a)).toMatchObject({ metrics: 0, duplicates: 2 });
  });

  it('« Date ; Poids » sans exercice : une pesée, pas une charge', async () => {
    await saveBodyMetric('2026-11-01', 81.2);
    const a = analyzeCsvText('Date;Poids\n2026-11-01;81,2\n2026-11-02;81\n', 'poids.csv');
    expect(a.kinds).toEqual(['bodyMetrics']);
    expect(await importPlan(a)).toMatchObject({ metrics: 1, duplicates: 1 });
  });
});

// ───────────────────────────── 4. Bilan PDF simulé ─────────────────────────────

describe('PDF : texte positionné → lignes, colonnes et sections', () => {
  /** Morceaux de texte tels que pdf.js les rend (mots séparés, colonnes alignées sur X). */
  const item = (str: string, x: number, y: number, page = 1, size = 10): PdfTextItem => ({ str, x, y, width: str.length * size * 0.5, height: size, page });
  const words = (text: string, x: number, y: number, page = 1) => {
    const out: PdfTextItem[] = [];
    let cursor = x;
    for (const w of text.split(' ')) {
      out.push(item(w, cursor, y, page));
      cursor += w.length * 5 + 2.5; // espace d'une demi-lettre : même cellule
    }
    return out;
  };
  const bilan: PdfTextItem[] = [
    ...words('Bilan d’entraînement', 50, 800, 1),
    ...words('Séance du 20/11/2026 à 18:30 — Haut du corps', 50, 770),
    ...words('Exercice', 50, 740),
    ...words('Séries', 250, 740),
    ...words('Reps', 320, 740),
    ...words('Charge', 380, 740),
    ...words('Développé couché (barre)', 50, 722),
    item('4', 262, 722.4),
    item('8', 328, 722),
    ...words('80 kg', 384, 721.8),
    ...words('Tractions', 50, 704),
    item('3', 262, 704),
    item('10', 326, 704),
    ...words('+10 kg', 380, 704),
    ...words('Poids : 80,4 kg', 50, 670),
    ...words('Masse grasse : 18 %', 50, 655),
    ...words('Séance du 22/11/2026 — Jambes', 50, 800, 2),
    ...words('Squat (barre) : 5 x 5 à 100 kg', 50, 780, 2),
    ...words('Page 2', 280, 40, 2),
  ];

  it('reconstruit les lignes (Y) et les cellules (X), mots regroupés', () => {
    const lines = pdfItemsToLines(bilan);
    expect(lines[1]!.cells.map((c) => c.text)).toEqual(['Séance du 20/11/2026 à 18:30 — Haut du corps']);
    expect(lines[2]!.cells.map((c) => c.text)).toEqual(['Exercice', 'Séries', 'Reps', 'Charge']);
    expect(lines[3]!.cells.map((c) => c.text)).toEqual(['Développé couché (barre)', '4', '8', '80 kg']);
    const tables = pdfLinesToTables(lines, 'bilan.pdf');
    expect(tables.map((t) => t.name)).toEqual(['bilan.pdf › tableau 1', 'bilan.pdf › texte libre', 'bilan.pdf › mesures']);
    expect(tables[0]!.header).toEqual(['Exercice', 'Séries', 'Reps', 'Charge', 'Date de la séance', 'Nom de la séance']);
    expect(tables[0]!.rows[1]).toEqual(['Tractions', '3', '10', '+10 kg', '2026-11-20 18:30', 'Haut du corps']);
  });

  it('classe le bilan (séances + biométrie) et l’importe dans le Carnet', async () => {
    const a = analyzePdfItems(bilan, 'bilan.pdf', { knownExercises: await known() });
    expect(a.format).toBe('pdf');
    expect(a.kinds).toEqual(['workouts', 'bodyMetrics']);
    expect(describeFile(a)).toBe('bilan.pdf — PDF · séances + biométrie');
    expect(a.plan.sessions.map((s) => [s.title, s.rows.length])).toEqual([
      ['Haut du corps', 7], // 4 + 3 séries développées
      ['Jambes', 5],
    ]);
    expect(a.plan.metrics).toEqual([{ date: '2026-11-20', weightKg: 80.4, note: 'Masse grasse 18 %' }]);

    const totals = await importPlan(a);
    expect(totals).toEqual({ workouts: 2, sets: 12, metrics: 1, exercisesCreated: 0, duplicates: 0 });
    expect(formatImportTotals(totals)).toBe('2 séances (12 séries), 1 pesée biométrique, 0 exercice importés.');
    const upper = (await getFinishedWorkouts()).find((w) => w.title === 'Haut du corps')!;
    const sets = await getSetsForWorkout(upper.id);
    expect(sets.filter((s) => s.exerciseId === 'seed-pull-up').map((s) => [s.addedWeightKg, s.reps, s.bodyweightKg])).toEqual([
      [10, 10, 80.4],
      [10, 10, 80.4],
      [10, 10, 80.4],
    ]);
    expect(await importPlan(a)).toMatchObject({ workouts: 0, metrics: 0, duplicates: 3 });
  });

  it('un document sans données reconnues est signalé, sans rien importer', () => {
    const a = analyzePdfItems([...words('Facture n° 42', 50, 800), ...words('Total 19,90 €', 50, 780)], 'facture.pdf');
    expect(a.kind).toBe('unknown');
    expect(describeFile(a)).toBe('facture.pdf — PDF · aucune donnée reconnue');
    expect(analyzeCsvText('Nom;Ville\nAna;Lyon\n', 'contacts.csv').kind).toBe('unknown');
    expect(mapColumns({ name: 'x', header: ['Mouvement', 'Ville'], rows: [['Squat', 'Lyon']] }).exerciseName).toBe(0);
  });
});

// ───────────────────────────── Réglages ─────────────────────────────

describe('Réglages : sélecteur multi-format et extraction PDF hors ligne', () => {
  it('accepte .json, .csv et .pdf, plusieurs fichiers ; pdf.js chargé à la demande, worker local précaché', async () => {
    const view = (await import('../views/SettingsView.tsx?raw')).default as string;
    expect(view).toContain('accept=".json,.csv,.pdf,application/json,text/csv,application/pdf"');
    expect(view).toContain("await import('../utils/pdfText')");
    expect(view).toContain('formatImportTotals(totals)');
    const pdf = (await import('../utils/pdfText.ts?raw')).default as string;
    expect(pdf).toContain("import('pdfjs-dist/build/pdf.worker.min.mjs?url')");
    expect(pdf).toContain('useWorkerFetch: false');
    expect(pdf).not.toMatch(/cMapUrl|standardFontDataUrl|https?:/);
    const config = (await import('../../vite.config.ts?raw')).default as string;
    expect(config).toContain("'**/*.{js,mjs,css,html,svg,png,ico,webmanifest}'");
  });
});
