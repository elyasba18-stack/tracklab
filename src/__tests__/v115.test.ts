import { describe, expect, it } from 'vitest';
import { SEED_EXERCISES } from '../db/seed';
import { inMuscleFilter, MUSCLE_FILTERS, normalizeSearch, queryTokens, searchExercises } from '../utils/exerciseSearch';
import { rolesOf } from '../utils/muscleRoles';

const names = (query: string, filter: Parameters<typeof searchExercises>[2] = null) => searchExercises(SEED_EXERCISES, query, filter).map((e) => e.name);
const norm = normalizeSearch;

describe('recherche d’exercices (v11.5) : accents, multi-mots, ordre libre', () => {
  it('normalise la saisie et les noms (accents, casse, ponctuation, mots vides)', () => {
    expect(normalizeSearch('Élévations latérales (poulie)')).toBe('elevations laterales poulie');
    expect(queryTokens('Développé à la POULIE')).toEqual(['developpe', 'poulie']);
  });

  it('« developpe poulie » : chaque mot doit correspondre, dans n’importe quel ordre', () => {
    const found = names('developpe poulie');
    expect(found).toContain('Développé assis à la poulie');
    for (const n of found) expect(norm(n)).toMatch(/developpe/);
    expect(names('poulie developpe')).toEqual(found);
    expect(names('Développé à la poulie')).toEqual(found);
  });

  it('« elevation » trouve toutes les élévations, avec ou sans accents', () => {
    const found = names('elevation');
    expect(found.length).toBeGreaterThanOrEqual(7);
    for (const n of found) expect(norm(n)).toMatch(/elevation/);
    expect(names('élévation')).toEqual(found);
    expect(names('ELEVATIONS LATERALES')).toEqual(names('élévations latérales'));
    expect(names('elevations laterales').every((n) => /laterales/.test(norm(n)))).toBe(true);
  });

  it('le nom l’emporte : un exercice dont le nom commence par la saisie arrive en tête', () => {
    expect(names('curl')[0]).toMatch(/^Curl/);
    expect(names('squat')[0]).toMatch(/^Squat/);
    expect(names('dips')[0]).toBe('Dips');
  });
});

describe('recherche par muscle et par matériel (v11.5)', () => {
  const primaryOrSecondary = (name: string, muscles: string[]) => {
    const e = SEED_EXERCISES.find((x) => x.name === name)!;
    const roles = rolesOf(e) as Record<string, string>;
    return muscles.some((m) => roles[m] === 'primary' || roles[m] === 'secondary');
  };

  it.each([
    ['pecs', ['chest_upper', 'chest_mid', 'chest_lower']],
    ['pectoraux', ['chest_upper', 'chest_mid', 'chest_lower']],
    ['dos', ['lats', 'traps_upper', 'traps_mid_rhomboids', 'lower_back']],
    ['biceps', ['biceps']],
    ['triceps', ['triceps_lateral', 'triceps_long']],
    ['épaules', ['deltoid_anterior', 'deltoid_lateral', 'deltoid_posterior']],
    ['quadriceps', ['quads']],
    ['ischios', ['hamstrings']],
    ['fessiers', ['glutes']],
    ['abdos', ['abs_rectus', 'abs_obliques']],
  ])('« %s » : exercices qui sollicitent ce muscle (principal ou secondaire)', (query, muscles) => {
    const found = names(query);
    expect(found.length, query).toBeGreaterThanOrEqual(5);
    for (const n of found) expect(primaryOrSecondary(n, muscles) || norm(n).includes(norm(query).slice(0, 4)), `${query} → ${n}`).toBe(true);
  });

  it('matériel : poulie, haltères, barre, machine, poids du corps', () => {
    expect(names('poulie').every((n) => /poulie|vis a vis/.test(norm(n)))).toBe(true);
    expect(names('poulie').length).toBeGreaterThanOrEqual(20);
    expect(names('halteres').every((n) => /haltere/.test(norm(n)))).toBe(true);
    expect(names('barre')).toContain('Développé couché (barre)');
    const machines = searchExercises(SEED_EXERCISES, 'machine');
    expect(machines.every((e) => e.category === 'machine' || /machine/.test(norm(e.name)) || (e.aliases ?? []).some((a) => /machine/.test(norm(a))))).toBe(true);
    const bodyweight = searchExercises(SEED_EXERCISES, 'poids du corps');
    expect(bodyweight.length).toBeGreaterThanOrEqual(30);
    expect(bodyweight.map((e) => e.name)).toContain('Tractions');
  });

  it('muscle + matériel combinés : « pecs poulie », « dos haltère »', () => {
    const cablesChest = names('pecs poulie');
    expect(cablesChest).toEqual(expect.arrayContaining(['Écartés à la poulie haute (bas des pectoraux)', 'Développé assis à la poulie', 'Vis-à-vis à la poulie']));
    expect(names('dos haltere')).toContain('Rowing haltère unilatéral');
    expect(names('xyz introuvable')).toEqual([]);
    // Muscle principal avant muscle secondaire : « pecs » liste d'abord les exercices de pectoraux.
    const pecs = searchExercises(SEED_EXERCISES, 'pecs');
    const pecPrimary = (e: (typeof pecs)[number]) => (['chest_upper', 'chest_mid', 'chest_lower'] as const).some((m) => rolesOf(e)[m] === 'primary');
    const firstSecondary = pecs.findIndex((e) => !pecPrimary(e));
    expect(firstSecondary).toBeGreaterThan(10);
    expect(pecs.slice(firstSecondary).every((e) => !pecPrimary(e))).toBe(true);
  });
});

