import { describe, expect, it } from 'vitest';
import { estimateBothMethods, estimateComposition } from '../utils/bodyComposition';
import { SEED_EXERCISES } from '../db/seed';
import { MUSCLE_GROUPS } from '../types/workout';
import { MUSCLE_ROLES } from '../utils/muscleRoles';

describe('composition corporelle : deux méthodes côte à côte (v11.2)', () => {
  it('homme : Deurenberg et US Navy calculées ensemble quand tout est renseigné', () => {
    const both = estimateBothMethods(80.4, { sex: 'male', ageYears: 32, heightCm: 178, waistCm: 85, neckCm: 38 });
    expect(both.deurenberg).toEqual({ bodyFatPct: 21.6, fatMassKg: 17.4, leanMassKg: 63, method: 'deurenberg', band: 'average' });
    expect(both.navy).toEqual({ bodyFatPct: 16.4, fatMassKg: 13.2, leanMassKg: 67.2, method: 'navy', band: 'fitness' });
    // Méthode principale : la plus précise (US Navy).
    expect(estimateComposition(80.4, { sex: 'male', ageYears: 32, heightCm: 178, waistCm: 85, neckCm: 38 })?.method).toBe('navy');
  });

  it('femme : US Navy exige le tour de hanches ; Deurenberg seule sinon', () => {
    const full = estimateBothMethods(60, { sex: 'female', ageYears: 30, heightCm: 165, waistCm: 72, neckCm: 33, hipCm: 98 });
    expect(full.navy).toMatchObject({ bodyFatPct: 26.9, band: 'average' });
    expect(full.deurenberg).toMatchObject({ method: 'deurenberg' });
    // IMC 22,0 → 1,20 × 22,0 + 0,23 × 30 − 5,4 = 27,9 %.
    expect(full.deurenberg?.bodyFatPct).toBe(27.9);
    const noHips = estimateBothMethods(60, { sex: 'female', ageYears: 30, heightCm: 165, waistCm: 72, neckCm: 33 });
    expect(noHips.navy).toBeNull();
    expect(noHips.deurenberg).not.toBeNull();
  });

  it('US Navy sans âge (Deurenberg indisponible), rien sans sexe ni taille', () => {
    const navyOnly = estimateBothMethods(80.4, { sex: 'male', ageYears: null, heightCm: 178, waistCm: 85, neckCm: 38 });
    expect(navyOnly.deurenberg).toBeNull();
    expect(navyOnly.navy?.bodyFatPct).toBe(16.4);
    expect(estimateBothMethods(80, { sex: null, ageYears: 30, heightCm: 178, waistCm: 85, neckCm: 38 })).toEqual({ deurenberg: null, navy: null });
    expect(estimateBothMethods(80, { sex: 'male', ageYears: 30, heightCm: null })).toEqual({ deurenberg: null, navy: null });
  });
});

describe('onglet Corps (v11.2)', () => {
  it('« Anatomie » devient « Corps » dans la barre et le titre ; identifiant interne conservé', async () => {
    const app = (await import('../App.tsx?raw')).default as string;
    expect(app).toContain("{ id: 'anatomy', label: 'Corps', Icon: Activity }");
    expect(app).toContain("<AnatomyView settings={settings} onOpenWorkout={() => selectTab('workout')} />");
    const view = (await import('../views/AnatomyView.tsx?raw')).default as string;
    expect(view).toContain('<h1 className="title">Corps</h1>');
  });

  it('carte biométrique juste sous la silhouette et sa légende, au-dessus des muscles et des records', async () => {
    const view = (await import('../views/AnatomyView.tsx?raw')).default as string;
    // V12 : le panneau du groupe touché s'intercale entre la légende et la biométrie.
    expect(view).toMatch(/<FatigueLegend \/>\s*<\/div>\s*\{\/\*[^*]*\*\/\}\s*\{selected && \(\s*<MuscleGroupPanel[\s\S]*?\/>\s*\)\}\s*\{\/\*[^*]*\*\/\}\s*<BiometricsCard settings=\{settings\} \/>/);
    const card = view.indexOf('<BiometricsCard');
    for (const later of ['<h2 className="section-title">Charges de référence', '<h2 className="section-title">Tous les muscles']) expect(view.indexOf(later), later).toBeGreaterThan(card);
  });

  it('Progression ne contient plus la carte biométrique', async () => {
    const view = (await import('../views/ProgressionView.tsx?raw')).default as string;
    expect(view).not.toContain('Biométrie · Poids');
    expect(view).not.toContain('BiometricsCard');
    expect(view).not.toContain('BiometricsSection');
  });

  it('carte : les deux méthodes côte à côte, la méthode précise mise en avant', async () => {
    const card = (await import('../components/BiometricsCard.tsx?raw')).default as string;
    expect(card).toContain('estimateBothMethods(currentKg, profile)');
    expect(card).toContain('[methods.navy!, methods.deurenberg!]');
    expect(card).toContain('comp-method--main');
    const methods = (await import('../utils/bodyComposition.ts?raw')).default as string;
    for (const t of ['Estimation rapide · Deurenberg', 'Mensurations · US Navy (précis)']) expect(methods).toContain(t);
  });
});

describe('bibliothèque (v11.1, v11.2) : intégrité des nouveaux exercices', () => {
  const newIds = [
    'incline-bench-press', 'decline-bench-press', 'db-fly', 'incline-db-fly', 'db-pullover', 'converging-chest-press',
    'close-grip-pulldown', 'underhand-pulldown', 'wide-cable-row', 't-bar-row', 'one-arm-db-row', 'straight-arm-pulldown', 'face-pull', 'db-reverse-fly',
    'seated-db-press', 'cable-lateral-raise', 'db-front-raise', 'barbell-upright-row', 'arnold-press',
    'incline-db-curl', 'preacher-curl', 'concentration-curl', 'reverse-curl', 'skullcrusher', 'overhead-cable-extension', 'triceps-kickback', 'dead-hang',
    'front-squat', 'bulgarian-split-squat', 'hack-squat', 'walking-lunge', 'sumo-deadlift', 'good-morning', 'seated-calf-raise',
    'muscle-up', 'australian-pull-up', 'l-sit', 'tuck-planche', 'straddle-planche', 'handstand-push-up', 'dragon-flag', 'ab-wheel', 'cable-crunch',
    'box-jump', 'shadow-boxing', 'heavy-bag', 'interval-30-30', 'recumbent-bike', 'skierg',
  ].map((s) => `seed-${s}`);

  it('chaque exercice demandé existe, avec des rôles musculaires valides', () => {
    const byId = new Map(SEED_EXERCISES.map((e) => [e.id, e]));
    for (const id of newIds) {
      const e = byId.get(id);
      expect(e, id).toBeDefined();
      const roles = Object.entries(e!.muscleRoles ?? {});
      expect(roles.some(([, r]) => r === 'primary'), id).toBe(true);
      for (const [m, r] of roles) {
        expect(MUSCLE_GROUPS, `${id} : ${m}`).toContain(m);
        expect(MUSCLE_ROLES, `${id} : ${r}`).toContain(r);
      }
      expect(e!.isCustom).toBe(false);
    }
  });

  it('exercices déjà couverts par la bibliothèque (lest ou nom existant), sans doublon', () => {
    const names = SEED_EXERCISES.map((e) => e.name);
    // « Dips lestés » : Dips (poids du corps + lest) ; « Presse inclinée » : Presse à cuisses.
    expect(SEED_EXERCISES.find((e) => e.id === 'seed-dip')?.trackingMode).toBe('bodyweight');
    expect(names).toContain('Presse à cuisses');
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
  });
});
