import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addExercise,
  addSet,
  db,
  exportAll,
  getMuscleFatigue,
  getSetsForWorkout,
  guessMusclesFromName,
  importAll,
  importCsvSessions,
  logPastWorkout,
  parseExportPayload,
  startWorkout,
  syncSeedExercises,
  updateSet,
} from '../db/database';
import { computePersonalRecords } from '../utils/progression';
import { weeklyTraining } from '../utils/weekly';
import { bestSet, copyValues, formatBestSet, sameValues } from '../utils/sessionAids';
import { canShareFiles, readSharePreference, shareOrDownload } from '../utils/download';
import type { WorkoutSet } from '../types/workout';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

const set = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });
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
  completedAt: Date.now(),
  ...o,
});

describe('séries d’échauffement « W » (v11.3)', () => {
  it('jamais un record : une montée en charge d’échauffement ne bat pas le PR', () => {
    const sets = [ws({ weightKg: 100, reps: 5, isWarmup: true }), ws({ weightKg: 80, reps: 8 })];
    const max = computePersonalRecords(sets, 'weighted').find((r) => r.kind === 'maxWeight');
    expect(max?.value).toBe(80);
    expect(computePersonalRecords([ws({ weightKg: 60, reps: 10, isWarmup: true })], 'weighted')).toEqual([]);
  });

  it('hors fatigue musculaire et hors bilan de la semaine', async () => {
    const now = Date.now();
    const w = await logPastWorkout({
      startedAt: now - 3_600_000,
      title: null,
      templateId: null,
      entries: [{ exerciseId: 'seed-bench-press', sets: [set({ weightKg: 40, reps: 10 }), set({ weightKg: 40, reps: 10 })] }],
    });
    const sets = await getSetsForWorkout(w.id);
    const before = (await getMuscleFatigue(now)).chest_mid.percent;
    expect(before).toBeGreaterThan(0);
    for (const s of sets) await updateSet(s.id, { isWarmup: true });
    expect((await getMuscleFatigue(now)).chest_mid.percent).toBe(0);
    const exercises = new Map((await db.exercises.toArray()).map((e) => [e.id, e]));
    expect(weeklyTraining(await getSetsForWorkout(w.id), exercises, 75, now).sets).toBe(0);
  });

  it('se marque et se démarque sur une série, survit à la validation et à la sauvegarde JSON (format 15)', async () => {
    const w = await startWorkout();
    const s = await addSet(w.id, 'seed-bench-press', { weightKg: 40, reps: 12 });
    await updateSet(s.id, { isWarmup: true });
    await updateSet(s.id, { completed: true });
    expect((await db.sets.get(s.id))).toMatchObject({ isWarmup: true, completed: true });
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(17);
    const json = JSON.parse(JSON.stringify(exported));
    await db.sets.clear();
    await importAll(parseExportPayload(json));
    expect((await db.sets.get(s.id))?.isWarmup).toBe(true);
    await updateSet(s.id, { isWarmup: false });
    expect((await db.sets.get(s.id))?.isWarmup).toBe(false);
  });
});

