/**
 * V12 : anatomie détaillée par faisceaux musculaires (21 faisceaux rangés en 6 groupes),
 * reliée au schéma corporel, avec compatibilité des anciens identifiants.
 */
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  db,
  exportAll,
  getEffectiveSets,
  guessMusclesFromName,
  importAll,
  logPastWorkout,
  normalizeMuscleIds,
  parseExportPayload,
  syncSeedExercises,
  TrackLabDB,
} from '../db/database';
import { SEED_EXERCISES } from '../db/seed';
import {
  EXPORT_SCHEMA_VERSION,
  LEGACY_MUSCLE_MAP,
  MAP_MUSCLES,
  mapMuscleInfo,
  mapMuscleOf,
  MUSCLE_GROUPS,
  MUSCLE_LABELS,
  MUSCLE_PARENTS,
  MUSCLE_SHORT_LABELS,
  musclesFromText,
  musclesOfParent,
  parentOf,
  type WorkoutSet,
} from '../types/workout';
import { computeChecksum, SETS_CSV_HEADER } from '../utils/export';
import { normalizeRoles, orderedMuscles, rolesOf } from '../utils/muscleRoles';
import { effectiveSetsByMuscle, exercisesForMuscles, exercisesForParent } from '../utils/muscleFatigue';
import { exercisesForHead } from '../views/AnatomyView';
import { MAP_MUSCLE_SIDES, MUSCLE_SIDES } from '../components/MuscleMapSVG';
import { parseSensations } from '../copilot/sensations';
import { analyzeCsvText } from '../utils/universalImporter';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await syncSeedExercises();
});

const seed = (slug: string) => SEED_EXERCISES.find((e) => e.id === `seed-${slug}`)!;
const draft = (o: object) => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null, ...o });

describe('référentiel des faisceaux (v12)', () => {
  it('21 faisceaux rangés en 6 groupes, chacun dans un seul groupe', () => {
    expect(MUSCLE_GROUPS).toHaveLength(21);
    expect(MUSCLE_PARENTS.map((p) => p.label)).toEqual(['Épaules', 'Pectoraux', 'Dos', 'Bras', 'Jambes & fessiers', 'Abdominaux']);
    expect(MUSCLE_PARENTS.flatMap((p) => p.muscles).sort()).toEqual([...MUSCLE_GROUPS].sort());
    expect(musclesOfParent('shoulders')).toEqual(['deltoid_anterior', 'deltoid_lateral', 'deltoid_posterior']);
    expect(musclesOfParent('chest')).toEqual(['chest_upper', 'chest_mid', 'chest_lower']);
    expect(musclesOfParent('back')).toEqual(['traps_upper', 'traps_mid_rhomboids', 'lats', 'lower_back']);
    expect(musclesOfParent('arms')).toEqual(['biceps', 'triceps_lateral', 'triceps_long', 'forearms']);
    expect(musclesOfParent('legs')).toEqual(['quads', 'hamstrings', 'glutes', 'adductors', 'calves']);
    expect(musclesOfParent('abs')).toEqual(['abs_rectus', 'abs_obliques']);
    for (const m of MUSCLE_GROUPS) {
      expect(musclesOfParent(parentOf(m))).toContain(m);
      expect(MUSCLE_LABELS[m].length, m).toBeGreaterThan(3);
      expect(MUSCLE_SHORT_LABELS[m].length, m).toBeGreaterThan(3);
    }
  });

  it('noms complets en français, sans identifiant technique', () => {
    expect(MUSCLE_LABELS.chest_upper).toBe('Pectoraux · faisceau claviculaire');
    expect(MUSCLE_LABELS.deltoid_anterior).toBe('Deltoïde antérieur');
    expect(MUSCLE_LABELS.triceps_long).toBe('Triceps · chef long');
    for (const label of Object.values(MUSCLE_LABELS)) expect(label).not.toMatch(/_/);
  });
});

