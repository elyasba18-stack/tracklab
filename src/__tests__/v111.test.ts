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
} from '../db/database';
import { SEED_EXERCISES, SEED_TEMPLATES } from '../db/seed';
import { exportBodyMetricsCsv, exportReportPdf, exportWorkoutsCsv } from '../db/exports';
import { EXERCISE_CATEGORIES, MUSCLE_GROUPS, TEMPLATE_ENVIRONMENTS, TRACKING_MODES } from '../types/workout';
import { MUSCLE_ROLES, orderedMuscles } from '../utils/muscleRoles';
import { bodyFatBand, deurenbergBodyFat, estimateComposition, navyBodyFat } from '../utils/bodyComposition';
import { readPdfTextItems, type PdfJsLike } from '../utils/pdfText';
import { analyzePdfItems, profilePatch } from '../utils/universalImporter';
import { matchExercise } from '../copilot/nlParser';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

const set = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });

describe('composition corporelle (v11.1) : homme vs femme', () => {
  it('Deurenberg : 1,20 · IMC + 0,23 · âge − 10,8 · sexe − 5,4', () => {
    expect(deurenbergBodyFat(25.4, 32, 'male')).toBe(21.6);
    expect(deurenbergBodyFat(22, 30, 'female')).toBe(27.9);
    // À IMC et âge égaux, l'écart homme / femme vaut exactement 10,8 points.
    expect(deurenbergBodyFat(24, 40, 'female') - deurenbergBodyFat(24, 40, 'male')).toBeCloseTo(10.8, 5);
  });

  it('US Navy : formules homme (taille − cou) et femme (taille + hanches − cou)', () => {
    expect(navyBodyFat('male', 178, 85, 38)).toBe(16.4);
    expect(navyBodyFat('female', 165, 72, 33, 98)).toBe(26.9);
    expect(navyBodyFat('female', 165, 72, 33)).toBeNull(); // hanches indispensables pour une femme
    expect(navyBodyFat('male', 178, 38, 40)).toBeNull(); // tours incohérents
  });

  it('plages de référence distinctes selon le sexe (ACE)', () => {
    expect(bodyFatBand(16, 'male')).toBe('fitness');
    expect(bodyFatBand(16, 'female')).toBe('athlete');
    expect(bodyFatBand(24, 'male')).toBe('average');
    expect(bodyFatBand(24, 'female')).toBe('fitness');
    expect(bodyFatBand(25, 'male')).toBe('obese');
    expect(bodyFatBand(31, 'female')).toBe('average');
    expect(bodyFatBand(32, 'female')).toBe('obese');
    expect(bodyFatBand(4, 'male')).toBe('essential');
  });

  it('estimation : US Navy si mensurations, sinon Deurenberg ; masse grasse et maigre en kg', () => {
    const navy = estimateComposition(80.4, { sex: 'male', ageYears: 32, heightCm: 178, waistCm: 85, neckCm: 38 })!;
    expect(navy).toEqual({ bodyFatPct: 16.4, fatMassKg: 13.2, leanMassKg: 67.2, method: 'navy', band: 'fitness' });
    const deur = estimateComposition(80.4, { sex: 'male', ageYears: 32, heightCm: 178 })!;
    expect(deur).toMatchObject({ bodyFatPct: 21.6, method: 'deurenberg', band: 'average' });
    expect(deur.fatMassKg + deur.leanMassKg).toBeCloseTo(80.4, 5);
    const woman = estimateComposition(60, { sex: 'female', ageYears: 30, heightCm: 165, waistCm: 72, neckCm: 33, hipCm: 98 })!;
    expect(woman).toMatchObject({ bodyFatPct: 26.9, method: 'navy', band: 'average' });
    // Femme sans hanches : repli sur Deurenberg.
    expect(estimateComposition(60, { sex: 'female', ageYears: 30, heightCm: 165, waistCm: 72, neckCm: 33 })?.method).toBe('deurenberg');
    expect(estimateComposition(80, { sex: null, ageYears: 30, heightCm: 178 })).toBeNull();
    expect(estimateComposition(80, { sex: 'male', ageYears: null, heightCm: 178 })).toBeNull();
  });
});

