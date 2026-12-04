import { describe, expect, it } from 'vitest';
import { SEED_EXERCISES } from '../db/seed';
import { EXERCISE_CATEGORIES, MUSCLE_GROUPS, TEMPLATE_ENVIRONMENTS, TRACKING_MODES } from '../types/workout';
import { MUSCLE_ROLES, orderedMuscles } from '../utils/muscleRoles';
import { RECORD_LABELS } from '../utils/progression';
import { formatSetSummary } from '../utils/metrics';
import { SETS_CSV_HEADER } from '../utils/export';
import { parseSetsCsv } from '../utils/csvImport';
import { analyzeCsvText } from '../utils/universalImporter';
import { parseSensations } from '../copilot/sensations';

/** Textes affichés (JSX et chaînes) d'un fichier, sans commentaires ni imports. */
const visibleText = (code: string) =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/^import .*$/gm, '');

describe('français clair (v11.4) : plus de PR, RPE, 1RM, PDC ni W à l’écran', () => {
  const files = [
    '../components/SetLoggerRow.tsx',
    '../components/SetDraftEditor.tsx',
    '../components/CopilotDock.tsx',
    '../components/BiometricsCard.tsx',
    '../components/PastWorkoutEditor.tsx',
    '../views/WorkoutActiveView.tsx',
    '../views/ProgressionView.tsx',
    '../views/AnatomyView.tsx',
    '../views/HistoryView.tsx',
    '../views/RouteView.tsx',
    '../views/SettingsView.tsx',
  ];

  it.each(files)('%s : aucun sigle visible', async (file) => {
    const code = visibleText((await import(`${file}?raw`)).default as string);
    // Texte JSX entre balises, et chaînes affichées.
    expect(code).not.toMatch(/>[^<{]*\b(PR|RPE|1RM|PDC|BW)\b[^<]*</);
    expect(code).not.toMatch(/['`"][^'`"\n]*\b(RPE|1RM|PDC)\b[^'`"\n]*['`"]/);
    expect(code).not.toMatch(/'W'/);
    expect(code).not.toMatch(/Sensation globale/);
  });

  it('libellés français : Record, Effort (légende 1 → 10), Max estimé, Échauff., Poids du corps, réps', async () => {
    const row = (await import('../components/SetLoggerRow.tsx?raw')).default as string;
    for (const t of ['            Record\n', '<span className="rpe-label">Effort</span>', '1 = très facile · 10 = effort max', "'Échauff.'", 'Échauff.\n', 'Poids du corps <span', 'unit="réps"']) expect(row).toContain(t);
    expect(RECORD_LABELS.oneRepMax).toBe('Max estimé');
    expect(formatSetSummary({ weightKg: 0, addedWeightKg: 10, reps: 6, durationSec: 0 }, 'bodyweight')).toBe('Poids du corps +10 kg × 6');
    const progression = (await import('../views/ProgressionView.tsx?raw')).default as string;
    for (const t of ["label: 'Max estimé'", 'Réps max', '<span className="pr-badge">Record</span>']) expect(progression).toContain(t);
    const anatomy = (await import('../views/AnatomyView.tsx?raw')).default as string;
    expect(anatomy).toContain('Record : {record}');
    expect(anatomy).toContain('(max estimé)');
  });

  it('séance : « Dernière fois » sous le titre, bouton Échauff. sur la ligne ouverte', async () => {
    const view = (await import('../views/WorkoutActiveView.tsx?raw')).default as string;
    expect(view).toContain(': formatBestSet(prevBest, mode)}`');
    expect(view).toContain('`Dernière fois : ${cardio ?');
    const row = (await import('../components/SetLoggerRow.tsx?raw')).default as string;
    expect(row).toMatch(/className=\{`warmup-toggle[^`]*`\} aria-pressed=\{Boolean\(set\.isWarmup\)\} onClick=\{toggleWarmup\}/);
    expect(row).toContain('Séance passée : ');
  });

  it('CSV : en-têtes français à l’export, anciens « RPE » / « 1RM » toujours relus', () => {
    expect(SETS_CSV_HEADER).toContain('Effort (1-10)');
    expect(SETS_CSV_HEADER).toContain('Max estimé (kg)');
    expect(SETS_CSV_HEADER.join(';')).not.toMatch(/RPE|1RM/);
    const now = '2026-11-20 18:30';
    for (const header of ['RPE', 'Effort (1-10)']) {
      const csv = `Date;Séance;Exercice;Poids (kg);Répétitions;${header}\n${now};Push;Développé couché (barre);80;8;9\n`;
      expect(parseSetsCsv(csv).sessions[0]?.rows[0]?.rpe, header).toBe(9);
      expect(analyzeCsvText(csv, 'x.csv').plan.sessions[0]?.rows[0]?.rpe, header).toBe(9);
    }
    // « 10 réps » est compris comme des répétitions.
    expect(analyzeCsvText('2026-11-20 18:30,Squat (barre),100 kg,5 réps\n', 'x.csv', { knownExercises: ['Squat (barre)'] }).plan.sessions[0]?.rows[0]?.reps).toBe(5);
  });

  it('copilote : « crampes aux avant-bras » ne vise pas un exercice qui contient « bras »', () => {
    const review = parseSensations("J'étais mort, crampes aux avant-bras, impossible de tenir l'haltère au curl marteau", SEED_EXERCISES)!;
    expect(review.exerciseNotes.map((n) => n.exerciseId)).toEqual(['seed-hammer-curl']);
    expect(review.extraMuscles).toContain('forearms');
    // Le mot « bras » seul n'est pas « avant-bras » : un exercice au nom proche reste reconnaissable.
    expect(parseSensations('Les épaules brûlaient au vélo à bras', SEED_EXERCISES)?.exerciseNotes.map((n) => n.exerciseId)).toEqual(['seed-arm-bike']);
  });
});

describe('bibliothèque : parc complet d’un club (v11.4)', () => {
  const byId = new Map(SEED_EXERCISES.map((e) => [e.id, e]));
  const added = [
    'incline-converging-press', 'decline-machine-press', 'smith-bench-press', 'smith-incline-press', 'high-cable-fly', 'low-cable-fly', 'cable-chest-press', 'seated-dip-machine',
    'single-arm-pulldown', 'high-row-machine', 'iso-lat-pulldown', 'single-arm-cable-row', 'low-row-machine', 'chest-supported-row', 'pendlay-row', 'assisted-pull-up', 'barbell-shrug', 'machine-shrug', 'back-extension-machine',
    'smith-shoulder-press', 'converging-shoulder-press', 'viking-press', 'seated-lateral-raise', 'plate-front-raise', 'cable-reverse-fly', 'cable-external-rotation',
    'ez-curl', 'machine-preacher-curl', 'spider-curl', 'cable-hammer-curl', 'single-arm-pushdown', 'triceps-extension-machine', 'triceps-press-machine', 'cable-kickback', 'close-grip-bench', 'reverse-wrist-curl', 'wrist-roller',
    'goblet-squat', 'pendulum-squat', 'v-squat', 'belt-squat', 'horizontal-leg-press', 'single-leg-press', 'sissy-squat', 'reverse-lunge', 'step-up', 'stiff-leg-deadlift', 'standing-leg-curl', 'glute-ham-raise', 'reverse-hyper', 'glute-press', 'standing-abduction', 'cable-glute-kickback', 'db-calf-raise',
    'ring-muscle-up', 'ring-dip', 'archer-push-up', 'clap-push-up', 'front-lever', 'hanging-knee-raise', 'lying-leg-raise', 'reverse-crunch', 'russian-twist', 'pallof-press', 'side-bend', 'hollow-hold',
    'incline-walk', 'curved-treadmill', 'arm-bike', 'assault-bike', 'double-unders', 'sled-push', 'wall-ball', 'battle-ropes',
  ].map((s) => `seed-${s}`);

  it('au moins 190 exercices (211 depuis la V12.2), aucun doublon d’identifiant ni de nom', () => {
    expect(SEED_EXERCISES.length).toBeGreaterThanOrEqual(190);
    expect(new Set(SEED_EXERCISES.map((e) => e.id)).size).toBe(SEED_EXERCISES.length);
    expect(new Set(SEED_EXERCISES.map((e) => e.name.toLowerCase())).size).toBe(SEED_EXERCISES.length);
    expect(added).toHaveLength(74);
  });

  it('chaque nouvel exercice est complet et anatomiquement cohérent', () => {
    for (const id of added) {
      const e = byId.get(id)!;
      expect(e, id).toBeDefined();
      expect(EXERCISE_CATEGORIES).toContain(e.category);
      expect(TRACKING_MODES).toContain(e.trackingMode);
      expect(TEMPLATE_ENVIRONMENTS).toContain(e.environment);
      expect(typeof e.tracksDistance).toBe('boolean');
      expect(e).toMatchObject({ isCustom: false, createdAt: 0 });
      const roles = Object.entries(e.muscleRoles ?? {});
      expect(roles.filter(([, r]) => r === 'primary').length, id).toBeGreaterThan(0);
      for (const [m, r] of roles) {
        expect(MUSCLE_GROUPS).toContain(m);
        expect(MUSCLE_ROLES).toContain(r);
      }
      expect(e.muscles).toEqual(orderedMuscles(e.muscleRoles!));
    }
  });

  it('cohérence anatomique : tirages et curls avec avant-bras, distance sur les cardios de déplacement', () => {
    for (const id of ['single-arm-pulldown', 'high-row-machine', 'pendlay-row', 'assisted-pull-up', 'ez-curl', 'spider-curl', 'cable-hammer-curl', 'barbell-shrug'])
      expect(byId.get(`seed-${id}`)?.muscleRoles?.forearms, id).toBeDefined();
    for (const id of ['incline-walk', 'curved-treadmill', 'sled-push', 'assault-bike']) expect(byId.get(`seed-${id}`)?.tracksDistance, id).toBe(true);
    expect(byId.get('seed-front-lever')?.trackingMode).toBe('timed');
    expect(byId.get('seed-wall-ball')?.trackingMode).toBe('weighted');
    expect(byId.get('seed-glute-press')?.muscleRoles?.glutes).toBe('primary');
    expect(byId.get('seed-close-grip-bench')?.muscleRoles?.triceps_lateral).toBe('primary');
  });
});
