import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addSet, db, logPastWorkout, parseExportPayload, saveBodyMetric, startWorkout, syncSeedExercises, syncSeedTemplates, updateSet } from '../db/database';
import { exportBodyMetricsCsv, exportFullBackupJson, exportWorkoutsCsv } from '../db/exports';
import { CSV_MIME, downloadFile, fileBody, isAndroid, REVOKE_DELAY_MS, toDataUrl } from '../utils/download';
import type { ExportFile } from '../db/exports';

/** Contenu texte d'un export (JSON, CSV). */
const text = (file: ExportFile) => {
  if (typeof file.content !== 'string') throw new Error('contenu binaire inattendu');
  return file.content;
};

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
  await syncSeedTemplates();
});

const set = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });
const NOW = new Date(2026, 10, 28, 9, 0).getTime();

/** Lignes de données d'un CSV (BOM et en-tête retirés). */
const dataLines = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean).slice(1);

describe('exports de Réglages (v10.3.1) : les données saisies sont bien dans les fichiers', () => {
  it('séance + séries + pesée → JSON, CSV des séances et CSV de biométrie remplis', async () => {
    await logPastWorkout({
      startedAt: new Date(2026, 10, 27, 18, 30).getTime(),
      title: 'Haut du corps',
      templateId: null,
      entries: [
        { exerciseId: 'seed-bench-press', sets: [set({ weightKg: 80, reps: 8, rpe: 8 }), set({ weightKg: 82.5, reps: 6 })] },
        { exerciseId: 'seed-pull-up', sets: [set({ addedWeightKg: 10, reps: 6 })] },
      ],
    });
    await saveBodyMetric('2026-11-27', 80.4, 'Matin');

    // 1. Sauvegarde JSON complète.
    const json = await exportFullBackupJson(NOW);
    expect(json.fileName).toBe('tracklab-backup-2026-11-28.json');
    expect(json.empty).toBe(false);
    const payload = JSON.parse(text(json)) as { workouts: unknown[]; sets: unknown[]; bodyMetrics: { date: string; weightKg: number }[] };
    expect(payload.workouts).toHaveLength(1);
    expect(payload.sets).toHaveLength(3);
    expect(payload.bodyMetrics).toEqual([expect.objectContaining({ date: '2026-11-27', weightKg: 80.4, note: 'Matin' })]);
    expect(parseExportPayload(payload).sets).toHaveLength(3); // relisible (somme de contrôle valide)
    expect(json.summary).toBe('Exporté : 1 séance, 3 séries, 1 pesée.');

    // 2. CSV des séances : BOM, en-tête, une ligne par série validée.
    const sets = await exportWorkoutsCsv(NOW);
    expect(sets.fileName).toBe('tracklab-seances-2026-11-28.csv');
    expect(text(sets).startsWith('\uFEFFDate;Séance;Exercice;')).toBe(true);
    expect(sets.mimeType).toBe('text/csv;charset=utf-8;');
    expect(text(sets).length).toBeGreaterThan(200);
    const lines = dataLines(text(sets));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^2026-11-27 18:3\d;Haut du corps;Développé couché \(barre\);Poids libres;Pectoraux · faisceau sternal;1;80;;8;/);
    expect(lines[2]).toContain('Tractions');
    expect(sets.summary).toBe('Exporté : 1 séance, 3 séries.');

    // 3. CSV de biométrie.
    const body = await exportBodyMetricsCsv(NOW);
    expect(body.fileName).toBe('tracklab-biometrie-2026-11-28.csv');
    expect(text(body).startsWith('\uFEFFDate;Poids (kg);')).toBe(true);
    expect(dataLines(text(body))).toEqual(['2026-11-27;80,4;80,4;Matin']);
    expect(body.summary).toBe('Exporté : 1 pesée.');
  });

  it('séance en cours : ses séries validées sont exportées, les autres signalées', async () => {
    const w = await startWorkout();
    const done = await addSet(w.id, 'seed-bench-press', { weightKg: 60, reps: 10 });
    await updateSet(done.id, { completed: true });
    await addSet(w.id, 'seed-bench-press', { weightKg: 60, reps: 10 });
    const csv = await exportWorkoutsCsv(NOW);
    expect(dataLines(text(csv))).toHaveLength(1);
    expect(csv.summary).toBe('Exporté : 1 séance, 1 série. 1 série non validée non exportée (cochez-les pour les inclure).');
    const json = await exportFullBackupJson(NOW);
    expect((JSON.parse(text(json)) as { sets: unknown[] }).sets).toHaveLength(2); // la sauvegarde garde tout
    expect(json.summary).toContain('(+ la séance en cours)');
  });

  it('base réellement vide : fichiers valides mais avertissement explicite', async () => {
    for (const file of [await exportFullBackupJson(NOW), await exportWorkoutsCsv(NOW), await exportBodyMetricsCsv(NOW)]) {
      expect(file.empty).toBe(true);
      expect(file.summary).toMatch(/rien n'est enregistré dans ce navigateur/);
      expect(text(file).length).toBeGreaterThan(0);
    }
  });
});