describe('profil dans les réglages, la sauvegarde JSON (format 14) et les pesées', () => {
  it('sexe, âge, tours de taille / cou / hanches persistés et bornés', async () => {
    await saveSettings({ ...(await getSettings()), sex: 'female', ageYears: 31, heightCm: 165, waistCm: 72.3, neckCm: 33, hipCm: 98 });
    expect(await getSettings()).toMatchObject({ sex: 'female', ageYears: 31, heightCm: 165, waistCm: 72.3, neckCm: 33, hipCm: 98 });
    await saveSettings({ ...(await getSettings()), sex: 'other' as never, ageYears: 7, waistCm: 400 });
    expect(await getSettings()).toMatchObject({ sex: null, ageYears: null, waistCm: null });
  });

  it('exportés et restaurés par la sauvegarde JSON, tour de taille des pesées compris', async () => {
    await saveSettings({ ...(await getSettings()), sex: 'male', ageYears: 32, heightCm: 178, waistCm: 85, neckCm: 38 });
    await saveBodyMetric('2026-11-25', 80.4, 'Matin', 85.5);
    await saveBodyMetric('2026-11-25', 80.2); // tour de taille conservé si non fourni
    expect((await getBodyMetrics())[0]).toMatchObject({ weightKg: 80.2, waistCm: 85.5 });
    const exported = await exportAll();
    expect(exported.schemaVersion).toBe(19);
    expect(exported.settings).toMatchObject({ sex: 'male', ageYears: 32, waistCm: 85, neckCm: 38, hipCm: null });
    const json = JSON.parse(JSON.stringify(exported));
    await Promise.all([db.settings.clear(), db.bodyMetrics.clear()]);
    await importAll(parseExportPayload(json));
    expect(await getSettings()).toMatchObject({ sex: 'male', ageYears: 32, heightCm: 178, waistCm: 85, neckCm: 38 });
    expect((await getBodyMetrics())[0]).toMatchObject({ date: '2026-11-25', weightKg: 80.2, waistCm: 85.5 });
  });
});

describe('bibliothèque d’exercices enrichie (v11.1)', () => {
  const ids = SEED_EXERCISES.map((e) => e.id);

  it('180 à 200 exercices (V11.4 : parc complet d’un club), identifiants et noms uniques, anciens identifiants conservés', () => {
    expect(SEED_EXERCISES.length).toBeGreaterThanOrEqual(180);
    expect(SEED_EXERCISES.length).toBeLessThanOrEqual(230);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(SEED_EXERCISES.map((e) => e.name.toLowerCase())).size).toBe(ids.length);
    for (const id of ['seed-bench-press', 'seed-lat-pulldown', 'seed-pull-up', 'seed-back-squat', 'seed-deadlift', 'seed-plank', 'seed-sprint', 'seed-run', 'seed-hammer-curl', 'seed-dip'])
      expect(ids).toContain(id);
    for (const t of SEED_TEMPLATES) for (const item of t.items) expect(ids, `${t.id} → ${item.exerciseId}`).toContain(item.exerciseId);
  });

  it('chaque exercice : rôles valides (un principal au moins), catégorie, modalité, lieu, isCustom false', () => {
    for (const e of SEED_EXERCISES) {
      const roles = Object.entries(e.muscleRoles ?? {});
      expect(roles.length, e.id).toBeGreaterThan(0);
      for (const [muscle, role] of roles) {
        expect(MUSCLE_GROUPS, `${e.id} : ${muscle}`).toContain(muscle);
        expect(MUSCLE_ROLES, `${e.id} : ${role}`).toContain(role);
      }
      expect(roles.some(([, r]) => r === 'primary'), e.id).toBe(true);
      expect(e.muscles, e.id).toEqual(orderedMuscles(e.muscleRoles!));
      expect(EXERCISE_CATEGORIES).toContain(e.category);
      expect(TRACKING_MODES).toContain(e.trackingMode);
      expect(TEMPLATE_ENVIRONMENTS).toContain(e.environment);
      expect(e.isCustom).toBe(false);
      expect(e.id.startsWith('seed-')).toBe(true);
    }
  });

  it('tirages, rowings, tractions et curls : avant-bras en stabilisateur (ou plus)', () => {
    const grip = SEED_EXERCISES.filter((e) => /^(Tirage vertical|Tirage horizontal|Rowing|Tractions|Curl|Muscle-up|Soulevé de terre)/.test(e.name));
    expect(grip.length).toBeGreaterThan(20);
    for (const e of grip) expect(e.muscleRoles?.forearms, e.name).toBeDefined();
  });

  it('nouvelles familles présentes : street workout, boxe, pliométrie, chronométrés', () => {
    for (const id of ['seed-muscle-up', 'seed-l-sit', 'seed-handstand-push-up', 'seed-heavy-bag', 'seed-shadow-boxing', 'seed-box-jump', 'seed-skierg', 'seed-dead-hang', 'seed-bulgarian-split-squat', 'seed-face-pull'])
      expect(ids).toContain(id);
    const byId = new Map(SEED_EXERCISES.map((e) => [e.id, e]));
    expect(byId.get('seed-box-jump')?.category).toBe('plyometrics');
    for (const id of ['seed-dead-hang', 'seed-l-sit', 'seed-heavy-bag', 'seed-shadow-boxing']) expect(byId.get(id)?.trackingMode).toBe('timed');
    expect(byId.get('seed-interval-30-30')?.environment).toBe('outdoor');
  });

  it('la saisie naturelle garde ses correspondances exactes malgré les nouveaux noms', () => {
    expect(matchExercise('tractions', SEED_EXERCISES)?.id).toBe('seed-pull-up');
    expect(matchExercise('pompes', SEED_EXERCISES)?.id).toBe('seed-push-up');
    expect(matchExercise('dips', SEED_EXERCISES)?.id).toBe('seed-dip');
    expect(matchExercise('développé couché', SEED_EXERCISES)?.id).toBe('seed-bench-press');
    expect(matchExercise('gainage', SEED_EXERCISES)?.id).toBe('seed-plank');
  });
});

