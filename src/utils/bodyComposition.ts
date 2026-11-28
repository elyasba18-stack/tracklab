/**
 * Composition corporelle estimée (V11.1) — fonctions pures, testées.
 *
 * Deux méthodes, toutes deux des ESTIMATIONS (aucune ne remplace une mesure DEXA ou
 * impédancemétrique) :
 *  - US Navy (Hodgdon & Beckett), si les tours de taille et de cou (et de hanches pour une
 *    femme) sont renseignés, en centimètres :
 *      homme : 495 / (1,0324 − 0,19077 · log10(taille − cou) + 0,15456 · log10(stature)) − 450
 *      femme : 495 / (1,29579 − 0,35004 · log10(taille + hanches − cou) + 0,22100 · log10(stature)) − 450
 *  - Deurenberg (1991), sinon, à partir de l'IMC, de l'âge et du sexe :
 *      % MG = 1,20 · IMC + 0,23 · âge − 10,8 · (homme ? 1 : 0) − 5,4
 * Plages de référence de l'American Council on Exercise, distinctes pour les hommes et les femmes.
 */
import type { BiologicalSex } from '../types/workout';
import { computeBmi } from './bmi';

export type BodyFatMethod = 'navy' | 'deurenberg';
export type BodyFatBand = 'essential' | 'athlete' | 'fitness' | 'average' | 'obese';

export const BODY_FAT_BAND_LABELS: Readonly<Record<BodyFatBand, string>> = {
  essential: 'Graisse essentielle',
  athlete: 'Athlète',
  fitness: 'Forme',
  average: 'Moyenne',
  obese: 'Obésité',
};

export const BODY_FAT_METHOD_LABELS: Readonly<Record<BodyFatMethod, string>> = {
  navy: 'méthode US Navy (mensurations)',
  deurenberg: 'formule de Deurenberg (IMC, âge, sexe)',
};

/** Bornes basses des plages (ACE), en % : essentielle, athlète, forme, moyenne, obésité. */
export const BODY_FAT_BANDS: Readonly<Record<BiologicalSex, Readonly<Record<BodyFatBand, number>>>> = {
  male: { essential: 2, athlete: 6, fitness: 14, average: 18, obese: 25 },
  female: { essential: 10, athlete: 14, fitness: 21, average: 25, obese: 32 },
};

export interface BodyProfile {
  sex: BiologicalSex | null;
  ageYears: number | null;
  heightCm: number | null;
  waistCm?: number | null;
  neckCm?: number | null;
  hipCm?: number | null;
}

export interface BodyComposition {
  bodyFatPct: number;
  fatMassKg: number;
  leanMassKg: number;
  method: BodyFatMethod;
  band: BodyFatBand;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** US Navy, `null` si une mesure manque ou si les tours sont incohérents (taille ≤ cou…). */
export function navyBodyFat(sex: BiologicalSex, heightCm: number, waistCm: number, neckCm: number, hipCm?: number | null): number | null {
  if (sex === 'male') {
    if (waistCm - neckCm <= 0) return null;
    return round1(495 / (1.0324 - 0.19077 * Math.log10(waistCm - neckCm) + 0.15456 * Math.log10(heightCm)) - 450);
  }
  if (!hipCm || waistCm + hipCm - neckCm <= 0) return null;
  return round1(495 / (1.29579 - 0.35004 * Math.log10(waistCm + hipCm - neckCm) + 0.221 * Math.log10(heightCm)) - 450);
}

/** Deurenberg : 1,20 · IMC + 0,23 · âge − 10,8 · sexe − 5,4 (sexe = 1 pour un homme). */
export function deurenbergBodyFat(bmi: number, ageYears: number, sex: BiologicalSex): number {
  return round1(1.2 * bmi + 0.23 * ageYears - 10.8 * (sex === 'male' ? 1 : 0) - 5.4);
}

export function bodyFatBand(bodyFatPct: number, sex: BiologicalSex): BodyFatBand {
  const b = BODY_FAT_BANDS[sex];
  if (bodyFatPct >= b.obese) return 'obese';
  if (bodyFatPct >= b.average) return 'average';
  if (bodyFatPct >= b.fitness) return 'fitness';
  if (bodyFatPct >= b.athlete) return 'athlete';
  return 'essential';
}

/**
 * Composition estimée pour un poids donné : US Navy si possible, sinon Deurenberg ; `null`
 * si le sexe, la taille (ou l'âge, pour Deurenberg) manquent. Pourcentage borné à 3–60 %.
 */
export function estimateComposition(weightKg: number | null | undefined, profile: BodyProfile): BodyComposition | null {
  const both = estimateBothMethods(weightKg, profile);
  return both.navy ?? both.deurenberg;
}

/**
 * Les deux méthodes à la fois (V11.2), chacune `null` si ses données manquent :
 * Deurenberg dès que poids, taille, âge et sexe sont connus ; US Navy dès que taille, tours
 * de taille et de cou (+ hanches pour une femme) sont connus.
 */
export function estimateBothMethods(weightKg: number | null | undefined, profile: BodyProfile): { deurenberg: BodyComposition | null; navy: BodyComposition | null } {
  const { sex, heightCm, ageYears } = profile;
  if (!weightKg || weightKg <= 0 || !sex || !heightCm) return { deurenberg: null, navy: null };
  const build = (pct: number, method: BodyFatMethod): BodyComposition => {
    const bodyFatPct = Math.min(60, Math.max(3, pct));
    const fatMassKg = round1((weightKg * bodyFatPct) / 100);
    return { bodyFatPct, fatMassKg, leanMassKg: round1(weightKg - fatMassKg), method, band: bodyFatBand(bodyFatPct, sex) };
  };
  const navyPct = profile.waistCm && profile.neckCm && (sex === 'male' || profile.hipCm) ? navyBodyFat(sex, heightCm, profile.waistCm, profile.neckCm, profile.hipCm) : null;
  const bmi = computeBmi(weightKg, heightCm);
  const deurPct = bmi !== null && ageYears ? deurenbergBodyFat(bmi, ageYears, sex) : null;
  return { deurenberg: deurPct === null ? null : build(deurPct, 'deurenberg'), navy: navyPct === null ? null : build(navyPct, 'navy') };
}

export const BODY_FAT_METHOD_TITLES: Readonly<Record<BodyFatMethod, string>> = {
  deurenberg: 'Estimation rapide · Deurenberg',
  navy: 'Mensurations · US Navy (précis)',
};

/** « 18,2 » : virgule décimale. */
export const formatPct = (n: number) => n.toFixed(1).replace('.', ',');