describe('téléchargement fiable sur Android Chrome', () => {
  const original = { document: globalThis.document, window: globalThis.window };
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.assign(globalThis, original);
  });

  it('l’URL du Blob n’est révoquée qu’après 15 s, jamais juste après le clic', async () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const remove = vi.fn();
    const link = { click, remove, style: {} as Record<string, string>, href: '', download: '', rel: '' };
    Object.assign(globalThis, {
      document: { createElement: () => link, body: { append: vi.fn() } },
      window: { setTimeout: (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms) },
    });
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:tracklab/1');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    downloadFile('tracklab-seances.csv', '\uFEFFDate;Séance\r\n', 'text/csv;charset=utf-8');
    const blob = create.mock.calls[0]![0] as Blob;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM UTF-8 bien présent dans le fichier
    expect(blob.size).toBe(3 + new TextEncoder().encode('Date;Séance\r\n').length);
    expect(blob.size).toBeGreaterThan(0);
    expect(link.download).toBe('tracklab-seances.csv');
    expect(click).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(REVOKE_DELAY_MS - 1);
    expect(revoke).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith('blob:tracklab/1');
    expect(REVOKE_DELAY_MS).toBe(15_000);
  });

  it('Réglages passe par les trois exports et affiche le décompte', async () => {
    const view = (await import('../views/SettingsView.tsx?raw')).default as string;
    for (const fn of ['exportFullBackupJson', 'exportWorkoutsCsv', 'exportBodyMetricsCsv', 'exportReportPdf']) expect(view).toContain(`runExport(${fn}`);
    expect(view).toContain("showToast(result === 'shared' ? file.summary.replace(/^Exporté/, 'Partagé') : file.summary, file.empty)");
    expect(view).toContain('shareOrDownload(file.fileName, file.content, file.mimeType, shareExports)');
    expect(view).not.toContain('revokeObjectURL'); // un seul téléchargement : src/utils/download.ts
    expect(view).toContain('runExport(exportReportPdf)');
    expect(view).toContain('Bilan complet (PDF)');
  });
});

describe('CSV : BOM unique et téléchargement Android sans Blob', () => {
  const original = { document: globalThis.document, window: globalThis.window, navigator: globalThis.navigator };
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'navigator', { value: original.navigator, configurable: true, writable: true });
    Object.assign(globalThis, { document: original.document, window: original.window });
  });

  it('le BOM est ajouté s’il manque et jamais doublé', () => {
    expect(fileBody('Date;Poids\r\n', CSV_MIME)).toBe('\uFEFFDate;Poids\r\n');
    expect(fileBody('\uFEFFDate;Poids\r\n', CSV_MIME)).toBe('\uFEFFDate;Poids\r\n');
    expect(fileBody('{"a":1}', 'application/json')).toBe('{"a":1}');
  });

  it('Android : le CSV part en URL data: complète (contenu inclus), lien attaché avant le clic', async () => {
    const events: string[] = [];
    const link = { click: () => events.push('click'), remove: () => events.push('remove'), style: {} as Record<string, string>, href: '', download: '', rel: '' };
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0 Mobile' }, configurable: true, writable: true });
    Object.assign(globalThis, {
      document: { createElement: () => link, body: { append: () => events.push('append') } },
      window: { setTimeout: (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms) },
    });
    const create = vi.spyOn(URL, 'createObjectURL');
    expect(isAndroid()).toBe(true);

    const file = await exportBodyMetricsCsv(NOW);
    await saveBodyMetric('2026-11-27', 80.4);
    const filled = await exportBodyMetricsCsv(NOW);
    vi.useFakeTimers(); // après les accès à la base (fake-indexeddb utilise les minuteurs)
    downloadFile(filled.fileName, filled.content, filled.mimeType);
    expect(events).toEqual(['append', 'click']);
    expect(create).not.toHaveBeenCalled();
    expect(link.href.startsWith('data:text/csv;charset=utf-8;base64,')).toBe(true);
    const decoded = new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from(atob(link.href.split(',')[1]!), (c) => c.charCodeAt(0)));
    expect(decoded.startsWith('\uFEFFDate;Poids (kg);')).toBe(true);
    expect(decoded).toContain('2026-11-27;80,4');
    expect(decoded.match(/\uFEFF/g)).toHaveLength(1);
    vi.advanceTimersByTime(REVOKE_DELAY_MS);
    expect(events).toEqual(['append', 'click', 'remove']);
    expect(file.empty).toBe(true);
    expect(toDataUrl('é', 'text/plain')).toBe('data:text/plain;base64,w6k=');
  });
});