describe('puces de groupe musculaire (v11.5)', () => {
  it('Tous, Pecs, Dos, Épaules, Bras, Jambes, Abdos, Cardio', () => {
    expect(MUSCLE_FILTERS.map((f) => f.label)).toEqual(['Épaules', 'Pectoraux', 'Dos', 'Bras', 'Jambes', 'Abdominaux', 'Cardio']);
  });

  it('chaque groupe filtre sur le muscle principal ; Cardio sur la catégorie ; tout exercice a un groupe', () => {
    for (const { id } of MUSCLE_FILTERS) expect(searchExercises(SEED_EXERCISES, '', id).length, id).toBeGreaterThanOrEqual(8);
    expect(searchExercises(SEED_EXERCISES, '', 'cardio').every((e) => e.category === 'cardio' || e.category === 'plyometrics')).toBe(true);
    // Le sprint (quadriceps principal) est du cardio, pas des jambes.
    expect(names('', 'legs')).not.toContain('Sprint');
    expect(names('', 'arms')).toEqual(expect.arrayContaining(['Curl barre', 'Barre au front (skullcrusher)', 'Curl poignets (haltères)']));
    const orphans = SEED_EXERCISES.filter((e) => !MUSCLE_FILTERS.some((f) => inMuscleFilter(e, f.id)));
    expect(orphans.map((e) => e.name)).toEqual([]);
    expect(searchExercises(SEED_EXERCISES, '', null)).toHaveLength(SEED_EXERCISES.length);
  });

  it('groupe et recherche se combinent', () => {
    const found = names('poulie', 'arms');
    expect(found.length).toBeGreaterThanOrEqual(5);
    expect(found).toContain('Curl biceps à la poulie');
    expect(found).not.toContain('Écartés à la poulie haute (bas des pectoraux)');
    expect(names('developpe', 'shoulders').every((n) => /epaules|militaire|arnold|viking/.test(norm(n)))).toBe(true);
  });

  it('sélecteur : puces sous la recherche, nombre de résultats, recherche partagée', async () => {
    const picker = (await import('../components/ExercisePicker.tsx?raw')).default as string;
    expect(picker).toContain('aria-label="Filtrer par groupe musculaire"');
    expect(picker).toContain('searchExercises(pool, query, group)');
    expect(picker).toContain('placeholder="Exercice, muscle ou matériel"');
    expect(picker).toMatch(/\{results\.length\} exercice/);
  });
});