describe('compatibilité des anciens identifiants (v12)', () => {
  it('chest → chest_mid, shoulders → deltoid_lateral, back_upper → traps_mid_rhomboids, abs → abs_rectus', () => {
    expect(LEGACY_MUSCLE_MAP.chest).toEqual(['chest_mid']);
    expect(LEGACY_MUSCLE_MAP.shoulders).toEqual(['deltoid_lateral']);
    expect(LEGACY_MUSCLE_MAP.back_upper).toEqual(['traps_mid_rhomboids']);
    expect(LEGACY_MUSCLE_MAP.abs).toEqual(['abs_rectus']);
    expect(normalizeMuscleIds(['chest', 'shoulders', 'back_upper', 'abs', 'chest_mid'])).toEqual(['chest_mid', 'deltoid_lateral', 'traps_mid_rhomboids', 'abs_rectus']);
    expect(normalizeRoles({ chest: 'primary', shoulders: 'secondary', triceps: 'tertiary' })).toEqual({ chest_mid: 'primary', deltoid_lateral: 'secondary', triceps_lateral: 'tertiary' });
    // Un ancien id et sa tête : le rôle le plus fort l'emporte.
    expect(normalizeRoles({ chest_mid: 'secondary', chest: 'primary' })).toEqual({ chest_mid: 'primary' });
  });

  it('libellés des anciens CSV (« Pectoraux », « Épaules », « Dorsaux »…) relus en faisceaux', () => {
    expect(musclesFromText('Pectoraux')).toEqual(['chest_mid']);
    expect(musclesFromText('Épaules')).toEqual(['deltoid_lateral']);
    expect(musclesFromText('Abdominaux')).toEqual(['abs_rectus']);
    expect(musclesFromText('Pectoraux · faisceau claviculaire')).toEqual(['chest_upper']);
    expect(musclesFromText('triceps_long')).toEqual(['triceps_long']);
    expect(musclesFromText('cou')).toEqual([]);
    const csv = `Date;Séance;Exercice;Catégorie;Muscle principal;Poids (kg);Répétitions\n2026-11-20 18:30;Push;Écrasé maison;Poids libres;Épaules;20;10\n`;
    expect(analyzeCsvText(csv, 'x.csv').plan.sessions[0]?.rows[0]?.muscle).toBe('Épaules');
  });

  it('sauvegarde au format 15 (anciens ids) : exercices perso et muscles ajustés convertis à l’import', async () => {
    const workout = await logPastWorkout({ startedAt: Date.now() - 3_600_000, title: null, templateId: null, entries: [{ exerciseId: 'seed-bench-press', sets: [draft({ weightKg: 80, reps: 8 })] }] });
    const exported = JSON.parse(JSON.stringify(await exportAll())) as Record<string, unknown> & {
      exercises: Record<string, unknown>[];
      workouts: Record<string, unknown>[];
    };
    expect(EXPORT_SCHEMA_VERSION).toBeGreaterThanOrEqual(16);
    exported.exercises.push({ id: 'custom-old', name: 'Pompes lestées maison', category: 'bodyweight', muscles: ['chest', 'shoulders'], muscleRoles: { chest: 'primary', shoulders: 'secondary' }, trackingMode: 'bodyweight', tracksDistance: false, environment: 'home', isCustom: true, createdAt: 1 });
    exported.workouts.find((w) => w.id === workout.id)!.muscleOverrides = { 'seed-bench-press': { chest: 'primary', abs: 'secondary' } };
    exported.schemaVersion = 15;
    exported.checksum = computeChecksum(exported);
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(parseExportPayload(exported));
    expect(await db.exercises.get('custom-old')).toMatchObject({ muscles: ['chest_mid', 'deltoid_lateral'], muscleRoles: { chest_mid: 'primary', deltoid_lateral: 'secondary' } });
    expect((await db.workouts.get(workout.id))?.muscleOverrides).toEqual({ 'seed-bench-press': { chest_mid: 'primary', abs_rectus: 'secondary' } });
  });

  it('migration Dexie v9 : exercice perso et ajustements d’une base v8 convertis', async () => {
    const name = `tracklab-v8-${crypto.randomUUID()}`;
    const legacy = new Dexie(name);
    legacy.version(8).stores({
      exercises: 'id, name, category, *muscles',
      workouts: 'id, startedAt',
      sets: 'id, workoutId, exerciseId, completedAt',
      settings: 'key',
      bodyMetrics: 'id, &date',
      templates: 'id, environment',
      routes: 'id, createdAt, kind',
      exercisePrefs: 'exerciseId',
    });
    await legacy.open();
    await legacy.table('exercises').put({ id: 'custom-1', name: 'Gainage maison', category: 'bodyweight', muscles: ['abs', 'shoulders'], muscleRoles: { abs: 'primary', shoulders: 'secondary' }, trackingMode: 'timed', tracksDistance: false, environment: 'home', isCustom: true, createdAt: 1 });
    await legacy.table('workouts').put({ id: 'w', startedAt: 1, endedAt: 2, templateId: null, title: null, sessionRpe: null, muscleOverrides: { 'seed-row': { back_upper: 'primary', triceps: 'secondary' } } });
    legacy.close();
    const upgraded = new TrackLabDB(name);
    await upgraded.open();
    try {
      expect(upgraded.verno).toBe(9);
      expect(await upgraded.exercises.get('custom-1')).toMatchObject({ muscles: ['abs_rectus', 'deltoid_lateral'], muscleRoles: { abs_rectus: 'primary', deltoid_lateral: 'secondary' } });
      expect((await upgraded.workouts.get('w'))?.muscleOverrides).toEqual({ 'seed-row': { traps_mid_rhomboids: 'primary', triceps_lateral: 'secondary' } });
    } finally {
      upgraded.close();
      await Dexie.delete(name);
    }
  });

  it('un exercice importé sans muscle reçoit un faisceau précis déduit de son nom', () => {
    expect(guessMusclesFromName('Développé incliné à la Smith', 'weighted', [])).toEqual(['chest_upper']);
    expect(guessMusclesFromName('Élévations latérales câble', 'weighted', [])).toEqual(['deltoid_lateral']);
    expect(guessMusclesFromName('Oiseau assis', 'weighted', [])).toEqual(['deltoid_posterior']);
    expect(guessMusclesFromName('Extension derrière la tête', 'weighted', [])).toEqual(['triceps_long']);
    expect(guessMusclesFromName('Rotation russe', 'bodyweight', [])).toEqual(['abs_obliques']);
  });
});

