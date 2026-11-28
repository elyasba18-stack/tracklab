/**
 * Indice de masse corporelle (V11) — fonctions pures, testées.
 *
 * IMC = poids (kg) / taille (m)², arrondi à une décimale. Catégories de l'OMS pour l'adulte :
 * insuffisance pondérale < 18,5 ; corpulence normale 18,5 – 24,9 ; surpoids 25 – 29,9 ;
 * obésité ≥ 30. Indicateur général : il ne distingue pas la masse musculaire de la masse grasse.
 */

export type BmiCategory = 'underweight' | 'normal' | 'overweight' | 'obese';

export const BMI_CATEGORY_LABELS: Readonly<Record<BmiCategory, string>> = {
  underweight: 'Insuffisance pondérale',
  normal: 'Corpulence normale',
  overweight: 'Surpoids',
  obese: 'Obésité',
};

/** Seuils OMS (bornes basses des catégories). */
export const BMI_THRESHOLDS = { normal: 18.5, overweight: 25, obese: 30 } as const;

/** Bornes de la jauge (au-delà, le repère reste au bord). */
export const BMI_GAUGE = { min: 15, max: 40 } as const;

/** IMC à une décimale, ou `null` si le poids ou la taille manque. */
export function computeBmi(weightKg: number | null | undefined, heightCm: number | null | undefined): number | null {
  if (!weightKg || !heightCm || weightKg <= 0 || heightCm <= 0) return null;
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}

export function bmiCategory(bmi: number): BmiCategory {
  if (bmi < BMI_THRESHOLDS.normal) return 'underweight';
  if (bmi < BMI_THRESHOLDS.overweight) return 'normal';
  if (bmi < BMI_THRESHOLDS.obese) return 'overweight';
  return 'obese';
}

/** Position sur la jauge, de 0 (IMC 15) à 1 (IMC 40). */
export function bmiGaugePosition(bmi: number): number {
  return Math.min(1, Math.max(0, (bmi - BMI_GAUGE.min) / (BMI_GAUGE.max - BMI_GAUGE.min)));
}

/** Poids correspondant à un IMC pour une taille donnée (bornes de la corpulence normale, par ex.). */
export function weightForBmi(bmi: number, heightCm: number): number {
  const m = heightCm / 100;
  return Math.round(bmi * m * m * 10) / 10;
}

/** « 24,7 » : virgule décimale française. */
export const formatBmi = (bmi: number) => bmi.toFixed(1).replace('.', ',');