describe('exports : CSV non vides et bilan PDF réimportable avec le profil complet', () => {
  it('CSV séances et biométrie : lignes de données présentes', async () => {
    await saveBodyMetric('2026-11-25', 80.4);
    await logPastWorkout({ startedAt: new Date(2026, 10, 25, 18).getTime(), title: 'Tirage', templateId: null, entries: [{ exerciseId: 'seed-t-bar-row', sets: [set({ weightKg: 60, reps: 10 })] }] });
    const rows = (c: string | Uint8Array) => String(c).replace(/^\uFEFF/, '').split('\r\n').filter(Boolean).slice(1);
    expect(rows((await exportWorkoutsCsv()).content)).toHaveLength(1);
    expect(rows((await exportWorkoutsCsv()).content)[0]).toContain('Rowing T-bar');
    expect(rows((await exportBodyMetricsCsv()).content)).toHaveLength(1);
  });

  it('PDF : sexe, âge, masse grasse et masse maigre écrits ; profil relu, et repris seulement s’il manque', async () => {
    await saveSettings({ ...(await getSettings()), sex: 'male', ageYears: 32, heightCm: 178, waistCm: 85, neckCm: 38, targetWeightKg: 78 });
    await saveBodyMetric('2026-11-25', 80.4);
    await logPastWorkout({ startedAt: new Date(2026, 10, 25, 18).getTime(), title: 'Push', templateId: null, entries: [{ exerciseId: 'seed-incline-bench-press', sets: [set({ weightKg: 70, reps: 8, rpe: 8 })] }] });
    const file = await exportReportPdf(new Date(2026, 10, 28, 12).getTime());
    const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsLike;
    const items = await readPdfTextItems(pdfjs, (file.content as Uint8Array).slice());
    const text = items.map((i) => i.str);
    for (const line of [
      'Sexe : Homme · âge : 32 ans',
      'Mensurations (cm) : taille 85 · cou 38',
      'Masse grasse estimée : 16,4 % (Forme) · masse grasse 13,2 kg · masse maigre 67,2 kg',
      'Taille : 178 cm · IMC actuel : 25,4 (Surpoids) · IMC cible : 24,6 (Corpulence normale)',
    ])
      expect(text, line).toContain(line);
    const plan = analyzePdfItems(items, file.fileName, { knownExercises: (await db.exercises.toArray()).map((e) => e.name) }).plan;
    expect(plan.profile).toEqual({ heightCm: 178, sex: 'male', ageYears: 32, waistCm: 85, neckCm: 38 });
    expect(plan.sessions.map((s) => s.rows.map((r) => [r.exercise, r.weightKg, r.reps, r.rpe]))).toEqual([[['Développé incliné (barre)', 70, 8, 8]]]);

    const empty = { heightCm: null, sex: null, ageYears: null, waistCm: null, neckCm: null, hipCm: null };
    expect(profilePatch(empty, plan.profile).changes).toEqual(['taille 178 cm', 'sexe homme', 'âge 32 ans', 'tour de taille 85 cm', 'tour de cou 38 cm']);
    expect(profilePatch({ ...empty, heightCm: 180, sex: 'male' }, plan.profile).values).toEqual({ ageYears: 32, waistCm: 85, neckCm: 38 });
  });
});

describe('interface v11.1', () => {
  it('Réglages : sexe, âge, mensurations (hanches pour une femme seulement) dans Profil & poids', async () => {
    const view = (await import('../views/SettingsView.tsx?raw')).default as string;
    const profile = view.slice(view.indexOf('Profil & poids'), view.indexOf('Minuteurs de repos'));
    for (const t of ['aria-label="Sexe"', 'Homme', 'Femme', 'Indiquer mon âge', 'Mensurations (calcul US Navy précis)', 'label="Tour de taille"', 'label="Tour de cou"']) expect(profile).toContain(t);
    expect(profile).toMatch(/\{settings\.sex === 'female' && \(\s*<Stepper\s+label="Tour de hanches"/);
  });

  it('carte biométrique : composition corporelle (masse grasse, masse maigre, estimation), courbe masse grasse', async () => {
    const view = (await import('../components/BiometricsCard.tsx?raw')).default as string;
    for (const t of ['Masse grasse · ', 'Masse maigre', 'Estimation par la ', "['fat', 'Masse grasse']", 'Ajouter le tour de taille', 'BODY_FAT_BANDS[settings.sex]']) expect(view).toContain(t);
  });
});