describe('bibliothèque réaffectée aux faisceaux (v12)', () => {
  it('chaque exercice n’utilise que des faisceaux valides, avec un principal', () => {
    for (const e of SEED_EXERCISES) {
      const roles = rolesOf(e);
      for (const m of Object.keys(roles)) expect(MUSCLE_GROUPS, `${e.id} : ${m}`).toContain(m);
      expect(Object.values(roles), e.id).toContain('primary');
      expect(e.muscles).toEqual(orderedMuscles(e.muscleRoles!));
    }
  });

  it.each([
    ['incline-bench-press', 'chest_upper'],
    ['incline-db-press', 'chest_upper'],
    ['decline-bench-press', 'chest_lower'],
    ['dip', 'chest_lower'],
    ['bench-press', 'chest_mid'],
    ['overhead-press', 'deltoid_anterior'],
    ['lateral-raise-machine', 'deltoid_lateral'],
    ['face-pull', 'deltoid_posterior'],
    ['reverse-fly-machine', 'deltoid_posterior'],
    ['shrug', 'traps_upper'],
    ['skullcrusher', 'triceps_long'],
    ['overhead-cable-extension', 'triceps_long'],
    ['side-plank', 'abs_obliques'],
    ['pallof-press', 'abs_obliques'],
  ])('%s → %s en principal', (slug, muscle) => {
    expect(rolesOf(seed(slug))[muscle as (typeof MUSCLE_GROUPS)[number]]).toBe('primary');
  });

  it('chaque faisceau est ciblé en principal par au moins un exercice', () => {
    for (const m of MUSCLE_GROUPS) expect(exercisesForHead(SEED_EXERCISES, m).filter((t) => t.role === 'primary').length, m).toBeGreaterThan(0);
  });
});