describe('saisie rapide et repère « Précédent » (v11.3)', () => {
  it('meilleure série de la séance précédente, hors échauffement', () => {
    const weighted = [ws({ weightKg: 100, reps: 3, isWarmup: true }), ws({ weightKg: 65, reps: 8 }), ws({ weightKg: 65, reps: 10 }), ws({ weightKg: 60, reps: 12 })];
    expect(formatBestSet(bestSet(weighted, 'weighted')!, 'weighted')).toBe('10 réps × 65 kg');
    const pullUps = [ws({ addedWeightKg: 0, reps: 12 }), ws({ addedWeightKg: 10, reps: 6 })];
    expect(formatBestSet(bestSet(pullUps, 'bodyweight')!, 'bodyweight')).toBe('6 réps · lest +10 kg');
    expect(formatBestSet(ws({ reps: 15 }), 'bodyweight')).toBe('15 réps · poids du corps');
    const sprints = [ws({ durationSec: 14.2, distanceMeters: 100 }), ws({ durationSec: 13.8, distanceMeters: 100 })];
    expect(bestSet(sprints, 'timed')?.durationSec).toBe(13.8);
    expect(formatBestSet(ws({ durationSec: 90 }), 'timed')).toBe('1:30');
    expect(bestSet([ws({ isWarmup: true, weightKg: 40, reps: 10 })], 'weighted')).toBeNull();
  });

  it('dupliquer la série précédente : valeurs recopiées, RPE et validation exclus', () => {
    const source = ws({ weightKg: 82.5, reps: 6, rpe: 9 });
    expect(copyValues(source)).toEqual({ weightKg: 82.5, addedWeightKg: 0, reps: 6, durationSec: 0, distanceMeters: null });
    expect(sameValues(source, ws({ weightKg: 82.5, reps: 6 }))).toBe(true);
    expect(sameValues(source, ws({ weightKg: 80, reps: 6 }))).toBe(false);
  });

  it('interface : bouton Échauff., ±2,5 kg / ±1 rép, duplication, lest libre, repère sous le titre', async () => {
    const row = (await import('../components/SetLoggerRow.tsx?raw')).default as string;
    expect(row).toContain('const toggleWarmup = () => onChange({ isWarmup: !set.isWarmup });');
    expect(row).toContain("{set.isWarmup ? 'Échauff.' : index + 1}");
    expect(row).toContain('label="Poids" unit="kg" value={set.weightKg} step={2.5}');
    expect(row).toContain('label="Répétitions" unit="réps" value={set.reps} step={1}');
    expect(row).toContain('Dupliquer la série précédente');
    expect(row).toContain('<Stepper label="Lest" unit="kg de lest" value={set.addedWeightKg} step={1.25}');
    const view = (await import('../views/WorkoutActiveView.tsx?raw')).default as string;
    expect(view).toMatch(/<\/header>\s*\{\/\*[^*]*\*\/\}\s*<p className="exercise-prev num">\s*\{prevBest\s*\?\s*`Dernière fois : \$\{cardio \? .*formatBestSet\(prevBest, mode\)\}`/);
    expect(view).toContain('previousInSession={i > 0 ? group.sets[i - 1] : undefined}');
  });
});

describe('partage natif des exports (v11.3)', () => {
  const original = { navigator: globalThis.navigator, document: globalThis.document, window: globalThis.window };
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'navigator', { value: original.navigator, configurable: true, writable: true });
    Object.assign(globalThis, { document: original.document, window: original.window });
  });
  const mockNavigator = (share: (data: { files: File[] }) => Promise<void>, acceptJson = true) => {
    const canShare = (data: { files: File[] }) => data.files.every((f) => acceptJson || f.type !== 'application/json');
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/131.0 Mobile', canShare, share }, configurable: true, writable: true });
  };
  const mockDownload = () => {
    const clicks: string[] = [];
    const link = { click: () => clicks.push(link.download), remove: () => undefined, style: {}, href: '', download: '', rel: '' };
    Object.assign(globalThis, { document: { createElement: () => link, body: { append: () => undefined } }, window: { setTimeout: () => 0 } });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    return clicks;
  };

  it('partage le fichier quand c’est possible ; sinon téléchargement automatique', async () => {
    const shared: File[] = [];
    mockNavigator(async (data) => void shared.push(...data.files));
    const clicks = mockDownload();
    expect(canShareFiles()).toBe(true);
    expect(await shareOrDownload('tracklab-seances.csv', '\uFEFFDate;Séance\r\n', 'text/csv;charset=utf-8;', true)).toBe('shared');
    expect(shared[0]?.name).toBe('tracklab-seances.csv');
    expect(shared[0]?.size).toBeGreaterThan(3);
    expect(clicks).toEqual([]);
    expect(await shareOrDownload('tracklab-seances.csv', 'x', 'text/csv;charset=utf-8;', false)).toBe('downloaded');
    expect(clicks).toEqual(['tracklab-seances.csv']);
  });

  it('annulation : rien n’est téléchargé ; échec du partage : repli sur le téléchargement', async () => {
    const clicks = mockDownload();
    mockNavigator(() => Promise.reject(new DOMException('annulé', 'AbortError')));
    expect(await shareOrDownload('a.pdf', new Uint8Array([37, 80, 68, 70]), 'application/pdf', true)).toBe('cancelled');
    expect(clicks).toEqual([]);
    mockNavigator(() => Promise.reject(new DOMException('activation expirée', 'NotAllowedError')));
    expect(await shareOrDownload('a.pdf', new Uint8Array([37, 80, 68, 70]), 'application/pdf', true)).toBe('downloaded');
    expect(clicks).toEqual(['a.pdf']);
  });

  it('JSON refusé par le partage : réessayé en texte, nom .json conservé ; partage par défaut sur Android', async () => {
    const shared: File[] = [];
    mockNavigator(async (data) => void shared.push(...data.files), false);
    mockDownload();
    expect(await shareOrDownload('tracklab-backup.json', '{"app":"TrackLab"}', 'application/json', true)).toBe('shared');
    expect(shared[0]).toMatchObject({ name: 'tracklab-backup.json', type: 'text/plain' });
    expect(readSharePreference()).toBe(true);
  });

  it('Réglages : interrupteur de partage, pastille après 7 jours sans sauvegarde', async () => {
    const view = (await import('../views/SettingsView.tsx?raw')).default as string;
    expect(view).toContain('Partager les exports');
    expect(view).toContain('{shareSupported && (');
    expect(view).toContain('className="backup-dot"');
    const exp = (await import('../utils/export.ts?raw')).default as string;
    expect(exp).toContain('export const BACKUP_REMINDER_DAYS = 7;');
  });
});