describe('panneau des faisceaux (v12)', () => {
  it('exercices ciblés : principaux d’abord, puis secondaires, par nom', () => {
    const list = exercisesForHead(SEED_EXERCISES, 'chest_upper');
    const firstSecondary = list.findIndex((t) => t.role === 'secondary');
    expect(firstSecondary).toBeGreaterThan(0);
    expect(list.slice(0, firstSecondary).every((t) => t.role === 'primary')).toBe(true);
    expect(list.slice(firstSecondary).every((t) => t.role === 'secondary')).toBe(true);
    const primaryNames = list.slice(0, firstSecondary).map((t) => t.exercise.name);
    expect(primaryNames).toEqual([...primaryNames].sort((a, b) => a.localeCompare(b, 'fr')));
    expect(list.map((t) => t.exercise.id)).toContain('seed-bench-press'); // secondaire
  });

  it('exercices d’un groupe : un faisceau du groupe en principal avant les secondaires', () => {
    const list = exercisesForParent(SEED_EXERCISES, 'shoulders');
    const heads = musclesOfParent('shoulders');
    const isPrimary = (e: (typeof list)[number]) => heads.some((m) => rolesOf(e)[m] === 'primary');
    const first = list.findIndex((e) => !isPrimary(e));
    expect(first).toBeGreaterThan(5);
    expect(list.slice(first).every((e) => !isPrimary(e))).toBe(true);
    expect(list.map((e) => e.id)).toContain('seed-bench-press'); // deltoïde antérieur en secondaire
  });

  it('séries effectives sur 7 jours : principal 1, secondaire 0,5, échauffement et stabilisateurs exclus', () => {
    const now = Date.UTC(2026, 10, 30, 12);
    const byId = new Map(SEED_EXERCISES.map((e) => [e.id, e]));
    let n = 0;
    const s = (exerciseId: string, daysAgo: number, o: Partial<WorkoutSet> = {}): WorkoutSet => ({
      id: `s${n++}`, workoutId: 'w', exerciseId, order: n, weightKg: 60, addedWeightKg: 0, reps: 8, durationSec: 0, distanceMeters: null,
      bodyweightKg: null, rpe: null, completed: true, completedAt: now - daysAgo * 86_400_000, ...o,
    });
    const sets = [
      s('seed-bench-press', 1), s('seed-bench-press', 2),
      s('seed-bench-press', 1, { isWarmup: true }),
      s('seed-bench-press', 1, { completed: false, completedAt: null }),
      s('seed-bench-press', 8), // hors fenêtre
      s('seed-shrug', 3),
    ];
    const result = effectiveSetsByMuscle(sets, byId, now);
    expect(result.chest_mid).toBe(2);
    expect(result.triceps_lateral).toBe(1);
    expect(result.chest_upper).toBe(1);
    expect(result.traps_upper).toBe(1);
    expect(result.forearms).toBe(0); // stabilisateur au shrug
    expect(result.traps_mid_rhomboids).toBe(0);
    expect(Object.keys(result)).toHaveLength(21);
    // Muscles ajustés pour la séance.
    expect(effectiveSetsByMuscle([s('seed-bench-press', 1)], byId, now, () => ({ chest_lower: 'primary' })).chest_lower).toBe(1);
  });

  it('getEffectiveSets lit le Carnet (séries validées des 7 derniers jours)', async () => {
    await logPastWorkout({ startedAt: Date.now() - 86_400_000, title: null, templateId: null, entries: [{ exerciseId: 'seed-face-pull', sets: [draft({ weightKg: 20, reps: 15 }), draft({ weightKg: 20, reps: 15 })] }] });
    const result = await getEffectiveSets();
    expect(result.deltoid_posterior).toBe(2);
    expect(result.traps_mid_rhomboids).toBe(1);
  });

  it('schéma : chaque faisceau a sa sous-zone, chaque groupe une face au moins', () => {
    for (const m of MUSCLE_GROUPS) expect(MUSCLE_SIDES[m].length, m).toBeGreaterThan(0);
    for (const p of MAP_MUSCLES) expect(MAP_MUSCLE_SIDES[p.id].length, p.id).toBeGreaterThan(0);
    expect(MUSCLE_SIDES.deltoid_posterior).toEqual(['back']);
    expect(MUSCLE_SIDES.chest_upper).toEqual(['front']);
  });

  it('vue Corps : panneau juste sous le schéma, avec séries effectives, badge Principal et ajout à la séance', async () => {
    const view = (await import('../views/AnatomyView.tsx?raw')).default as string;
    expect(view.indexOf('<MuscleGroupPanel')).toBeGreaterThan(view.indexOf('<FatigueLegend />'));
    expect(view.indexOf('<BiometricsCard')).toBeGreaterThan(view.indexOf('<MuscleGroupPanel'));
    for (const t of ['Exercices ciblés', '<span className="role-badge">Principal</span>', 'Ajouté à la séance', 'Voir la séance', 'formatSets(']) expect(view).toContain(t);
    const map = (await import('../components/MuscleMapSVG.tsx?raw')).default as string;
    expect(map).toContain('clipPath');
    expect(map).toContain('mm-divider');
  });

  it('créateur et feuille « = » : faisceaux rangés par groupe', async () => {
    for (const file of ['../components/ExerciseCreator.tsx', '../components/MuscleSheet.tsx']) {
      const code = (await import(`${file}?raw`)).default as string;
      // V12.2.1 : grille commune, rangée par groupe puis par muscle.
      expect(code, file).toContain('<MuscleRoleGrid');
    }
    const grid = (await import('../components/MuscleRoleGrid.tsx?raw')).default as string;
    for (const t of ['MUSCLE_PARENTS.map((parent)', 'chip-group-title', 'chip-subgroup-title', 'MUSCLE_HEAD_LABELS[m]']) expect(grid).toContain(t);
  });
});

describe('clic par muscle sur la silhouette (v12.0.1)', () => {
  it('chaque muscle dessiné se touche seul, sur la bonne face', () => {
    const front = MAP_MUSCLES.filter((p) => MAP_MUSCLE_SIDES[p.id].includes('front')).map((p) => p.label);
    const back = MAP_MUSCLES.filter((p) => MAP_MUSCLE_SIDES[p.id].includes('back')).map((p) => p.label);
    for (const label of ['Pectoraux', 'Épaules', 'Biceps', 'Avant-bras', 'Abdominaux', 'Quadriceps', 'Adducteurs', 'Mollets']) expect(front, label).toContain(label);
    for (const label of ['Trapèzes', 'Épaules', 'Grand dorsal', 'Lombaires', 'Triceps', 'Fessiers', 'Ischio-jambiers', 'Mollets']) expect(back, label).toContain(label);
    // Plus de gros groupes « Bras », « Jambes » ou « Dos » sur la silhouette.
    expect(MAP_MUSCLES.map((p) => p.label)).not.toEqual(expect.arrayContaining(['Bras']));
    expect(MAP_MUSCLES.flatMap((p) => p.muscles).sort()).toEqual([...MUSCLE_GROUPS].sort());
  });

  it('muscles à faisceaux multiples et muscles simples', () => {
    expect(mapMuscleInfo('shoulders').muscles).toEqual(['deltoid_anterior', 'deltoid_lateral', 'deltoid_posterior']);
    expect(mapMuscleInfo('triceps').muscles).toEqual(['triceps_lateral', 'triceps_long']);
    expect(mapMuscleInfo('traps').muscles).toEqual(['traps_upper', 'traps_mid_rhomboids']);
    expect(mapMuscleInfo('abs').muscles).toEqual(['abs_rectus', 'abs_obliques']);
    expect(mapMuscleInfo('chest').muscles).toHaveLength(3);
    for (const id of ['biceps', 'quads', 'hamstrings', 'glutes', 'calves', 'forearms', 'adductors', 'lower_back', 'lats'] as const) expect(mapMuscleInfo(id).muscles, id).toHaveLength(1);
    expect(mapMuscleOf('triceps_long')).toBe('triceps');
    expect(mapMuscleOf('adductors')).toBe('adductors');
  });

  it('exercices d’un muscle touché : principal d’abord', () => {
    const biceps = exercisesForMuscles(SEED_EXERCISES, ['biceps']);
    expect(biceps.length).toBeGreaterThan(5);
    expect(rolesOf(biceps[0]!).biceps).toBe('primary');
    expect(exercisesForMuscles(SEED_EXERCISES, mapMuscleInfo('adductors').muscles).map((e) => e.id)).toContain('seed-hip-adduction');
  });

  it('schéma : une cible par sous-zone (data-target), la cuisse de face partagée quadriceps / adducteurs', async () => {
    const map = (await import('../components/MuscleMapSVG.tsx?raw')).default as string;
    expect(map).toContain('data-target={targetOf(z)}');
    expect(map).not.toContain('data-parent');
    expect(MAP_MUSCLE_SIDES.adductors).toEqual(['front']);
    expect(MAP_MUSCLE_SIDES.quads).toEqual(['front']);
    const view = (await import('../views/AnatomyView.tsx?raw')).default as string;
    expect(view).toContain('{!single && <span className="head-name">');
    expect(view).toContain('key={selected}');
  });
});

describe('copilote et exports (v12)', () => {
  it('« bas des pecs » vise le faisceau inférieur seulement ; « pecs » tout le groupe', () => {
    expect(parseSensations('Bonne séance, douleur au bas des pecs', SEED_EXERCISES)?.extraMuscles).toEqual(['chest_lower']);
    expect(parseSensations('Bonne séance, pecs raides', SEED_EXERCISES)?.extraMuscles).toEqual(['chest_upper', 'chest_mid', 'chest_lower']);
  });

  it('CSV : colonne « Muscle principal » avec le nom complet du faisceau', () => {
    expect(SETS_CSV_HEADER).toContain('Muscle principal');
    expect(MUSCLE_LABELS[seed('incline-bench-press').muscles[0]!]).toBe('Pectoraux · faisceau claviculaire');
  });
});