describe('exercices personnalisés : muscle principal obligatoire (v11.3)', () => {
  it('refusé sans muscle ; accepté avec un muscle principal', async () => {
    await expect(addExercise({ name: 'Mystère', category: 'machine', muscles: [], trackingMode: 'weighted' })).rejects.toThrow(/muscle principal/);
    await expect(addExercise({ name: 'Mystère', category: 'machine', muscles: ['wings' as never], trackingMode: 'weighted' })).rejects.toThrow(/muscle principal/);
    expect((await addExercise({ name: 'Mystère', category: 'machine', muscles: ['lats'], trackingMode: 'weighted' })).muscles).toEqual(['lats']);
  });

  it('import sans colonne « muscle » : muscle déduit du nom, jamais d’exercice orphelin', async () => {
    const known = await db.exercises.toArray();
    expect(guessMusclesFromName('Tirage unilatéral à la poulie', 'weighted', known)).toEqual(['lats']);
    expect(guessMusclesFromName('Curl araignée', 'weighted', known)).toEqual(['biceps']);
    expect(guessMusclesFromName('Mollets à la Smith', 'weighted', known)).toEqual(['calves']);
    expect(guessMusclesFromName('Développé haltères neutre', 'weighted', known)).toEqual(['chest_mid']);
    expect(guessMusclesFromName('Burpees boxe', 'bodyweight', known)).toEqual(['quads']); // « burpees » : exercice connu
    expect(guessMusclesFromName('Zumba', 'timed', known)).toEqual(['quads']);
    const r = await importCsvSessions([
      { title: 'Test', startedAt: Date.now(), endedAt: Date.now(), rows: [{ at: Date.now(), exercise: 'Machine mystère', category: '', muscle: '', weightKg: 30, addedWeightKg: null, reps: 10, durationSec: null, distanceMeters: null, rpe: null }] },
    ]);
    expect(r.exercisesCreated).toBe(1);
    expect((await db.exercises.toArray()).find((e) => e.name === 'Machine mystère')?.muscles.length).toBeGreaterThan(0);
  });

  it('créateur : bouton inactif tant que le muscle principal n’est pas choisi', async () => {
    const creator = (await import('../components/ExerciseCreator.tsx?raw')).default as string;
    expect(creator).toContain('disabled={!hasPrimary || !name.trim()}');
  });
});
